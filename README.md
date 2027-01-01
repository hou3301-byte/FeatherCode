<div align="center">

<p>
  <img src="./docs/assets/logo.png" alt="FeatherCode Logo" width="112" height="112" />
</p>

<h1>FeatherCode</h1>

<p><strong>面向 macOS 的轻量级 Codex &amp; AGY 桌面工作台</strong></p>

<p>
  基于 <strong>Tauri 2 + Rust + React 19 + TypeScript + Tailwind CSS v4</strong> 构建，默认简体中文界面。<br/>
  直连官方 <code>codex app-server</code> 与 <code>agy acp</code> 协议，支持本机 macOS 与多台远程 Linux 主机 OpenSSH 并行隔离，零遥测、零凭证接触、低内存常驻。
</p>

<p>
  <a href="https://hou3301-byte.github.io/FeatherCode/"><img src="https://img.shields.io/badge/website-GitHub%20Pages-2B6B7C?style=flat-square" alt="FeatherCode Website" /></a>
  <a href="https://github.com/hou3301-byte/FeatherCode/releases"><img src="https://img.shields.io/badge/release-v0.4.1-2563EB?style=flat-square" alt="Release v0.4.1" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%2013%2B%20%C2%B7%20Mobile%20PWA%20%C2%B7%20iOS-1D1C1A?style=flat-square" alt="macOS 13+ / Mobile" />
  <img src="https://img.shields.io/badge/telemetry-Zero-2F7D4C?style=flat-square" alt="Zero Telemetry" />
  <a href="./THIRD_PARTY_NOTICES.md"><img src="https://img.shields.io/badge/license-MIT-5C5851?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <img src="./docs/assets/banner.svg" alt="FeatherCode Banner" width="100%" />
</p>

</div>

---

## v0.4.1 体验重塑、项目看板、工具模型与 iOS 全量对齐

- **权限三档与对话质感升级**：输入框权限简化为「请求确认 / 自动模式 / 完全访问（需二次确认）」，新增展开长文编辑、正文直接引用与侧边追问、流式回答自动折叠执行过程，以及按 Alma 逻辑展示的提问与回答具体时间（当天 `HH:mm`、跨日含日期、悬停即刻显示完整年月日时分秒）。
- **附件画廊、多图灯箱与即刻悬停提示**：回复内的图片与文档以大图画廊和文件卡片展示；放大灯箱支持跨轮次切换当前会话全部输出图片；全局 `title` 控件移入零延迟显示提示框；修复回复内外部链接与 `~/` 路径打开问题。
- **右侧双栏工具、全窗口与右键菜单**：文件树与变更列表升级为可拖拽调宽、可折叠的左右分栏结构，顶栏支持固定当前工具与 `⌥⌘F` 铺满窗口；文件树与变更列表右键支持复制路径、复制相对路径与在访达中打开。
- **项目看板、小队与标题工具模型**：任务中心重做为项目四列看板与小队编排（接力/并行/逐步确认/ChatGPT 网页交接），新会话首条文字发送后可选由 Codex `GPT-5.6-Luna` / AGY `Gemini Helium (Low)` 后台生成标题。
- **iOS / 移动端全面对齐**：移动端同步三档权限菜单、图片附件、长文编辑、跨轮多图切图、项目弹簧折叠动效、项目文件浏览、项目看板与小队标签页，以及跨端标题同步。

### 看板、小队与网页交接说明

在「任务中心 → 看板」选择项目或新建看板，点「添加卡片」输入标题和可选详情。拖到「进行中」或点击播放按钮启动。完成后可以验收或附说明退回。「自动运行」需确认当批待办，离开看板即停止后续排队。正在工作的会话和等待处理的提问集中在「任务」。

原工作流入口移到「任务中心 → 小队」。选项目、队形并填写目标后，可直接存到待办或启动。可从「我的小队」使用旧模板，点「自定义步骤」串行或并行安排 Agent。用 `{{输入}}` 引用任务原文，用 `{{1}}` 引用第一个步骤的结果。每一步都能指定项目和模型，启动前请检查交付对象与调用次数。

