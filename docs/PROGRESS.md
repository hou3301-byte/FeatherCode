# FeatherCode 开发进度跟踪 (PROGRESS.md)

## 当前阶段
**阶段六：打包与交付（已完成）**

## 已完成事项
- [x] **阶段一（调研与技术验证）**：
  - 安装本机 `rust 1.101.0` / `pnpm 12.31.0`，升级 `node 26.15.1`。
  - 探测远程 Linux 环境官方 `codex-cli 0.180.0`（`~/.local/bin/codex`），导出 849 个 TS 协议文件与 335 个 JSON Schema，跑通 SSH stdio 全量只读协议链路。
  - 拉取并静态只读审计 T3 Code `v0.1.18`（MIT），输出 `docs/t3-source-audit.md`、`docs/upstream-components.md`、`THIRD_PARTY_NOTICES.md`、`third-party-licenses/t3code-MIT-LICENSE.txt`。
- [x] **阶段二（核心架构）**：
  - 搭建 Tauri 2 + Rust + React 19 + TypeScript + Vite + Tailwind CSS v4 + Zustand 独立工程。
  - 实现 10 个 Rust 核心模块：`security`、`diagnostics`、`ssh`、`transport`、`protocol`、`codex`、`git`、`workspace`、`storage`、`commands`。
  - 实现前端按 `envId` 严格隔离的状态管理与 16ms 动画帧批处理事件归约器 `eventReducer`。
- [x] **阶段三（P0 核心主流程）**：
  - 三栏可调宽度/可折叠中文 Monochrome 工作台、环境切换与项目管理、原生历史会话读取/搜索/置顶/重命名/归档。
  - 虚拟滚动对话流、安全 Markdown（GFM/公式/高亮/防外链追踪图/路径直跳）、同类工具调用聚合展示、任务计划进度、官方审批与用户输入卡片。
  - 中文 IME 防误发输入框、`@` 模糊文件引用、`/` 官方斜杠命令、运行中 `turn/steer` 追加与消息排队、动态模型与思考强度/Fast/权限配置、额度与上下文悬浮面板、区分归属的双视图 Diff 审查。
- [x] **阶段四（P1 增强功能）**：
  - 右侧文件树预览、Git 分支与 Worktree、MCP 服务与 Skills 列表、内置受控沙箱终端、全局命令面板（`⌘K`）、全局快捷键、多窗口、会话 Markdown 导出、浅色/深色/跟随系统主题与字号定制、macOS 原生通知与 Dock 待审批角标、脱敏诊断日志面板。
- [x] **阶段五（质量、安全与真机实测）**：
  - 完成全量自动化测试（前端 13 项 + Rust 10 项）、静态零遥测审计、`lsof` 零端口验证。
  - 真机启动 `FeatherCode.app` 捕获并修复 OpenSSH 探测脚本参数传递 Bug（改为 `stdin` 传入 `sh -s`），二次复测自动连入远程 Linux 主机并实测性能达标（冷启动 `1.84s`、空闲 CPU `0.0%`、应用整体内存 `169.8 MB` 含 WebKit）。
  - 完成生产包浏览器 UI 视觉验收并修复 5 处细节问题。
- [x] **阶段六（打包与交付）**：
  - 提供一键脚本 `scripts/health-check.sh`、`scripts/package-macos.sh`、`scripts/sync-codex-protocol.sh`。
  - 生成可运行 `FeatherCode.app` (`7.1 MB`) 与 `FeatherCode_0.1.0_aarch64.dmg` (`4.3 MB`)。
  - 完成全套中文工程与交付文档：`README.md`、`AGENTS.md`、`docs/ARCHITECTURE.md`、`docs/DECISIONS.md`、`docs/security-audit.md`、`docs/performance-report.md`、`docs/codex-upgrade-guide.md`、`docs/ACCEPTANCE.md`。
- [x] **增量体验与多引擎升级（V2）**：
  - **暖纸/暖炭视觉体系与 Agent 轨道栏**：替换冷灰方框，采用暖米白画布 `#FAF9F5` / 暖炭深色 `#1D1C1A` 与陶土暖橙/石板青双引擎微标、`rounded-2xl` 柔和悬浮输入框、衬线欢迎语、极细 Agent 切换轨道（`⌘1~⌘9`）与浅色/深色真机截图验证。
  - **多 Agent 引擎接入（Codex + AGY ACP）**：基于官方 `agy acp --stdio --disable-telemetry` 接入本机与远程 Linux AGY，与 Codex 进程/会话/缓存彻底按 `envId` 隔离，切换环境不中断后台运行任务；修复远程 Go CLI `agy acp --help` 输出到 `stderr` 的探测问题，实测自动拉取 AGY 历史会话、动态模型与实时额度。
  - **统一可折叠项目树 + 项目下直建会话**：合并侧栏「项目目录」与「会话列表」，支持按项目展开/折叠（`localStorage` 记忆）、同名目录自动区分父路径（如 `linux` / `mac` / `Users`），并在每个项目行右侧直接提供 `+` 一键在对应目录下创建会话。
  - **对话富排版 + iTerm 级真实交互 PTY 终端**：区分 `commentary` 过程解说与 `final_answer` 最终答复，新增 GFM Callout（`> [!NOTE/TIP/IMPORTANT/WARNING/CAUTION]`）、分层标题与文件路径芯片；使用 Rust `portable-pty` + 前端 `@xterm/xterm` & `@xterm/addon-fit` 替换原单行伪终端，支持本机 `$SHELL -l` 与远程 `ssh -tt` 真交互彩色 Shell、多标签页、自适应 Resize 与一键拉起外部 iTerm2 / Terminal.app。

## 已知限制与待续项
1. **账号额度限制**：验收期间远程测试账号返回 `usageLimitExceeded`，未能完成需消耗额度的在线 Codex 模型改文件 E2E 测试（Codex 协议握手与错误事件已实测贯通，协议回放测试覆盖全流程；远程 AGY 环境实测连通可用）。
2. **代码签名与公证**：未配置 Apple Developer 签名证书，DMG/App 为未签名本地构建（首次打开需右键「打开」放行）。

## 关键文件与产物路径
- macOS 应用包：`src-tauri/target/release/bundle/macos/FeatherCode.app`
- macOS DMG 安装包：`src-tauri/target/release/bundle/dmg/FeatherCode_0.1.0_aarch64.dmg`
- 一键健康检查：`scripts/health-check.sh`
- 一键 macOS 打包：`scripts/package-macos.sh`
- Codex 协议同步：`scripts/sync-codex-protocol.sh`
