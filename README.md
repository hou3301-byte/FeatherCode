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
  <a href="https://github.com/hou3301-byte/FeatherCode/releases"><img src="https://img.shields.io/badge/release-v0.2.1-D97757?style=flat-square" alt="Release v0.2.1" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%2013%2B%20%C2%B7%20Mobile%20PWA%20%C2%B7%20iOS-1D1C1A?style=flat-square" alt="macOS 13+ / Mobile" />
  <img src="https://img.shields.io/badge/telemetry-Zero-2F7D4C?style=flat-square" alt="Zero Telemetry" />
  <a href="./THIRD_PARTY_NOTICES.md"><img src="https://img.shields.io/badge/license-MIT-5C5851?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <img src="./docs/assets/banner.svg" alt="FeatherCode Banner" width="100%" />
</p>

</div>

---

## 界面预览

### 浅色暖纸模式 · 三栏工作台与代码 Diff 审查

> 左侧极细双引擎轨道栏（`⌘1~⌘9` 秒切）+ 统一可折叠项目树；中间支持单层思考摘要、工具调用聚合、GFM 表格、Callout 重点提示、语法高亮与文件交付物一键预览；右侧独立 Diff 审查面板严格区分 Agent 修改归属。

![FeatherCode 浅色暖纸模式与代码 Diff 审查](./docs/assets/screenshot-light-diff.png)

### 深色暖炭模式 · AGY 多步骤进度与实时额度上下文

> 自由切换浅色 / 深色 / 跟随系统；原生呈现 `4/4 steps` 任务步骤进度卡与每轮文件改动汇总条，右侧实时展示 5 小时 / 每周额度窗口与会话 Token 拆分明细；切换环境时后台运行中的 Agent 持续执行不中断。

![FeatherCode 深色暖炭模式与上下文额度](./docs/assets/screenshot-dark-agy.png)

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
  - **中间富排版对话区**：采用原生文档流 + 智能分页窗口渲染（彻底消除长会话动态高度错位），支持舒适 / 宽屏 / 全宽阅读宽度切换、单层思考摘要、同类工具调用聚合、GFM 表格、Callout 提示块、KaTeX 公式、代码块复制以及中文文件路径点击直达预览（支持图片、目录浏览与调用 macOS 原生应用打开 PDF/Office 文档）。
  - **增强型中文输入框**：严格中文 IME 组合输入防误发、`Enter` 发送 / `Shift+Enter` 换行、草稿自动保存、拖拽/粘贴文件与图片、`@` 文件引用、`/` 快捷指令、执行中追加指令（`turn/steer`）、消息排队与中断。
  - **动态模型、权限与配置持久化**：实时读取当前账号真实支持的模型、思考强度、Fast 速度档位与额度，支持每会话及跨会话环境级偏好 SQLite 持久化；**绝不硬编码模型名，绝不默认提升为 Full Access**。
  - **右侧多功能审查面板**：
    - **代码 Diff**：Unified / 对比双视图、忽略空白、严格区分「Agent 本轮修改 / Agent 本会话修改 / 工作区原有修改（只读保护）」，严禁 `git reset --hard`。
    - **文件预览 / Git / 上下文 / MCP & Skills**：延迟加载工作区文件树、Git 分支与 Worktree 状态、Token 拆分与额度窗口、MCP 工具与 Skills 清单。
    - **真实交互式 PTY 终端**：基于 Rust `portable-pty` + `@xterm/xterm` 真 POSIX 伪终端，支持本机 `$SHELL -l` 与远程 `ssh -tt` 彩色交互、多标签页与一键在系统终端 / iTerm 中打开。
- **手机扫码零门槛远程控制（v0.2.0 新增 · AES-256-GCM 端到端加密）**
  - **扫一次二维码永久绑定**：在 Mac 设置页开启「扫码远控」即离线生成高清配对二维码，iPhone 相机或移动端 App 扫一下即可随时随地操控 Mac 上的 Codex 与 AGY，**无需自备 VPS、无需域名、无需配置网络**。
  - **严格零知识端到端加密**：256 位对称密钥仅存于用户自己的 Mac 与手机本地（通过 URL `#` 锚点传递，永不发往服务器），开源中继（`relay/cloudflare-worker/`）仅转发密文帧，绝不可见对话、代码或审批正文；也支持自定义中继地址或自有 VPS OpenSSH 反向隧道。
  - **统一移动前端（PWA & Tauri 2 iOS 同源）**：与桌面端共享满血 `MarkdownRenderer`（GFM 表格、Callout 提示块、14 种语言高亮代码块、KaTeX 公式）、单层思考摘要、`4/4 steps` 步骤卡、工具聚合、底部只读 Diff 审查抽屉与安全文件/目录/图片/PDF 预览抽屉。
- **零遥测 · 零凭证接触 · 低资源占用**
  - 无任何第三方统计、埋点、错误上报或隐式自动更新。
  - 不读取、不复制 `~/.codex/auth.json`、SSH 私钥或浏览器 Cookie。
  - 不调用额外模型生成标题、摘要或翻译，不向 Prompt 注入隐藏指令。
  - 完整 macOS `.app`（内嵌移动伴侣前端与全部 KaTeX 字体）仅约 **11.5 MB**，空闲内存约 **150~170 MB**（含 WebKit 全部子进程）。

---

## 下载与安装

### 方式一：直接下载安装包（推荐）

前往 [GitHub Releases](https://github.com/hou3301-byte/FeatherCode/releases) 下载最新 `FeatherCode_0.2.1_aarch64.dmg`：

1. 双击打开 `.dmg`，将 **FeatherCode.app** 拖入 **Applications** 目录。
2. 当前发行包暂未经过 Apple Developer 签名公证，首次打开若出现 Gatekeeper 提示，请右键点击应用选择「打开」，或在「系统设置 → 隐私与安全性」中点击「仍要打开」（或在终端执行 `xattr -dr com.apple.quarantine /Applications/FeatherCode.app`）。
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