如需使用 ChatGPT 网页版，先进入「设置 → 浏览器扩展」，为 Chrome 或 Edge 点击「安装扩展」。在浏览器扩展管理页打开开发者模式，把 Finder 选中的文件夹拖入该页，或用「加载已解压的扩展程序」选择该文件夹。若管理页没有自动打开，可访问 `chrome://extensions/` 或 `edge://extensions/`。保留扩展文件夹，确保浏览器当前配置已登录 ChatGPT。

在网页步骤点击「打开并预填」，核对指令后发送。专用标签页中，点击已完成回复下的「交回 FeatherCode」会交付该条回复并继续工作流，后续模型调用可能消耗额度。选中部分文字右键交回可先编辑。网页结构变化可能影响按钮，仍可手动粘贴或导入。扩展仅在本机临时端口交接，不读取浏览器 Cookie。请遵守所用服务的条款和工作区的数据规则。

## v0.3.12 界面预览

### 直接粘贴与拖拽图片

在输入框中按 `⌘V` 可直接粘贴截图、网页图片或访达中复制的图片文件，也支持从访达、桌面、截图浮窗或浏览器直接拖拽图片与文件到窗口中。输入框内实时展示图片缩略图并支持点击放大预览，支持纯图片发送；在本地 Mac 与 SSH 远程 Linux 环境下均可同时发给 Codex 与 AGY。

### 从新会话开始

打开一条历史会话，再点击「新会话」或按 `⌘N`，新聊天会沿用当前会话的工作目录。也可以直接点项目旁的 `+`。发送前，点居中输入框下方的完整路径即可切换目录。发送第一条消息时才会创建会话。

如果会话归错了项目，在侧栏找到这条会话，点「移动到其他项目」，核对目标路径后确认。只能移到当前环境中已保存的项目。后续任务使用新目录，历史消息保留，磁盘上的文件和 Git 变更都留在原处。

![桌面新会话，中央是欢迎语和输入框，下方显示项目与模型设置](./docs/assets/screenshot-new-chat.png)

### 看结果，按需展开过程

任务执行时可查看进度。回答完成后，思考摘要、进度消息和工具调用自动收起。点击「思考过程」或「执行过程」即可[展开查看详情](./docs/assets/screenshot-process.png)。

在回答下方点「分支」，就能保留原对话，换个方向继续聊。Codex 支持从指定的已完成轮次分支。支持分支的 AGY 版本可从最后一轮已完成的回答分支。创建分支不会自动发送消息。

![深色对话中的过程折叠入口和回答下方的分支操作](./docs/assets/screenshot-chat-dark.png)

### 预览 AGY 生成的文件

点击回答中的文件链接或变更列表里的文件名，可以直接预览 AGY 在会话目录中生成的 Markdown、图片、PDF 等文件。Mac 端会核对环境、项目和会话，单个文件上限为 15 MiB。SSH 主机需要安装 Python 3。隐藏配置、符号链接和硬链接不开放预览。

### 在手机上继续

手机发出第一条消息后，新会话会出现在侧栏，所属项目按最近活动排序。点输入框下方的路径可以浏览 Mac 或 SSH 主机上的目录、添加已有项目或新建文件夹。将 Mac 和手机同步更新到 0.3.2 后，可以在手机侧栏移动会话。

输入框内可切换模型。当前模型支持自定义思考深度时，旁边会列出该模型实际提供的选项。

iOS 16.2 及以上版本的原生客户端支持锁屏实时活动和灵动岛（需机型支持）。卡片只显示任务状态、引擎、数量和计时。没有接入远程推送，iOS 暂停应用后可能延迟更新，超过两分钟未同步时会提示「等待同步」。下图为演示项目与对话。

