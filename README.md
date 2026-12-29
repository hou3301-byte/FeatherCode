# FeatherCode

**FeatherCode** 是一款面向 macOS 的轻量级个人专属 OpenAI Codex 图形化桌面客户端，基于 **Tauri 2 + Rust + React + TypeScript + Tailwind CSS** 构建，默认简体中文界面。

它直接对接官方 `codex app-server` JSON-RPC 2.0 协议与 `agy acp` 协议，同时支持**本机 macOS** 与**远程 Linux 主机/虚拟机 OpenSSH stdio 直连**，在保持低内存与零遥测的前提下，提供高密度专业的桌面开发体验。

---

## 核心特性

- **双引擎官方协议原生接入（Codex + AGY）**：
  - **OpenAI Codex**：直接通过 `codex app-server --stdio`（或可选官方 `codex app-server proxy` 守护代理）通信，已基于 `codex-cli 0.180.0` 实测验证。
  - **Antigravity (AGY)**：支持本机与远程 Linux 通过 `agy acp --stdio --disable-telemetry` 接入，自动同步历史会话、动态模型、实时额度与 MCP 列表。
  - **多环境并行隔离**：不同环境（本地 / 多 SSH 远程 / Codex 与 AGY）独立持有进程、会话列表与状态缓存，前台切换环境时后台运行中的 Agent 任务持续执行互不干扰，侧栏会实时提示后台运行/待审批数量。
- **本地与多远程 SSH 环境严格隔离**：
  - 自动读取 `~/.ssh/config` 主机别名，支持 SSH Key / SSH Agent / 自定义端口 / 自定义 CLI 路径。
  - 内置非交互 Shell 下的 `PATH` 自动探测（自动定位 `~/.local/bin/{codex,agy}`、`~/.cargo/bin/` 等常见路径）。
  - 精准区分连接状态（SSH 通道断开 / 后端进程退出 / Daemon 远程可能继续运行），绝不虚假承诺直连断线任务持续运行。
- **暖纸/暖炭三栏中文工作台与极细 Agent 切换轨道**：
  - **左侧统一可折叠项目树**：合并项目目录与历史会话，支持每个项目独立展开/折叠（自动记忆状态）、同名目录自动标注来源区分，项目行直接提供 `+` 一键在该目录下新建会话；支持运行中/等待审批/未读完成角标、搜索、置顶、重命名与归档。
  - **中间富排版对话区**：基于 `@tanstack/react-virtual` 的虚拟滚动消息流，区分过程解说（`commentary`）与最终答复（`final_answer`），支持 GFM 表格、Callout 重点提示块（`NOTE`/`TIP`/`IMPORTANT`/`WARNING`/`CAUTION`）、KaTeX 公式、代码语法高亮与复制、文件路径直跳预览、同类工具调用聚合展示、实时任务计划进度及官方审批交互卡片。
  - **增强型中文输入框**：严格中文 IME 组合输入防误发、`Enter` 发送 / `Shift+Enter` 换行、输入历史、草稿自动保存、拖拽/选择文件与图片、`@` 模糊文件引用、`/` 官方斜杠命令、任务执行中支持追加指令（`turn/steer`）、消息排队与中断。
  - **动态模型与额度**：实时读取当前账号支持的模型、推理强度、Fast 速度档位、5 小时/每周额度与上下文 Token 明细；**绝不硬编码模型名，绝不伪造数据**。
  - **右侧可折叠审查面板**：
    - **代码 Diff**：Unified / Side-by-Side 双视图、忽略空白、大文件按需展开，严格区分「Agent 本轮修改 / Agent 本会话修改 / 工作区原有修改（只读保护）」，禁止破坏性 `git reset --hard`。
    - **文件浏览与预览**：工作区越界保护的延迟加载目录树、源码预览与模糊搜索。
    - **Git 面板**：当前分支、本地分支列表、Worktree 列表与工作区变更状态。
    - **上下文面板**：Token 拆分、额度详情与生效配置只读视图。
    - **MCP 与 Skills**：查看已加载的 MCP 服务状态、工具清单与可用 Skills（敏感 URL Key 自动脱敏）。
    - **真实交互式 PTY 终端**：基于 Rust `portable-pty` + `@xterm/xterm` 真 POSIX 伪终端，支持本机 `$SHELL -l` 与远程 `ssh -tt` 彩色交互 Shell、Vim/htop/方向键/Tab 补全、多标签页与一键拉起系统终端。
