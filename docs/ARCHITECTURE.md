# FeatherCode 架构设计文档 (ARCHITECTURE.md)

## 1. 总体分层架构

FeatherCode 采用严格分层、单向依赖的本地桌面架构：

```mermaid
flowchart LR
    UI["React UI (WebKit)"] --> Service["Frontend Application Service"]
    Service --> IPC["Tauri IPC Commands & Channels"]
    IPC --> Adapter["Codex Adapter & Session Service (Rust)"]
    Adapter --> Protocol["Codex Protocol Layer (JSON-RPC 2.0)"]
    Protocol --> Transport["Transport Layer (Local stdio / SSH stdio / Daemon Proxy)"]
    Transport --> AppServer["Official codex app-server"]
    Adapter --> Storage["SQLite Local UI Store"]
    Adapter --> Security["Security & Redaction Layer"]
```

核心隔离原则：
- **React UI 不接触原始 JSON-RPC**：前端仅通过类型化的领域模型（`DomainThread`、`DomainTurn`、`DomainItem`、`DomainApproval`、`DomainUsage` 等）和 Tauri Channel 流式事件驱动渲染。
- **不常驻额外 Node.js / HTTP 服务**：所有进程管理、SSH 通道、JSON-RPC 编解码、SQLite 读写均在 Rust 主进程中完成，不监听任何本地或公网 TCP/HTTP/WS 端口。
- **环境严格隔离**：每个环境配置（`EnvProfile`: `local` 或 `ssh`）拥有独立的 `EnvRuntime` 实例（独立子进程/SSH 传输句柄、独立初始化状态、独立模型/账号/额度/会话缓存），前端 Zustand Store 以 `envId` 为顶层命名空间隔离状态，切换环境时绝不混显会话、路径或缓存。

## 2. Rust 后端模块设计 (`src-tauri/src/`)

| 模块 | 职责 |
|---|---|
| `security/` | SSH 主机别名/端口/路径参数白名单校验；日志与错误消息中邮箱/Token/Authorization 脱敏；工作区路径越界防护。 |
| `ssh/` | 只读解析 `~/.ssh/config` 列出可用 Host 别名；通过系统 `ssh -T` 执行只读环境探测（支持非交互 Shell 的 `$HOME/.local/bin` 等多路径探测 Codex 二进制、版本、登录态、系统平台）；连接保活参数（`ServerAliveInterval=15`、`ServerAliveCountMax=3`）。 |
| `transport/` | 抽象 `JsonRpcTransport` trait，提供 `LocalStdioTransport`（本地 `codex app-server --stdio`）、`SshStdioTransport`（远程 `ssh -T <host> <codex_path> app-server --stdio`）及可选 `SshDaemonProxyTransport`（远程已启动官方 `codex app-server daemon` 时使用 `codex app-server proxy`）。统一监控进程退出码、stderr、EOF，精确区分连接断开、SSH 中断与进程退出。 |
| `protocol/` | JSON-RPC 2.0 帧编解码（NDJSON 按行读写）、请求-响应关联（`id` 映射与超时）、服务端主动请求（`ServerRequest`，如审批/用户输入）回写、未知通知容错与能力协商（`ServerCapabilities`）。 |
| `codex/` | 面向业务的高层封装：`CodexClient`（`initialize`/`initialized` 握手、能力检测）、`EnvironmentManager`（多环境生命周期、健康检查、断线重连）、方法封装（`account/*`、`model/list`、`thread/*`、`turn/*`、`mcpServerStatus/list`、`skills/list`、`fs/*`、`fuzzyFileSearch`、`command/exec`、`config/read`）。 |
| `git/` | 基于工作区安全调用 `git`（本地直接执行，远程通过官方 `command/exec` argv 数组执行），获取分支、Worktree、工作区状态与 Diff，并与当前 Turn/Session 产生的 `fileChange` 及 `turn/diff/updated` 交叉核对，严格区分“Agent 本轮修改 / 当前会话修改 / 工作区原有修改”。 |
| `storage/` | 本地 SQLite 数据库（存于 Tauri `app_data_dir`）：仅保存环境配置、最近/收藏项目、UI 布局偏好、主题字体、会话置顶/本地备注与输入框草稿。**不重复存储完整对话正文，不保存任何认证凭证**。 |
| `diagnostics/` | 环形内存缓冲 + 可选导出脱敏诊断日志（记录连接事件、协议方法耗时、脱敏错误与版本信息）。 |
| `commands/` | 最小化 Tauri Command 接口暴露层，绑定强类型请求/响应，将流式通知通过 Tauri `Channel<AppEvent>` 高效推送给前端。 |

## 3. Codex 协议适配与版本兼容 (`0.180.0` 基线)

已通过远程 Linux 环境实测 `codex-cli 0.180.0` 并导出完整官方 TS/JSON Schema 定义，核心方法映射如下：

