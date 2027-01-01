# FeatherCode 架构决策记录 (DECISIONS.md)

## ADR-001：采用 Tauri 2 + Rust 后端，完全替代 Electron 与常驻 Node 后端
- **日期**：2026-12-29
- **决定**：使用 Tauri 2（macOS 原生 WebKit）+ Rust 后端直接管理子进程、SSH 通道、JSON-RPC 协议与本地 SQLite 存储。
- **理由**：相比 Electron 打包 Chromium + Node 运行时动辄 400MB+ 内存占用，Tauri 2 可将空闲整体内存控制在 200MB 以内目标，同时消除常驻本地 HTTP/WS 端口带来的安全暴露面。

## ADR-002：严格以官方 `codex app-server` v2 JSON-RPC stdio 协议作为唯一事实源
- **日期**：2026-12-29
- **决定**：基于远程 Linux 环境实测的 `codex-cli 0.180.0` 官方 `generate-ts` / `generate-json-schema` 产物构建 `src-tauri/src/protocol/` 适配层，不依赖 ACP、不解析终端 ANSI 输出、不逆向官方私有桌面接口。
- **验证事实**：实测 `codex 0.180.0` 原生提供 `account/rateLimits/read`、`model/list`（9 个动态模型与真实 `supportedReasoningEfforts`）、`thread/*`、`turn/*`、`turn/diff/updated`、`turn/plan/updated`、`mcpServerStatus/list`、`skills/list`、`fs/*`、`fuzzyFileSearch`、`command/exec`。

## ADR-003：SSH 远程连接采用系统 OpenSSH `ssh -T` + 非交互多路径探测 + 可选官方 Daemon Proxy
- **日期**：2026-12-29
- **决定**：通过系统 `/usr/bin/ssh` 复用 `~/.ssh/config`、SSH Key 与 SSH Agent，绝不关闭 Host Key 校验，绝不将用户输入拼接为 Shell 字符串。
- **实测依据**：远程 Linux 非交互 SSH 默认 PATH 通常不含 `~/.local/bin`，而 `codex` 常安装于 `~/.local/bin/codex`。因此连接探测阶段自动检查常见用户路径（`$HOME/.local/bin`、`~/.cargo/bin`、`/opt/homebrew/bin`、`/usr/local/bin` 等）并允许用户显式指定自定义二进制路径。
- **持久化策略**：默认直连 `codex app-server --stdio`（明确告知用户 SSH 断开将导致直连进程退出）；同时发现 0.180.0 原生支持 `codex app-server daemon` 与 `codex app-server proxy`，提供可选的“持久化守护模式”供用户主动启用，绝不虚假承诺直连断网不断任务。

## ADR-004：T3 Code 采用“审计后白名单参考/提取”，零运行时依赖
- **日期**：2026-12-29
- **决定**：在独立临时目录获取 T3 Code 稳定版本 `v0.1.18`（MIT License）进行全量只读审计（详见 `docs/t3-source-audit.md`），严禁执行上游任何脚本，严禁 Fork 其 Electron/Node/Effect 后端与云端/遥测逻辑；仅参考或白名单摘取极少量无副作用纯 UI 工具算法并规范保留 MIT 版权声明。

## ADR-005：Diff 查看器选用轻量原生 React + 语法高亮方案（替代重型 Monaco）
- **日期**：2026-12-29
- **决定**：Diff 审查与文件预览优先实现基于标准 Unified Diff 解析器 + 轻量行级高亮/虚拟滚动的双视图（Unified & Side-by-Side），按需加载大文件与忽略空白开关，避免引入 50MB+ 内存开销的 Monaco 编辑器。

## ADR-006：严禁客户端发起任何额外模型调用
- **日期**：2026-12-29
- **决定**：所有会话标题默认使用官方 `thread.name` 或截取首条消息前 40 字，绝不调用模型生成标题/摘要/翻译/意图分类；不注入任何隐藏系统提示词。

