<div align="center">

<p>
  <img src="./docs/assets/logo.png" alt="FeatherCode Logo" width="108" height="108" />
</p>

<h1>FeatherCode</h1>

<p><strong>轻如羽翼的 macOS &amp; iOS 多引擎 Coding Agent 工作台</strong></p>

<p>
  基于 <strong>Tauri 2 + Rust + React 19 + TypeScript + Tailwind CSS v4</strong> 原生构建，默认简体中文界面。<br/>
  直连官方 <code>codex app-server</code> 与 <code>agy acp</code> 协议，在一处统一驾驭本机与多台 SSH 远程主机、代码审查、终端、项目看板与端到端加密移动伴侣，零遥测、零凭证接触。
</p>

<p>
  <a href="https://hou3301-byte.github.io/FeatherCode/"><img src="https://img.shields.io/badge/website-GitHub%20Pages-145B78?style=flat-square" alt="FeatherCode Website" /></a>
  <a href="https://github.com/hou3301-byte/FeatherCode/releases"><img src="https://img.shields.io/badge/release-v0.4.5-D97757?style=flat-square" alt="Release v0.4.5" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%2013%2B%20%C2%B7%20iOS%2016.2%2B%20%C2%B7%20PWA-1D1C1A?style=flat-square" alt="macOS 13+ / iOS 16.2+ / PWA" />
  <img src="https://img.shields.io/badge/telemetry-Zero-24784A?style=flat-square" alt="Zero Telemetry" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-58544C?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <img src="./docs/assets/banner.svg" alt="FeatherCode Banner" width="100%" />
</p>

</div>

---

## 设计思路

FeatherCode 面向日常重度使用 Coding Agent 的开发者，围绕四条核心工程原则构建：

1. **直连官方协议，拒绝黑盒封装**：通过标准 stdio 管道直接通信官方 `codex app-server` 与 `agy acp`，原生模型、思考强度、实时额度与审批语义原样透传，绝不篡改用户 Prompt 或引入额外云端中间层。
2. **原生轻盈，多主机严格隔离**：进程调度、OpenSSH 传输、真交互 PTY 终端与本地元数据全部落在 Rust 内核，完整 macOS `.app` 仅约 **15.7 MiB**；本机与每台 SSH 主机拥有独立连接、会话与缓存，并行推进互不串扰。
3. **过程清晰透明，随时介入可控**：将复杂长任务拆解为「阶段步骤 → 独立可滚执行过程 → 最终答复」，命令输出、后台脚本日志、子 Agent 进度与文件变更各自归位；执行中可随时追加指令、排队或分支追问。
4. **桌面深度编码，离开工位依然在线**：Mac 端承载完整研发工作台并支持关窗后台保活；通过开源 AES-256-GCM 零知识端到端加密通道，随时在 iPhone（含锁屏实时活动与灵动岛）或移动网页接管进度与审批。

---

## 产品界面一览

### 1. 桌面三栏工作台：多主机并行、清晰执行流与双栏代码审查

左侧统一管理本机与多台 SSH 环境下的项目与历史会话；中间呈现结构化对话、实时执行过程、文件链接直达与多图灯箱；右侧集成了可拖拽双栏文件树、归属分明的代码 Diff、离线富预览与真交互 PTY 终端。

<p align="center">
  <img src="./docs/assets/screenshot-v044-desktop-light.png" width="49%" alt="FeatherCode 浅色三栏协同工作台" />
  &nbsp;
  <img src="./docs/assets/screenshot-v044-desktop-dark.png" width="49%" alt="FeatherCode 暖炭深色 SSH 远端工作台" />
</p>

### 2. 任务中枢：项目四列看板与多 Agent 小队编排

在全局任务中心统一处理跨环境的运行中、待审批与已完成任务；通过项目四列看板（待办 / 进行中 / 待验收 / 已完成）拖动触发执行与人工验收，并支持多 Agent 串行接力、并行汇总、定时任务与零 Cookie 的网页协作交接。

<p align="center">
  <img src="./docs/assets/screenshot-v044-board.png" width="100%" alt="FeatherCode 任务中心与项目四列看板" />
</p>

### 3. 移动伴侣：iOS 原生客户端、锁屏实时活动与零知识加密远控

