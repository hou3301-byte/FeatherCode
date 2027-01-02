<div align="center">

<p>
  <img src="./docs/assets/logo.png" alt="FeatherCode Logo" width="108" height="108" />
</p>

<h1>FeatherCode</h1>

<p><strong>面向 macOS 与 iOS 的轻量级 Codex &amp; AGY 协同工作台</strong></p>

<p>
  基于 <strong>Tauri 2 + Rust + React 19 + TypeScript + Tailwind CSS v4</strong> 原生构建，默认简体中文界面。<br/>
  直连官方 <code>codex app-server</code> 与 <code>agy acp</code> 协议，支持本机 macOS 与多台远程 SSH Linux 主机并行隔离、后台任务实时日志、项目看板小队与 iOS 锁屏任务卡，零遥测、零凭证接触。
</p>

<p>
  <a href="https://hou3301-byte.github.io/FeatherCode/"><img src="https://img.shields.io/badge/website-GitHub%20Pages-145B78?style=flat-square" alt="FeatherCode Website" /></a>
  <a href="https://github.com/hou3301-byte/FeatherCode/releases"><img src="https://img.shields.io/badge/release-v0.4.4-D97757?style=flat-square" alt="Release v0.4.4" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%2013%2B%20%C2%B7%20iOS%2016.2%2B%20%C2%B7%20PWA-1D1C1A?style=flat-square" alt="macOS 13+ / iOS 16.2+ / PWA" />
  <img src="https://img.shields.io/badge/telemetry-Zero-24784A?style=flat-square" alt="Zero Telemetry" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-58544C?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <img src="./docs/assets/banner.svg" alt="FeatherCode Banner" width="100%" />
</p>

</div>

---

## 界面一览

### 1. 桌面三栏工作台：后台任务实时日志、海青文件令牌与双栏审查

执行中的命令自动展开实时输出视口并跟底，后台长任务按 `1.5s` 安全 Live Tail 拉取最新日志（本机与 SSH 均支持）并可一键打开完整日志；回复正文中的文件与源码路径以克制的**海青微雾令牌**呈现，点击直达右侧双栏预览与归属分明的代码 Diff。

<p align="center">
  <img src="./docs/assets/screenshot-v044-desktop-light.png" width="49%" alt="FeatherCode v0.4.4 浅色工作台：后台任务实时日志、海青文件令牌与右侧双栏 Diff" />
  &nbsp;
  <img src="./docs/assets/screenshot-v044-desktop-dark.png" width="49%" alt="FeatherCode v0.4.4 深色 SSH AGY 工作台与实时日志" />
</p>

### 2. 任务中心：项目四列看板与多 Agent 小队编排

在「任务中心 → 项目看板」按项目组织待办、进行中、待验收与已完成卡片，一键启动或拖动执行，支持顺序自动运行与手动验收；「小队编排」支持串行接力、并行汇总、逐步确认与 ChatGPT 零 Cookie 浏览器扩展交接，并与 iOS 端实时共享状态。

<p align="center">
  <img src="./docs/assets/screenshot-v044-board.png" width="100%" alt="FeatherCode 项目四列看板与多 Agent 小队编排" />
</p>

### 3. iOS 原生伴侣：全新锁屏任务卡、灵动岛与端到端加密远控

在 Mac 设置页扫一次二维码永久绑定（AES-256-GCM 零知识端到端加密，无需 VPS 与域名）。iOS 16.2+ 原生客户端全面重构**锁屏实时活动任务卡与灵动岛**：暖炭质感底色 + 双引擎徽章 + 项目与环境标签 + 任务标题 + 当前工具/步骤摘要 + 分段进度条 + 审批阻断高亮 + Face ID 原生锁屏隐私保护（也可在任务中心一键切换隐藏详情），轻点卡片直达应用。

<p align="center">
  <img src="./docs/assets/screenshot-v044-mobile-chat.png" width="30%" alt="iPhone 对话流、后台任务实时日志与海青可预览文件令牌" />
  &nbsp;&nbsp;
  <img src="./docs/assets/screenshot-v044-ios-live-activity.png" width="30%" alt="iOS 锁屏实时活动任务卡与灵动岛：运行中分段进度条与审批高亮态" />
  &nbsp;&nbsp;
  <img src="./docs/assets/screenshot-mobile-move.png" width="30%" alt="iPhone 侧栏项目树与会话移动确认" />
</p>

---

## v0.4.4 核心更新亮点