<p align="center">
  <img src="./docs/assets/screenshot-mobile-new.png" width="30%" alt="手机新会话、模型与思考深度选择" />
  &nbsp;&nbsp;
  <img src="./docs/assets/screenshot-mobile-move.png" width="30%" alt="手机侧栏移动会话，确认目标目录" />
  &nbsp;&nbsp;
  <img src="./docs/assets/screenshot-mobile-chat.png" width="30%" alt="手机对话中的过程折叠、引用、侧边追问和分支" />
</p>

---

## 核心特性

- **双引擎官方协议原生接入（Codex + AGY）**
  - **OpenAI Codex**：直接通过 `codex app-server --stdio`（或可选官方 `codex app-server proxy` 守护代理）通信，已基于 `codex-cli 0.180.0` 实测验证；支持会话写锁冲突检测与官方 `thread/fork` 一键派生新会话继续。
  - **Antigravity (AGY)**：支持本机与远程 Linux 通过 `agy acp --stdio --disable-telemetry` 接入，完整同步历史会话、动态模型、实时额度、`update_steps` 步骤进度卡、文件 Diff 与 MCP 列表。
  - **多环境并行隔离**：本机与各 SSH 远程环境独立持有进程、会话、路径与设置缓存；支持 `⌘1~⌘9` 在最左侧极细轨道栏瞬间切换引擎，前台切换时后台任务持续运行并实时展示运行/待审批角标。
- **本机与多远程 SSH 环境安全连接**
  - 自动解析 `~/.ssh/config` 主机别名，支持 SSH Key / SSH Agent / 自定义端口 / 自定义 CLI 路径。
  - 内置非交互 Shell 下的 `PATH` 自动探测（自动发现 `~/.local/bin/{codex,agy}`、`~/.cargo/bin/` 等常见位置）。
  - 严禁拼接 Shell 命令（全部采用 `Command::arg(...)` 参数数组），严禁关闭 `StrictHostKeyChecking`。
  - 精准区分断线状态（SSH 通道断开 / 后端进程退出 / Daemon 远程可能继续运行），绝不虚假承诺直连断线任务继续运行。
- **面向中文与长任务打磨的三栏工作台**
  - **左侧统一可折叠项目树**：项目目录与历史会话统一收纳，支持展开/折叠记忆、项目行 `+` 一键新建会话、同名目录来源区分，以及搜索、置顶、重命名、归档与未读完成提示。
  - **中间富排版对话区**：采用原生文档流 + 智能分页窗口渲染（彻底消除长会话动态高度错位），支持舒适 / 宽屏 / 全宽阅读宽度切换、回答完成后自动折叠过程、同类工具调用聚合、GFM 表格、Callout 提示块、KaTeX 公式、代码块复制以及中文文件路径点击直达预览（支持图片、目录浏览与调用 macOS 原生应用打开 PDF/Office 文档）。
  - **增强型中文输入框**：严格中文 IME 组合输入防误发、`Enter` 发送 / `Shift+Enter` 换行、草稿自动保存、拖拽/粘贴文件与图片、`@` 文件引用、`/` 快捷指令、执行中追加指令（`turn/steer`）、消息排队与中断。
  - **动态模型、权限与配置持久化**：实时读取当前账号真实支持的模型、思考强度、Fast 速度档位与额度，支持每会话及跨会话环境级偏好 SQLite 持久化；**工具模型须匹配环境清单，绝不默认提升为 Full Access**。
  - **右侧多功能审查面板**：
    - **代码 Diff**：Unified / 对比双视图、忽略空白、严格区分「Agent 本轮修改 / Agent 本会话修改 / 工作区原有修改（只读保护）」，严禁 `git reset --hard`。
    - **文件预览 / Git / 上下文 / MCP & Skills**：延迟加载工作区文件树、Git 分支与 Worktree 状态、Token 拆分与额度窗口、MCP 工具与 Skills 清单。
    - **真实交互式 PTY 终端**：基于 Rust `portable-pty` + `@xterm/xterm` 真 POSIX 伪终端，支持本机 `$SHELL -l` 与远程 `ssh -tt` 彩色交互、多标签页与一键在系统终端 / iTerm 中打开。