## ADR-007：借鉴 Alma 多环境工作流时保持现有协议栈与零凭证隔离
- **日期**：2027-01-01
- **决定**：引入全局任务中心、全局额度看板、环境级手机访问权限隔离（`desktopOnly` / `lanOnly` / `mutedProjects` / `push`）、默认关闭的私网 IPv4 加密 WebSocket 监听（`lan.rs`）、SSH 可选内存缓冲保活（`keepalive.py` + `remote.py`）、Git Worktree 并行开发、通用 ACP v1、独立 `CODEX_HOME` 多账号以及默认停用的本地定时任务；保留 Codex App Server 与 AGY ACP 既有深集成。
- **理由**：HTTP 伴侣网关维持仅监听 `127.0.0.1`；iOS APNs 与实时活动密钥仅存于独立运行的服务脚本 `scripts/apns-provider.mjs` 中，推送载荷仅携带通用状态与随机查找键，桌面与中继均不接触业务明文与 APNs 私钥。

## ADR-008：多 Agent 工作流编排与 ChatGPT 网页交接扩展边界
- **日期**：2027-01-01
- **决定**：工作流完全由用户显式编排与启动（不引入额外模型拆解任务），通过 `{{输入}}` 与 `{{1}}` 等占位符单层传递前组已完成步骤结果；工作账号环境禁止跨环境传递步骤产物；应用重启后自动暂停未完成工作流以防误消耗额度。
- **网页交接边界**：每次发起 ChatGPT 网页交接时在主窗口临时绑定 `127.0.0.1` 随机端口并签发一次性票据（超时 1 小时或取消/完成后立即关闭），扩展不申请 Cookie 权限、不读取剪贴板、仅在工作流专用标签页预填空白输入框并在已完成回复下注入「交回 FeatherCode」按钮（直点推进下一步，暂停状态下仅预览；右键交回选区保留编辑确认）。
- **扩展安装交互**：因 Chrome / Edge 禁止未经用户确认静默侧载本地解压扩展，在「设置 → 浏览器扩展」提供一键流程：自动释放内置 `chatgpt-0.2.0` 扩展目录、在 Finder 中定位并引导打开浏览器扩展管理页，用户仅需开启开发者模式并拖入或选择文件夹。

## ADR-009 桌面对话与权限选择（2027-01-01）