- **后台任务可视化与实时流式输出（桌面 + iOS）**：保留 AGY 真实命令行与摘要，自动识别后台任务 `taskId` 与日志路径；前台命令执行中自动展开实时跟底输出，后台任务支持 1.5s 安全磁盘 Live Tail（本机 Seek / SSH 参数数组 `tail -c`）、暂停/继续跟踪、手动刷新与一键预览完整日志。
- **正文可预览文件质感升级**：取消生硬黑下划线，升级为明暗双主题适配的海青微雾行内文件令牌（柔和微底 + 1px 细微内边 + 自然折行），与行内代码及网页外链一眼区分。
- **iOS 锁屏任务卡与灵动岛全面重构**：三层高密度锁屏卡片 + 灵动岛 Compact / Minimal 环形进度 / Expanded 四态重做，支持 `feathercode://task` 点击直达、终态耗时留存 3 分钟与 Face ID 锁屏隐私保护。
- **AGY 原生实时追加（Steering）与跨端权威队列同步**：桌面与 iOS 在 AGY 运行中均可实时追加方向，待发送队列收口至 Rust 单一权威源实时双向同步，并补齐移动端无 `turnId` 直接中断、会话重命名/归档、`/compact` 与 `@` 文件引用。
- **精简开源协议与文档**：清理全部历史参考说明，统一使用根目录独立 [LICENSE](./LICENSE)（MIT License）。

---

## 核心特性

- **双引擎官方协议原生接入（Codex + AGY）**
  - **OpenAI Codex**：直连 `codex app-server --stdio`（可选 `proxy` 守护模式），基于 `codex-cli 0.180.0` 实测验证；支持官方 `thread/fork` 任意已完成轮次分支、动态模型/思考强度与实时额度。
  - **Antigravity (AGY)**：支持本机与远程 Linux 通过 `agy acp --stdio --disable-telemetry` 接入，完整同步历史会话、动态模型、实时额度、`update_steps` 步骤进度卡、文件 Diff、运行中原生实时追加与 MCP 列表。
  - **多环境严格隔离**：本机与各 SSH 远程环境独立持有进程、会话、路径与缓存；最左侧轨道栏 `⌘1~⌘9` 瞬切环境，后台任务持续运行互不干扰。
- **本机与多台 SSH Linux 主机安全直连**
  - 自动解析 `~/.ssh/config` 主机别名与非交互 Shell 下的 `PATH` 探测；严禁 Shell 命令拼接，严禁关闭 `StrictHostKeyChecking`，支持可选远程保活通道与断线补发。
- **面向中文与长任务打磨的三栏工作台**
  - **左侧可折叠项目树**：统一收纳项目目录与历史会话，支持展开/折叠记忆、一键新建会话、跨项目移动会话、搜索、置顶、重命名与归档。
  - **中间富排版对话区**：三档权限菜单（请求确认 / 自动模式 / 完全访问需二次确认）、中文 IME 防误发输入框、`⌘V` 粘贴与拖拽图片、划词多条引用与侧边追问、流式回答自动折叠执行过程、智能分级提问/回答具体时间、GFM 表格/Callout/KaTeX 与跨轮多图灯箱。
  - **右侧双栏审查面板**：文件树与 Diff 列表支持可拖拽折叠的左右分栏、固定当前工具、`⌥⌘F` 铺满窗口与右键菜单（复制路径/相对路径/访达定位）；内置 PDF/Word/PPT/Excel/CSV 与 `fcpreview://` HTML 离线沙箱预览；严格区分「Agent 本轮修改 / 本会话修改 / 工作区原有修改」，绝不执行 `git reset --hard`。
  - **真交互 PTY 多标签终端**：基于 Rust `portable-pty` + `@xterm/xterm`，支持本机 `$SHELL -l` 与远程 `ssh -tt` 彩色交互与一键拉起系统终端/iTerm。
- **零遥测 · 零凭证接触 · 轻盈低占用**
  - 无任何第三方统计、埋点、错误上报或隐式自动更新；严禁读取或上传 `~/.codex/auth.json`、SSH 私钥或浏览器 Cookie。
  - 完整 macOS `.app`（含内嵌移动前端与离线字体）约 **15.6 MiB**。

---

## 下载与安装

### 方式一：直接下载安装包（推荐）

[下载 FeatherCode 0.4.4 for macOS](https://github.com/hou3301-byte/FeatherCode/releases/download/v0.4.4/FeatherCode_0.4.4_aarch64.dmg)（Apple Silicon，macOS 13 或更高版本）。[查看发行说明](https://github.com/hou3301-byte/FeatherCode/releases/tag/v0.4.4) 或 [iOS 构建与 TestFlight 指南](./docs/ios-testflight-guide.md)。

1. 双击打开 `.dmg`，将 **FeatherCode.app** 拖入 **Applications** 目录。
2. 此包使用本地临时签名，未经 Apple Developer ID 公证。建议先对照发行说明核对 DMG 的 SHA-256，首次启动如遇系统提示请在「系统设置 → 隐私与安全性」放行。
3. 首次启动自动预置本机 macOS 环境；点击左侧轨道栏 `+` 即可从 `~/.ssh/config` 一键接入远程 Linux 主机。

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