在 Mac 设置中扫码一次即可建立 AES-256-GCM 端到端加密绑定，无需公网 VPS 或复杂组网。iPhone 端与桌面共享同一条权威执行队列，完整支持流式对话、运行中追加指令、审批、文件查阅、看板小队以及 iOS 16.2+ 锁屏任务卡与灵动岛（支持 Face ID 锁屏隐私保护）。

<p align="center">
  <img src="./docs/assets/screenshot-v044-mobile-chat.png" width="30%" alt="iPhone 移动端对话流与实时执行追踪" />
  &nbsp;&nbsp;
  <img src="./docs/assets/screenshot-v044-ios-live-activity.png" width="30%" alt="iOS 锁屏实时活动任务卡与灵动岛" />
  &nbsp;&nbsp;
  <img src="./docs/assets/screenshot-mobile-move.png" width="30%" alt="iPhone 侧栏项目树与会话管理" />
</p>

---

## 核心能力全景

- **双引擎官方协议 & 多主机并行**
  - **OpenAI Codex**：直连 `codex app-server --stdio`（可选 `proxy` 守护模式），支持动态模型/思考强度、实时额度、`thread/fork` 分支、上下文压缩与多账号 `CODEX_HOME`。
  - **Antigravity (AGY)**：支持本机与远程 Linux 通过 `agy acp --stdio --disable-telemetry` 接入，完整同步历史会话、动态模型、额度、步骤进度、文件 Diff、运行中实时追加与 MCP 状态。
  - **OpenSSH 原生直连与远程保活**：自动解析 `~/.ssh/config` 与非交互 Shell `PATH`，左侧轨道栏 `⌘1~⌘9` 瞬切环境；可选远程保活通道在断线重连后补发输出。
- **结构化执行流与交互体验**
  - 清晰的「提问 → 阶段步骤 → 独立滚动执行过程 → 最终答复」分层，回复完成后自动柔和折叠过程并支持原地回看。
  - 实时透视前台命令输出、后台长任务日志（Live Tail）以及 Codex / AGY 子 Agent 实时进度与时间线。
  - 运行中支持原生实时追加指令（Steering）与 Mac/iOS 单一权威队列同步；支持划词多条引用、侧边分支追问、`⌘V` 粘贴与拖拽图片、中文 IME 组合态防误发与智能分级时间戳。
- **代码审查、多格式预览与真 PTY 终端**
  - **双栏审查工作区**：文件树与 Diff 列表支持可拖拽折叠左右分栏、固定当前工具、`⌥⌘F` 铺满窗口与右键访达定位；点击回复中的文件链接或相对路径智能定位直达。
  - **归属分明的代码 Diff 与 Git Worktree**：严格区分「Agent 本轮修改 / 本会话修改 / 工作区原有修改」，支持 Worktree 并行开发，绝不执行 `git reset --hard` 等破坏性回滚。
  - **离线富预览**：语法高亮代码、跨轮多图缩放灯箱、PDF / Word / PPT / Excel / CSV 与独立 Origin 沙箱 HTML（`fcpreview://`）预览。
  - **真交互多标签终端**：基于 Rust `portable-pty` + `@xterm/xterm`，支持本机 `$SHELL -l` 与远程 `ssh -tt` 彩色交互。
- **多 Agent 协作与任务中枢**
  - 全局任务中心与额度看板、项目四列看板驱动执行与人工验收、多 Agent 串并行小队编排、定时任务与内置零 Cookie ChatGPT 网页交接扩展（`extensions/chatgpt/`）。
- **跨端伴侣与后台保活**
  - macOS 点击关闭按钮自动转入后台保活并配合菜单栏托盘与 Dock 角标；支持开源 Cloudflare Worker 零知识密文盲转发（`relay/cloudflare-worker/`）与局域网加密直连，支持按环境配置桌面独占或仅局域网访问。

---

## 架构与安全底线

```text
官方 CLI（本机 / 多台 SSH 主机）
  ├── codex app-server --stdio
  └── agy acp --stdio --disable-telemetry
         ⇅  stdio / OpenSSH 参数数组（零 Shell 拼接）
FeatherCode macOS 内核（Tauri 2 + Rust + SQLite）
  ├── 多环境严格隔离管理器 & 单一权威执行队列
  ├── Git 归属审查 / PTY 终端 / 本地离线预览沙箱
         ⇅  AES-256-GCM 零知识端到端加密（密钥不出设备）
FeatherCode 移动伴侣（iOS 16.2+ 原生 App / 移动网页）
```