- **零遥测 · 零额外模型消耗 · 低资源占用**：
  - 不含任何第三方统计、埋点、错误上报、云中继或隐式自动更新。
  - 不读取、不复制 `~/.codex/auth.json`、SSH 私钥或浏览器 Cookie。
  - 不调用额外模型生成标题、摘要或翻译，不向 Prompt 注入隐藏指令。
  - 完整 macOS `.app` 仅约 **7.1 MB**（`.dmg` 约 **4.3 MB**），空闲内存约 **150~170 MB**（含 WebKit 全部子进程）。

---

## 环境要求

### 运行使用
- macOS 13.0+（Apple Silicon 已实测验证于 macOS 26.2 arm64）
- 本机或远程 Linux 主机已安装官方 OpenAI Codex CLI（推荐 `0.180.0+`）并已完成官方登录
- 远程模式需要系统 OpenSSH（`/usr/bin/ssh`）及已配置好的 `~/.ssh/config` 主机别名与 SSH Key / Agent

### 从源码开发与构建
- Node.js `>= 22` & `pnpm >= 10`
- Rust (`rustc` / `cargo`) 与 Xcode Command Line Tools

---

## 安装与使用说明

### 方式一：直接安装打包产物
1. 打开构建生成的 `src-tauri/target/release/bundle/dmg/FeatherCode_0.1.0_aarch64.dmg`。
2. 将 `FeatherCode.app` 拖入 `Applications` 目录。
3. 首次启动若因未签名出现 Gatekeeper 提示，右键点击应用选择「打开」或在「系统设置 → 隐私与安全性」中放行。
4. 首次启动会自动预置本机 macOS 环境；如需连接远程 Linux 主机，点击最左侧轨道栏 `+` 或在「设置 → 环境与 SSH 连接」中从你的 `~/.ssh/config` 下拉选用任意主机一键添加即可。

### 方式二：源码开发与一键打包

```bash
# 1. 安装前端依赖
pnpm install

# 2. 启动完整 Tauri 2 开发应用
pnpm tauri dev

# 3. 运行全量安全扫描、Lint、前后端单元测试与前端构建
bash scripts/health-check.sh

# 4. 一键打包 macOS .app 与 .dmg
bash scripts/package-macos.sh
```

---

## 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `⌘K` | 打开全局命令面板 |
| `⌘N` | 新建会话 |
| `⌘B` | 展开 / 收起左侧栏 |
| `⇧⌘D` | 展开 / 收起右侧 Diff 审查面板 |
| `⌘,` | 打开偏好与环境设置 |
| `⇧⌘N` | 打开新窗口 |
| `Enter` / `Shift+Enter` | 发送消息 / 换行（中文 IME 组合态安全防误发） |

---

## 项目文档索引

- 工程协作规范：[AGENTS.md](./AGENTS.md)
- 架构设计说明：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- 架构决策记录：[docs/DECISIONS.md](./docs/DECISIONS.md)
- 开发进度日志：[docs/PROGRESS.md](./docs/PROGRESS.md)
- T3 Code 源码审计与复用清单：[docs/t3-source-audit.md](./docs/t3-source-audit.md)
- 上游组件参考记录：[docs/upstream-components.md](./docs/upstream-components.md)
- 安全与隐私审计报告：[docs/security-audit.md](./docs/security-audit.md)
- 性能实测报告：[docs/performance-report.md](./docs/performance-report.md)
- 验收测试记录：[docs/ACCEPTANCE.md](./docs/ACCEPTANCE.md)
- 官方 Codex 升级维护指南：[docs/codex-upgrade-guide.md](./docs/codex-upgrade-guide.md)
- 第三方开源许可证声明：[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)

---

## 许可协议

本项目主体源码采用 MIT License。对上游参考项目及开源依赖的完整许可声明详见 `THIRD_PARTY_NOTICES.md` 与 `third-party-licenses/`。