参考 [Alma 聊天界面](https://alma.now/docs/zh/guide/chat) 和 [Alma 会话权限](https://alma.now/docs/features/tools)，用一个菜单表达操作范围。实际权限由对应引擎执行。根据 [Codex 配置参考](https://developers.openai.com/codex/config-reference/)，新选择使用受支持的审批策略，保留既有会话数据。

| 档位 | Codex 审批与沙箱 | AGY 会话模式 |
| --- | --- | --- |
| 请求确认 | `on-request` + `read-only` | `default` |
| 自动模式 | `on-request` + `workspace-write` | `accept-edits` |
| 完全访问 | `never` + `danger-full-access` | `auto`，仅显式完全访问启用本轮自动许可 |

- 未显式选择时沿用引擎配置。Codex 用已读取的配置匹配当前档位，未知或旧的独立组合仅显示状态，不自行覆盖。通用 ACP 继续由 Agent 管理权限。
- 两个字段作为一次会话设置变更提交。开启完全访问需二次确认，运行中修改在下一轮生效。AGY 的模式设置失败时终止本轮，成功设置且模型就绪后才启用本轮自动许可，轮次结束后清理。
- 长文编辑时 Enter 换行，⌘ / Ctrl + Enter 发送，Esc 收起。执行过程允许随时折叠，桌面正文开始流式输出时默认收起过程，保留用户手动选择。折叠仅影响视图，不改变协议历史、导出内容或 Diff。

## ADR-010 回复附件、侧栏与项目看板

- 本轮以 [Alma 看板与军团指南](https://alma.now/docs/zh/features/legion) 和 [Alma 原生客户端公开实现](https://github.com/yetone/alma/tree/main/desktop-native/internal/app) 为交互参考。沿用 React 与 WebKit 渲染、现有本地图片解析和环境隔离。源代码位置仍能在正文中打开，图片、文档和压缩包使用预览卡片。
- 侧栏宽度与透明度一起过渡 320 ms，项目折叠使用临界阻尼响应，展开 340 ms、收起 280 ms。环境切换保留原有编辑器草稿与会话隔离，系统减少动态效果时立即切换。
- 看板按项目分组。未命名的旧记录按首步的环境与目录归组。保留现有工作流存储、交接和审批机制，小队是编排入口。普通会话从看板移到任务列表，待验收只接收已交付结果。自动运行需确认当批卡片，逐张执行，离开看板后停止排队。完成仍由用户验收。
- 默认队形使用同一项目环境，跨环境须明确选成员。卡片附件只在本机环境可添加。没有引入自动拆解、后台路由、自动验收或分支合并。

## ADR-011 用户指定的会话标题工具模型

- 根据本次用户明确要求，对 ADR-006 的标题生成部分作单项例外。Codex 和 AGY 分别提供开关，默认开启。每个由桌面主对话输入框新建并首次成功发送文字的会话，最多额外发起一次标题请求。既有会话不回填，任务、小队、定时和自定义 ACP 不触发。
- 使用当前环境已发布的模型。Codex 匹配 `gpt-5.6-luna` 并选择可用最低思考档，AGY 的档位包含在模型 ID `gemini-helium-low` 中。缺失、关闭、超时或失败时沿用原会话名称或首句，不改用其他模型。
- 仅发送首条文字前 1200 个字符的脱敏版本。独立进程继承原环境与 CODEX_HOME，使用临时目录，关闭保活与代理，遇到服务端请求即结束。Codex 使用临时只读会话，AGY 仍由官方 ACP 管理会话数据，FeatherCode 过滤标题专用临时目录。摘要使用本机按环境和会话隔离的 customLabel 字段，手动命名优先。主对话输入、模型、权限和思考设置不变。

## ADR-012 多图灯箱切换、即时悬停提示与右侧左右分栏/铺满模式

- 对话内多图切换采用打开灯箱时按需解析当前会话最终回复 Markdown AST（`mdast-util-from-markdown`），仅加载当前浏览图片，跳过重复项、用户输入、过程解说、代码片段与未授权外链；右侧文件预览打开当前会话已输出的图片时共享同一画廊，项目内其他独立图片保持单图查看。
- 即时悬停提示采用根级单一委托层（`InstantHints`）接管全应用及 Portal 内 `[title]` 元素，悬停或键盘可见聚焦时立即展示并暂存清除原生 `title` 避免双气泡，离开时恢复原属性；事件类型判断兼容无全局 `PointerEvent` 的测试与旧 WebView 环境。
- 右侧工具栏将「文件」和「变更」统一升级为左右分栏（`InspectorSplit`），通过 `hidden` 折叠列表保留右侧预览实例与状态；提供固定当前工具（阻止 `turn/diff/updated` 抢占焦点）与 `⌥⌘F` 铺满窗口（`Esc` 退出，顶栏左侧预留 macOS 红绿灯安全距）。
- 文件树与变更列表右键菜单提供复制绝对路径、复制相对路径及本机访达定位（`reveal_in_finder` 严格通过 `Command::new("/usr/bin/open").arg("-R").arg(&path)` 参数数组执行并校验本地存在性）。
- iOS / 移动端通过伴侣网关复用桌面同一套 SQLite 看板/小队配置与会话标题（按 `desktopOnly` / `lanOnly` 严格过滤隐藏环境），权限菜单、多图灯箱、项目弹簧折叠与消息时间戳直接复用桌面核心组件与时间规则，保证双端行为与 Alma 风格一致。