- **零遥测与零隐式更新**：无任何第三方统计、埋点、错误上报或后台静默更新，仓库内置 `scripts/health-check.sh` 静态零遥测审计。
- **零凭证接触**：严禁读取、解析、复制或上传 `~/.codex/auth.json`、SSH 私钥或浏览器 Cookie。
- **严守安全边界**：全部外部命令使用参数数组调用、严禁关闭 `StrictHostKeyChecking`；三档权限（请求确认 / 自动模式 / 完全访问）严格透传官方语义，完全访问需二次确认。

---

## 下载与安装

### 方式一：直接下载安装包（推荐）

前往 [GitHub Releases](https://github.com/hou3301-byte/FeatherCode/releases) 查看全部版本变更，或直接下载最新版：

[下载 FeatherCode v0.4.5 for macOS](https://github.com/hou3301-byte/FeatherCode/releases/download/v0.4.5/FeatherCode_0.4.5_aarch64.dmg)（Apple Silicon，macOS 13+）· [iOS 构建与 TestFlight 指南](./docs/ios-testflight-guide.md)

1. 双击打开 `.dmg`，将 **FeatherCode.app** 拖入 **Applications** 目录。
2. 安装包采用本地临时签名（未公证），建议先对照发行说明核对 SHA-256，首次启动如遇系统提示请在「系统设置 → 隐私与安全性」放行。
3. 启动后默认预置本机环境；点击左侧轨道栏 `+` 即可从 `~/.ssh/config` 一键接入远程主机。

### 方式二：从源码开发与构建

#### 环境要求
- macOS 13.0+（Apple Silicon 实测验证）
- Node.js `>= 22`、`pnpm >= 10`
- Rust (`rustc` / `cargo`) 与 Xcode Command Line Tools
- 本机或远程主机已安装官方 Codex CLI 或 AGY CLI 并完成官方登录

```bash
# 1. 安装前端依赖
pnpm install

# 2. 启动完整 Tauri 2 开发应用
pnpm tauri dev

# 3. 运行全量零遥测审计、Lint、前后端单元测试与前端构建
bash scripts/health-check.sh

# 4. 一键打包 macOS .app 与 .dmg
bash scripts/package-macos.sh
```

---

## 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `⌘1` ~ `⌘9` | 在左侧轨道栏快速切换不同 Agent / 远程环境 |
| `⌘K` | 打开全局命令面板 |
| `⌘N` | 新建会话 |
| `⌘B` | 展开 / 收起左侧栏 |
| `⇧⌘D` | 展开 / 收起右侧审查面板 |
| `⌥⌘F` | 右侧工具栏铺满窗口（`Esc` 还原） |
| `⌘,` | 打开偏好与环境设置 |
| `⇧⌘N` | 打开新窗口 |
| `Enter` / `Shift+Enter` | 发送消息 / 换行（中文 IME 组合态安全防误发） |

---

## 项目文档索引

- 工程协作规范：[AGENTS.md](./AGENTS.md)
- 架构设计说明：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- 架构决策记录：[docs/DECISIONS.md](./docs/DECISIONS.md)
- 开发进度日志：[docs/PROGRESS.md](./docs/PROGRESS.md)
- 安全与隐私审计报告：[docs/security-audit.md](./docs/security-audit.md)
- 性能实测报告：[docs/performance-report.md](./docs/performance-report.md)
- 验收测试记录：[docs/ACCEPTANCE.md](./docs/ACCEPTANCE.md)
- 官方 Codex 升级维护指南：[docs/codex-upgrade-guide.md](./docs/codex-upgrade-guide.md)
- Tauri 2 iOS 构建与 TestFlight 发布指南：[docs/ios-testflight-guide.md](./docs/ios-testflight-guide.md)
- 开源 E2EE 零知识中继源码：[relay/cloudflare-worker/](./relay/cloudflare-worker/)
- 开源许可协议：[LICENSE](./LICENSE)

---

## 许可协议

本项目采用 **MIT License** 开源，完整条款见 [LICENSE](./LICENSE)。