- **初始化**：`initialize` → `initialized`（返回 `userAgent`、`codexHome`、`platformFamily`、`platformOs`）
- **账号与额度**：`account/read`、`account/rateLimits/read`（返回 `primary` 5h 窗口、`secondary` 7d 窗口、`rateLimitsByLimitId` 特殊模型独立额度、`ordinaryUsageAllowed`）、`account/usage/read`
- **模型与配置**：`model/list`（动态返回模型列表、`supportedReasoningEfforts`、`serviceTiers` 如 Fast）、`config/read`
- **会话管理**：`thread/list`（支持 `searchTerm`、`cwd`、`archived`、`sortKey`、`cursor`）、`thread/loaded/list`、`thread/read`、`thread/start`、`thread/resume`、`thread/fork`、`thread/archive`、`thread/unarchive`、`thread/name/set`、`thread/compact/start`、`thread/unsubscribe`
- **任务执行**：`turn/start`、`turn/steer`（运行中追加指令）、`turn/interrupt`
- **流式通知**：`turn/started`、`turn/completed`、`turn/diff/updated`、`turn/plan/updated`、`item/started`、`item/completed`、`item/agentMessage/delta`、`item/reasoning/summaryTextDelta`、`item/reasoning/summaryPartAdded`、`item/commandExecution/outputDelta`、`item/fileChange/patchUpdated`、`item/fileChange/outputDelta`、`item/mcpToolCall/progress`、`thread/tokenUsage/updated`、`thread/status/changed`、`thread/compacted`、`account/rateLimits/updated`
- **双向审批与用户输入（ServerRequest）**：`item/commandExecution/requestApproval`、`item/fileChange/requestApproval`、`item/permissions/requestApproval`、`item/tool/requestUserInput`、`mcpServer/elicitation/request`
- **生态与工作区**：`mcpServerStatus/list`、`skills/list`、`fs/readDirectory`、`fs/readFile`、`fuzzyFileSearch`、`command/exec`（内置 PTY 终端与只读 Git 命令）

### 降级策略
- 若目标环境版本低于预期或某 RPC 返回 `Method not found (-32601)`，能力检测器将该能力标记为 `unsupported`，UI 明确显示“当前 Codex 版本暂不支持此项”，不中断主流程。
- 未知的 `ServerNotification` 或未知的 `ThreadItem.type` 归类为 `unknown` 诊断事件，避免崩溃。

## 4. 前端架构与性能设计 (`src/`)

- **三栏工作台**：
  - 左栏（默认 260px，可拖拽 200~420px / 折叠）：环境选择器、连接健康指示、项目列表（最近/收藏）、按项目分组的会话列表（含运行中/等待审批/未读完成标识）、历史搜索、设置入口。
  - 中栏（弹性主区域）：顶部上下文栏（项目路径、分支、会话标题、连接状态、上下文占用与额度胶囊）、虚拟化消息流（`@tanstack/react-virtual`）、聚合工具执行组与任务计划面板、交互式审批条、底部增强输入框（IME 防误发、`@` 文件引用、图片粘贴、模型/思考强度/Fast/权限模式切换）。
  - 右栏（默认折叠，有文件变更或主动展开时 400px，可拖拽 320~680px）：文件变更与 Unified/Side-by-Side Diff 审查（严格区分 Agent 本轮/本会话修改 vs Git 原有修改）、文件树与文件预览、Git 分支与 Worktree、MCP/Skills 状态、内置终端。
- **渲染性能优化**：
  - 流式 delta 按动画帧（16ms 批处理）合入 Store，避免每个 token 触发全树重渲染。
  - 长对话采用 `@tanstack/react-virtual` 动态高度虚拟滚动，历史消息按需展开。
  - Markdown 采用 `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex` + 轻量 `shiki` / `highlight.js`（按需语言包），禁用原生危险 HTML 与外链图片自动加载。
  - Diff 采用按需渲染与大文件截断懒加载，避免引入重型 Monaco 导致 WebKit 内存飙升。

## 5. 视觉语言规范

- **定位**：轻量、专业、克制的原生 macOS Monochrome 开发工具（参考 Apple HIG / Linear / Raycast / 官方 Codex Desktop）。
- **色彩**：低饱和中性灰底色（浅色 `#FAFAFA`/`#FFFFFF`/`#F3F4F6`，深色 `#141415`/`#1B1B1D`/`#232326`，无紫调偏移），单一高对比冷静强调色（Ink Slate / Steel Blue `#2563EB` 浅色、`#60A5FA` 深色），语义状态仅用于运行中/审批警告/错误/Diff 增删行。
- **排版**：macOS 原生中文无衬线系统字体栈（`-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif`）与等宽代码字体（`"SF Mono", Menlo, Monaco, ui-monospace, monospace`），正文 14px，行高 1.65，代码 12.5px。
- **约束**：零大面积渐变、零无意义卡片嵌套、零过度玻璃拟态、1px 精细分隔线、支持浅色 / 深色 / 跟随系统。