- **手机扫码零门槛远程控制（AES-256-GCM 端到端加密）**
  - **扫一次二维码永久绑定**：在 Mac 设置页开启「扫码远控」即离线生成高清配对二维码，iPhone 相机或移动端 App 扫一下即可随时随地操控 Mac 上的 Codex 与 AGY，**无需自备 VPS、无需域名、无需配置网络**。
  - **严格零知识端到端加密**：256 位对称密钥仅存于用户自己的 Mac 与手机本地（通过 URL `#` 锚点传递，永不发往服务器），开源中继（`relay/cloudflare-worker/`）仅转发密文帧，绝不可见对话、代码或审批正文；也支持自定义中继地址或自有 VPS OpenSSH 反向隧道。
  - **统一移动前端（PWA & Tauri 2 iOS 同源）**：与桌面端共享 `MarkdownRenderer`（GFM 表格、Callout 提示块、14 种语言高亮代码块、KaTeX 公式）、回答完成后自动折叠过程、`4/4 steps` 步骤卡、工具聚合、底部只读 Diff 审查抽屉与安全文件/目录/图片/PDF 预览抽屉。
- **零遥测 · 零凭证接触 · 低资源占用**
  - 无任何第三方统计、埋点、错误上报或隐式自动更新。
  - 不读取、不复制 `~/.codex/auth.json`、SSH 私钥或浏览器 Cookie。
  - 「设置 → 工具模型」可独立关闭 Codex 或 AGY 的标题总结。默认在桌面新对话首次发送成功后，用当前环境的 GPT-5.6-Luna 或 Gemini Helium 最低思考档额外调用一次，仅取首条文字前 1200 个字符并进行脱敏。手动标题优先，缺少匹配模型时沿用首句。
  - 完整 macOS `.app`（内嵌移动伴侣前端与全部 KaTeX 字体）约 **12 MiB**。

---

## 下载与安装

### 方式一：直接下载安装包（推荐）

[下载 FeatherCode 0.4.1 for macOS](https://github.com/hou3301-byte/FeatherCode/releases/download/v0.4.1/FeatherCode_0.4.1_aarch64.dmg)（Apple Silicon，macOS 13 或更高版本）。[查看发行说明](https://github.com/hou3301-byte/FeatherCode/releases/tag/v0.4.1) 或 [iOS 构建指南](./docs/ios-testflight-guide.md)。

1. 双击打开 `.dmg`，将 **FeatherCode.app** 拖入 **Applications** 目录。
2. 此包使用本地临时签名，未经 Apple Developer ID 签名或公证。建议先对照发行说明核对 DMG 的 SHA-256。首次启动若遇系统提示，请在确认来源后前往「系统设置 → 隐私与安全性」处理。
3. 首次启动会自动预置本机 macOS 环境；如需连接远程 Linux 主机，点击最左侧轨道栏 `+` 或在「设置 → 环境与 SSH 连接」中从你的 `~/.ssh/config` 一键添加即可。

### 方式二：从源码开发与构建

#### 环境要求
- macOS 13.0+（Apple Silicon 已实测验证）
- Node.js `>= 22`、`pnpm >= 10`
- Rust (`rustc` / `cargo`) 与 Xcode Command Line Tools
- 本机或远程主机已安装官方 Codex CLI（推荐 `0.180.0+`）或 AGY CLI 并完成官方登录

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
- Tauri 2 iOS 构建与 TestFlight 发布指南：[docs/ios-testflight-guide.md](./docs/ios-testflight-guide.md)
- 开源 E2EE 零知识中继源码：[relay/cloudflare-worker/](./relay/cloudflare-worker/)
- 第三方开源许可证声明：[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)

---

## 许可协议

本项目主体源码采用 **MIT License**。对上游参考项目及开源依赖的完整许可声明详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) 与 `third-party-licenses/`。
