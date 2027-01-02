# FeatherCode 开发进度跟踪 (PROGRESS.md)

## 当前阶段
**v0.4.5 全线发布（macOS DMG / 本机覆盖安装 / GitHub Release / 官网 / iOS TestFlight build 20）**

## 已完成事项
- [x] **阶段一（调研与技术验证）**：
  - 安装本机 `rust 1.101.0` / `pnpm 12.31.0`，升级 `node 26.15.1`。
  - 探测远程 Linux 环境官方 `codex-cli 0.180.0`（`~/.local/bin/codex`），导出 849 个 TS 协议文件与 335 个 JSON Schema，跑通 SSH stdio 全量只读协议链路。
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
- [x] **v0.2.0 移动伴侣、E2EE 零知识中继与官网上线**：
  - **零知识端到端加密中继 (`relay/cloudflare-worker`)**：基于 Cloudflare Worker + Durable Object (WebSocket Hibernation) 构建纯密文盲转发中继，采用 AES-256-GCM 端到端加密（AAD 绑定房间号，32 字节密钥仅通过二维码 URL `#` Fragment 在 Mac 与手机间本地传递），支持 250ms 事件批合流与离线二维码本地生成（`qrcode`）。
  - **统一移动前端 (`src/mobile/`) 与 Tauri 2 iOS 壳 (`src-tauri-mobile/`)**：一套 React 移动前端同时服务公网扫码 Web/PWA、局域网伴侣与 Tauri 2 iOS 应用，完整复用桌面端 Markdown 渲染、单层思考摘要、工具聚合步骤卡、Diff 审查、文件预览抽屉（支持代码/图片/PDF/Office 与目录逐层浏览）及 E2EE 安全解密下载。
  - **品牌视觉与 GitHub Pages 官网 (`website/`)**：完成原创暖炭羽毛 Logo、全套 macOS `.icns` 图标、脱敏明暗双色截图，以及 `https://hou3301-byte.github.io/FeatherCode/` 自动部署产品官网。
  - **v0.2.0 打包与验证**：全量健康检查通过（零遥测 PASS、TS/ESLint 0 错误、前端 17 测试 + Rust 22 测试 + `src-tauri-mobile` check 全绿），真机启动验证稳定连接 `wss://relay.335210.xyz` 零崩溃，产出 `FeatherCode_0.2.0_aarch64.dmg`（`7.8 MB`）。
- [x] **v0.2.1 划词追问/侧边分支聊天、macOS 后台保活与移动端体验打磨**：
  - **双端划词多条引用与侧边分支聊天**：桌面端对话流、文件预览与 Diff 代码区划选文本自动弹出主题自适应「添加到对话 / 在侧边聊天中提问」胶囊条；移动端提供不遮挡系统选区菜单的底部停靠划词动作条、每条回复底部快捷「引用 / 侧边追问」入口与「侧边追问」底部抽屉，支持连续多条引用、Codex `thread/fork` 继承主对话上下文（伴侣网关新增 `/fork` 接口）、AGY 附带所在轮次问答背景，不污染主会话与左侧历史列表，并可一键转为主会话。
  - **macOS 红叉隐藏保活**：点击左上角红叉隐藏窗口并保持手机伴侣网关与远程引擎在线，点 Dock 图标重新呼出，`⌘Q` 彻底退出并释放全部连接。
  - **双端交互与性能精修**：双端右侧圆点时间线问题快速跳转导航、会话/项目严格按最新提问置顶、侧栏移除项目持久化、空会话/AGY 归档降级、移动端 50x 巨型工具载荷瘦身 + 24 会话 0ms LRU 缓存 + 防横向滚动条。
- [x] **v0.3.0 居中对话流、可折叠执行过程、分支聊天与 AGY 多端并发保护**：
  - **AGY 运行中禁止 `session/load` 误打断**：为 AGY 后端维护空闲历史缓存与运行中实时内存快照（`AcpReplayCollector::snapshot_turn`），当 iOS 伴侣端切入查看正在执行的 AGY 会话或桌面端点击「同步状态」时直接返回实时内存进度，彻底避免发送 `session/load` 导致正在运行的 `session/prompt` 被服务端误取消（`cancelled` / 显示“由用户中断”）。
- [x] **v0.3.3 输入框直接粘贴与拖拽图片（全链路跨环境/双引擎）**：
  - **剪贴板粘贴与原生/网页双通道拖拽**：支持在输入框按 `⌘V` 直接粘贴截图、网页图片与访达复制的图片文件，并接入 Tauri 2 原生 `onDragDropEvent` 与 HTML5 拖放双通道，展示拖拽悬停高亮、缩略图预览与点击大图预览，支持纯图片发送。
  - **Local / SSH 与 Codex / AGY 全打通**：Rust 新增魔数校验的 `read_local_image_attachment` 安全读取命令，统一以官方 `image` Data URL（Codex）与标准 ACP `image` Base64 块（AGY）发送并在消息气泡与历史回放中安全渲染。
- [x] **v0.3.4 运行中追加指令容错与精准排队出队**：
  - **AGY 运行中自动排队**：区分 Codex (`turn/steer`) 与 AGY 引擎，AGY 运行中直接切换为「排队」并在任务完成后自动续发，不再误发 `turn/steer` 报错。
  - **Codex 追加状态同步与防丢消息兜底**：`turn/steer` 失败时自动同步服务端轮次状态（已结束则无缝转 `startTurn`，ID 变更则重试，暂不支持追加则自动入队保留文字与图片），同时绑定原 `envId`/`threadId` 防止切会话出队串发。
- [x] **v0.3.5 双端执行过程与回答展示重构**：
  - **步骤固定在提问下方、过程独立滚动**：新增桌面端与 iOS 端共用的 `TurnExecutionPanel`（`src/features/tools/TurnExecutionPanel.tsx`）与 `buildTurnRenderBlocks`；彻底修复 iOS 端步骤卡曾渲染在用户提问上方的错位，实现「本轮提问 → 顶部固定步骤列表（带细进度条与折叠）→ 下方独立过程滚动视口（自动跟底、不带动步骤列表、边缘自然衔接整页滚动）→ 最终回答」的清晰结构；答复完成后自动柔和收起为单行摘要条且支持原地展开回看。
  - **根除跨轮次步骤残留与移动端流式重影**：`eventReducer` 的 `planByThread` 升级按 `turnId` 严格绑定并在新轮次 `turn/started` 时清理旧轮次状态，`MessageList` 改为 Turn 级语义块严格校验步骤归属；后端 AGY 无活跃轮次时忽略孤立更新不再产生幽灵轮次；移动端 `MobileApp` 直接复用 `reduceAppEvent` 实时归约步骤、思考、工具与回答，消除双份流式重影并补齐移动端用户图片附件与芯片展示。
  - **去框套框与细节质感打磨**：扁平化执行区内部工具时间线（告别多层嵌套边框），补齐 MCP 工具结果展示与命令/输出一键复制，优化每轮错误/中断归属、间距节奏与触控微反馈。
- [x] **v0.3.6 跨项目变更隔离与 AGY 风格文件修改提示框**：
  - **前后端双重项目路径隔离与合并去重**：Rust 后端 `agy_adapter` 与前端 `diffParser`/`fileChangesSummary` 统一校验路径归属（仅保留当前项目 `cwd` 与本会话 `brain/<sessionId>/` 产物，阻断同进程多项目并发串入），自动转为相对路径并合并同文件多次编辑。
  - **AGY 风格变更展示与直跳交互**：精准分离「Agent 本轮修改」「Agent 本会话修改」「工作区原有修改」；单轮回答结尾新增可展开修改文件卡（≤ 5 文件默认展开、点击文件直跳右侧对应 Diff），输入框正上方常驻「本会话已修改文件」停靠提示条，移动端同步升级。
- [x] **v0.3.7 Markdown 图片内联直显与全协议文件链接支持**：
  - **工作区/产物与网络图片直显**：新增 `MarkdownMediaProvider` 与 `MarkdownImage`，双端自动安全读取并内联展示本机/远程工作区、AGY 会话产物图片及 `http/https` 图片（`no-referrer` + 点击灯箱放大），更新双端 CSP 放行网络图片。
  - **全协议文件链接可点与子目录交付包**：放行 `sandbox:/`、`file:/`、`artifact://`、`attachment://`、`vscode://file` 等文件链接协议，桌面外链接入系统默认浏览器打开，Markdown 预览支持基于当前文档目录解析相对图片与链接，后端 `artifacts.rs` 支持 AGY 会话子目录与 `.zip`/`.svg`/`.html` 等交付文件。
- [x] **v0.3.8 取消文件预览目录白名单限制（仅保留凭证安全底线）**：
  - **自由预览本机与远程常规文件**：移除 `workspace/mod.rs` 的目录前缀白名单与工作区外隐藏目录一刀切限制，同时取消 `artifacts.rs` 对 `.gemini` 产物跨项目与后缀拦截，仅保留 `AGENTS.md` 规定的凭证/私钥文件（`~/.codex/auth.json`、`~/.ssh/id_*`、`Cookies.sqlite`、`Library/Keychains/` 等）与命令注入字符底线保护。
  - **路径兼容性增强**：支持 `~/` 自动展开为环境主目录，AGY 文件读取补充 `/mnt/mac/Users/` ↔ `/Users/` 自动回退。
- [x] **v0.3.9 修复流式工具执行滚动回弹与左侧 Agent 选中态边框混淆**：
  - **对话流稳定贴底不回弹（桌面 + iOS）**：对话主滚动区与执行过程视口禁用 `overflow-anchor`，补全 `lastTurnFootprint`（覆盖新增工具、命令、文件改动、状态变化），新增 `ResizeObserver` 贴底保护并修复平滑滚底误关 `autoScroll` 的竞态，`PromptJumpRail` 不再调用可能影响外层的 `scrollIntoView`。
  - **左侧 Agent 轨道栏清晰区分选中与后台运行**：移除后台运行图标的双层外框，当前选中环境采用左侧激活指示条 + 柔和微边框，运行中状态改用右下角呼吸脉冲点。
- [x] **v0.3.10 修复进入会话后首次上滑卡顿与被自动贴底拉回**：
  - **向上滚动第 0ms 无条件释放贴底（桌面 + 过程区 + iOS）**：移除 `handleWheel` 的底部距离门槛与 `handleScroll` 不分方向重新锁底的误判，向上滚动立即取消挂起补帧与 `ResizeObserver` 拉回，仅在明确向下滚回底部（≤ 24px / 移动端 ≤ 32px）且超过 250ms 防抖窗口时才恢复贴底。
- [x] **v0.3.11 额度自动刷新、底部弹性回弹防偏移与 AGY 结束原因透传**：
  - **额度自动刷新**：打开 `UsagePopover` 自动拉取最新额度；增加窗口聚焦/可见性刷新与 `resetsAt` 到期定时器（过期后最多每 60s 重试）；后端 `refresh_rate_limits_unified` 成功后同步更新 `guard.rate_limits` 缓存。
  - **底部回弹与聚焦防偏移（桌面 + iOS）**：`handleScroll` 排除底部弹性越界回弹误关自动贴底（保留向上滚轮/手势第 0ms 立即释放）；补齐桌面 `<main>` 与 `MessageList` 的 `min-h-0` 约束及移动端 `fitViewport` 视口归零。
  - **AGY 结束原因与空回复提示**：解析 `session/prompt` 的 `stopReason`（`max_tokens`、`max_turn_requests`、`refusal`），若 `end_turn` 但未返回正文则记录诊断警告并在轮次底部给出明确提示。
- [x] **v0.3.12 彩色文件图标、代码高亮、多格式富预览与三栏视觉统一**：
  - **全端彩色文件类型图标**：新增零依赖矢量 `FileTypeIcon`，覆盖右侧文件树、模糊搜索、Git 变更、Diff 列表、单轮/会话已修改文件卡片、`fileChange` 行、`@` 文件浮层、Markdown 文件链接及移动端抽屉；左侧项目目录保持无色极简线框文件夹，并保留 AGY（暖橙）与 Codex（石板青）双色品牌图标区分。
  - **语法高亮与行号代码预览**：统一 `codeHighlight.ts` 注册 30+ 常见语言（含 JSON/YAML/TOML/INI/`.env`/Dockerfile/SQL/HTML/CSS 等），新增带独立 `select-none` 行号列与自动换行开关的 `CodePreview`，完善明暗双主题高亮令牌。
  - **多格式本地离线富预览**：新增统一 `RichFilePreview`（按需懒加载分包，零 CDN 依赖），支持图片全屏放大灯箱（滚轮缩放、双击放大、拖拽平移、`Esc` 关闭）、PDF（`pdfjs-dist` 本地 Worker）、Word（`.docx` + 白名单净化）、PPT（`.pptx` 幻灯片还原 + 备注 + 键盘切页）、表格（`.xlsx`/`.csv`/`.tsv` 多 Sheet 与源码切换）及音视频预览；桌面后端对 ≤ 25 MB 的 PDF/Office/音视频返回 `dataBase64`（移动端中继保持轻量）。
  - **独立 Origin HTML 沙箱预览**：注册零端口自定义协议 `fcpreview://`（`HtmlPreviewStore` 最多 16 份、HTML 读取上限放宽至 2 MB），配合独立预览 CSP 与 `sandbox="allow-scripts allow-forms"`（严禁 `allow-same-origin`），支持适应/手机宽度切换、刷新与系统浏览器打开。
  - **三栏设计统一与质感升级**：文件链接芯片升级为中性柔和玻璃芯片（去掉撞色与长下划线），网页外链改用沉静海青石板蓝；全局选中态与强调色回归常规系统蓝（浅色 `#2563eb` / 深色 `#60a5fa`），统一左右搜索框、无衬线文件树字体、对比度及微浮起白卡片选中语言。
- [x] **v0.3.13 多环境任务中心、远程保活、Worktree/ACP/定时任务与文件树定位刷新**：
  - **全局任务中心、额度看板与菜单栏入口**：新增桌面/移动端共用 `Overview`（待处理/执行中/失败/已完成未读分组、跨环境筛选、就地审批与额度窗口倒计时），补齐 macOS 菜单栏托盘入口（`open-task-center`），修复跨环境同审批 ID / 排队消息键冲突；桌面端打开任务中心自动刷新已连接环境额度与线程。
  - **环境手机访问隔离与局域网加密直连**：新增 `desktopOnly`、`lanOnly`、`mutedProjects`、`push` 与工作账号角标；后端 `mobile_filter` / `api_bootstrap` / 事件流统一强制隔离；新增默认关闭的私网 IPv4 加密 WebSocket 监听（`src-tauri/src/companion/lan.rs`，绑定失败同步写入 `last_error`），HTTP 网关仍仅监听 `127.0.0.1`。
  - **SSH 远程任务保活与断线补发**：新增 `src-tauri/src/transport/keepalive.py` 与 `remote.py`，通过 Linux abstract Unix socket 保持远端进程存活并在重连后补发断线期间输出（`tests/ssh_recovery.py` 验证通过）。
  - **Git Worktree 并行开发、通用 ACP v1、多账号 `CODEX_HOME` 与定时任务**：新增 `worktrees.rs`（创建/比较/快进合并/干净校验清理）、`launch.rs`（通用 ACP 单参数校验与独立 `CODEX_HOME`）、`jobs.rs`（默认停用、CAS 防重触发、随环境删除清理）与可选独立 APNs 提供程序链路（`companion/push.rs`、`scripts/apns-provider.mjs`、`TaskPush.swift`、`src-tauri-mobile/src/push.rs`、`usePush.ts`，载荷仅含通用状态与随机查找键）。
  - **文件树自动定位与动态刷新**：抽离 `useWorkspaceTree.ts`，点击回复中的文件链接自动展开父目录、选中高亮并滚至视野，文件变动/聚焦/刷新/8s 周期自动同步已展开目录并安全剪除已删除的展开目录，避免旧请求串环境覆盖。
- [x] **v0.3.14 多 Agent 工作流编排、ChatGPT 网页交接扩展与设置/任务中心重设计**：
  - **多 Agent 串并行工作流与任务中心升级**：任务中心升级为看板/列表/工作流/定时任务四视图，支持跨环境筛选、搜索、任务验收与可编辑工作流模板；支持 `{{输入}}` 与 `{{1}}` 模板插值、同组并行汇总、人工审核、复用会话、项目内 UTF-8 交付文件读取（≤ 2 MiB）、工作账号跨环境隔离与应用重启后自动暂停保护。
  - **ChatGPT 网页交接浏览器扩展（`extensions/chatgpt/` v0.2.0）**：内置独立扩展并随二进制打包，在「设置 → 浏览器扩展」支持为 Chrome / Edge 一键准备扩展文件、定位文件夹并引导打开扩展管理页；专用标签页自动预填空白输入框并在每条已完成回复下方注入「交回 FeatherCode」按钮（点击即直接交回并推进下一步，内置防双击重复提交），同时保留右键选中文字交回至预览编辑器，单次交接使用 `127.0.0.1` 随机临时端口与一次性票据且限时 1 小时、零 Cookie 读取。
  - **分组可搜索设置与稳定性修复**：重设计分组导航可搜索设置弹窗，集中管理本机/远端环境与浏览器扩展；修复多窗口事件同步与移动端断连残留会话刷新问题。
  - **v0.3.14 打包、本地覆盖安装与全链路发布**：完成全量健康检查与隔离 Chromium 联调，产出 `FeatherCode.app`（`15.32 MiB`）与 `FeatherCode_0.3.14_aarch64.dmg`（`9.45 MiB`，SHA-256 `b513df7ec2ac448312f2cf6b67a3a4c030f1a75db2827493bb25dff9f38f0331`），覆盖安装本机 `/Applications/FeatherCode.app`（旧版 `0.3.11` 已备份），并完成 GitHub Release `v0.3.14` 与官网公开下载全链路验收。

- [x] **2027-01-01 桌面对话体验更新（基于 v0.3.14）**
  - 输入框内用一个权限菜单选择请求确认、自动模式或完全访问。保留原有会话配置，完全访问需单独确认。AGY 权限切换失败会阻止本轮提交。
  - 支持展开编辑长消息、输入建议键盘跟随、运行中折叠过程、正文直接引用与侧边追问。提问卡展示选项说明，右侧面板收起时宽窗口提供工具快捷栏。
  - 已构建本地预览应用并验证签名。未覆盖已安装应用、更新 DMG 或发布新版本。下方 v0.3.14 的交付记录指已发布版本。

## 已知限制与待续项
1. **macOS 公证签名**：当前 DMG 为 Apple Silicon 本地构建（未公证），首次打开需按 README 提示右键「打开」或执行 `xattr -cr`。
2. **iOS 后台推送与实时活动真机验证**：需 Apple Developer 签名、APNs Key 与运行独立 `scripts/apns-provider.mjs` 提供程序后在真机完成端到端验收；当前已完成 Rust/Swift/TS 编译与离线逻辑测试。
3. **macOS 打包已完成**：已产出 `FeatherCode.app`（`15.32 MiB`）与 `FeatherCode_0.3.14_aarch64.dmg`（`9.45 MiB`），通过本地 ad-hoc 签名校验（未公证）。

## 关键文件与产物路径
- macOS 应用包：`src-tauri/target/release/bundle/macos/FeatherCode.app`
- macOS DMG 安装包：`src-tauri/target/release/bundle/dmg/FeatherCode_0.4.5_aarch64.dmg`
- ChatGPT 网页交接扩展源码：`extensions/chatgpt/`
- 开源零知识中继：`relay/cloudflare-worker/`
- 统一移动前端与 iOS 壳：`src/mobile/`、`src-tauri-mobile/`、`docs/ios-testflight-guide.md`
- 产品官网源码：`website/index.html`、`.github/workflows/pages.yml`
- 一键健康检查：`scripts/health-check.sh`
- 一键 macOS 打包：`scripts/package-macos.sh`
- Codex 协议同步：`scripts/sync-codex-protocol.sh`

## 2027-01-01 项目看板与工具模型更新（本地预览）

- 回复以图片画廊和可打开的文件卡片展示交付物，支持放大、复制路径及重试。左右侧栏、项目折叠、Agent 选中标记和会话区域均加入过渡。
- 重做任务中心。看板支持新建项目看板、快速加卡、拖动执行、退回修改、手动验收和确认后顺序执行。任务页集中处理正在运行、需回答、异常和未读会话。
- 原工作流入口改为小队。支持接力、并行、逐步确认与网页协作。保留旧模板、自定义步骤和历史，修复默认选入其他环境、默认并行引用同组结果以及删除成员留下无效索引的问题。
- 实测 Codex 模型列表提供 GPT-5.6-Luna，AGY 提供 Gemini Helium (Low)。新对话按环境生成本地标题，设置中可分别关闭。详见 ADR-011。

## 2027-01-01 图片灯箱切图、即时悬停提示与右侧双栏工具（本地预览）

- **对话多图灯箱切换**：新增 `ReplyImageScope` 与 `PreviewImageGallery`，按当前会话回复顺序解析跨轮次图片（跳过用户输入、过程解说、行内代码与未许可外链，并去重）；放大查看支持左右箭头与 `←`/`→` 切换并自动重置缩放，从右侧文件预览放大本会话产物图也可无缝切换。
- **即时悬停说明（`InstantHints`）**：全局捕获 `[title]` 控件，鼠标移入或键盘聚焦立即展示自定义提示框并临时抑制系统原生延迟气泡，移出或移除节点后恢复原 `title`；支持 `title` 动态变化更新与窄窗口防换行。
- **双栏右侧工具栏与全窗口模式**：新增可拖拽调宽、可折叠且不重建预览区的 `InspectorSplit`，将「文件」与「变更」升级为左右分栏结构；顶部重构为图标标签栏并新增固定当前工具（防止收到变更自动切走）、铺满窗口（`⌥⌘F` / `Esc` 还原，自动避让 macOS 红绿灯）以及文件树搜索/一键折叠/隐藏点文件控制。
- **标题总结时机核对**：确认维持桌面新对话首条文字消息被引擎接受后立即后台总结（取前 1200 字符，不等首轮回复结束；纯图片首发、既有会话与手动命名跳过）。
- **消息具体时间分级展示与回复链接修复**：
  - 在桌面主对话、侧边追问与移动端对话流的每条提问和回答下方展示具体时间：当天显示 `HH:mm`，同年跨日显示 `MM-DD HH:mm`，跨年显示 `YYYY-MM-DD HH:mm`，悬停即刻显示精确到秒的完整日期时间 `YYYY-MM-DD HH:mm:ss`；补齐实时事件、AGY 轮次快照及 Codex UUIDv7 历史回退时间戳。
  - 修复 Tauri 能力配置 `src-tauri/capabilities/default.json` 中 `opener:allow-open-url` 仅放行 `https://chatgpt.com/` 导致回复内网页/邮件链接无法点击打开的问题，扩展为仅放行安全协议 `https://*`、`http://*`、`mailto:*`，并补齐回复内 `~/` 路径链接解析。
- **文件树与变更列表右键菜单**：新增 `FileContextMenu` 与 Rust `reveal_in_finder` 命令（`open -R` 参数数组调用，严格校验路径），在右侧文件树（目录/文件/搜索结果）、变更列表与 Git 变更文件行右键支持「复制路径」「复制相对路径」「在访达中打开」（远程不可定位路径自动禁用提示）。
- **iOS / 移动端全量功能对齐**：
  - 伴侣网关补齐 `customLabel` 标题同步、三档权限参数（`approvalPolicy` / `sandboxMode`）、图片附件上传、新会话后台自动触发工具模型标题总结，以及受环境隔离保护的 `/api/workflows` 看板与小队同步接口。
  - 移动端全面对齐：输入框集成三档 `PermissionPicker`、图片选图/粘贴上传与长文展开编辑；主对话与侧边追问补齐 `ReplyImageScope` 跨轮多图灯箱切换、文件预览画廊切换、流式回复自动折叠过程、提问/回答具体时间与外部链接原生打开；侧栏改用 `ProjectFold` 临界阻尼弹簧折叠与平滑滑入动效，所有底部抽屉升级顶把手与弹性弹起动画；顶栏新增项目文件浏览入口，文件/变更抽屉补齐复制路径与目录搜索/隐藏点文件；任务中心新增与桌面实时共享的「看板（`MobileBoardView`）」与「小队（`MobileSquadView`）」标签页。
- **排版、AGY 历史时间与 iOS 375px 精细视觉打磨**：
  - 修复 Markdown 正文行内 `.md` / 文档链接被渲染成大块卡片破坏排版的问题：行内链接保持与源码链接一致的紧凑图标样式，仅独立成段的附件行渲染为画廊卡片。
  - 新增本地 SQLite `turn_timestamps` 持久化，并为 AGY 历史会话从 `transcript_full.jsonl` 自动回填每轮精确起止时间，确保桌面端与移动端在历史和实时会话中都能稳定显示提问与回答具体时间。
  - 针对 iPhone `375×812` 实测重设计移动端顶栏（对称 2 左 / 居中标题 / 2 右 + 工作区工具弹出菜单）、单行防折行输入底栏（权限与模型胶囊统一高度且永不换行）与两列整齐环境切换网格。
- **AGY 原生执行中实时追加（Steering）与 Mac/iOS 单一权威队列双向同步**：
  - 接入官方 `agy acp` 原生运行中 `session/prompt` 实时追加机制（`steer_turn_unified` + `agy_prompt_gen` 代际防误结机制 + `AcpReplayCollector::push_steered_user_message`），桌面端与 iOS 端在 AGY 执行中均可直接点击「追加」实时改变执行方向（同时保留「排队」入口）；追加瞬间向双端广播 `item/completed`（`userMessage`）并按代际切分后续思考/回答 `itemId`，实现 Mac 与 iOS 实时可见且时序严格准确。
  - 将待发送队列统一收口至 Rust `EnvironmentManager` 单一权威队列（`spawn_queue_dispatcher` + 桌面 Tauri 命令与伴侣网关共用），通过 `feathercode/threadQueueChanged` 实现 Mac 与 iOS 排队列表、移除与打断插队 100% 实时双向同步，且手机锁屏或桌面隐藏窗口后依然可靠自动续发。
  - 伴侣网关与移动端全面补齐 Mac 级控制：允许无 `turnId` 直接中断运行中任务、支持会话重命名 / 归档 / Codex 上下文压缩（`/compact`）、环境断开连接、输入框 `@` 模糊搜索引用工作区文件与 `/` 快捷命令，侧边追问同步支持运行中实时追加/排队与中断。
- **清理旧第三方/参考描述与 iOS 锁屏任务卡（Live Activity + 灵动岛）全面重构**：
  - 彻底清理官网、README、工程文档、注释与测试中的旧参考说明与历史声明文件，统一使用根目录独立 `LICENSE`（MIT License）。
  - 重构 iOS 锁屏实时活动与灵动岛四态（`useLiveActivity.ts` → `live_activity.rs` UTF-8 JSON 桥接 → `TaskAttributes.swift` / `TaskActivity.swift` / `TaskWidget.swift`）：锁屏卡片升级暖炭品牌底色 + 双引擎徽章（AGY 暖橙 / Codex 石板青）、项目/环境标签、任务标题、当前工具/步骤/审批详情行、分段步骤进度条（≤ 8 步分段胶囊 / > 8 步平滑条）、修改文件数、并发任务数、定格终态耗时（留存 3 分钟）与 `feathercode://task` 点击直达；默认配合 iOS `.privacySensitive()`（Face ID 解锁可见）并在移动端任务中心提供「锁屏详情」一键隐私开关，且完全向后兼容 `scripts/apns-provider.mjs` 最小字段远程推送。
- **后台任务实时监控、脚本实时输出与正文可预览文件质感升级**：
  - 后端（`agy_adapter.rs` / `codex/mod.rs` / `commands/mod.rs` / `companion/mod.rs`）保留 AGY 真实命令行与 `toolSummary`，解析后台任务 `taskId`/`logPath`/`running` 元数据，新增本机 Seek 与 SSH 参数数组安全日志 `tail_task_log`（桌面命令 + 伴侣网关 `/api/envs/{env_id}/task-log`）。
  - 前端（`eventReducer.ts` / `ToolActivityBlock.tsx`）增量合并工具更新不丢失原命令与后台任务状态；运行中命令自动展开流式输出视口并自动跟底（上滑释放 + 回底胶囊）；后台任务展示「后台运行中」呼吸徽章、1.5s Live Tail 实时日志轮询、暂停/继续跟踪、手动刷新与一键打开完整日志。
  - 重设计正文可预览文件链接（`.fc-source-link`）：去掉生硬黑下划线，采用明暗双主题沉静海青蓝文字 + 极薄海青微雾底 + 1px 柔和内微边 + 自然折行微胶囊，与行内代码及外链形成清晰优雅的视觉层次。
- **Codex & AGY 双引擎子 Agent 实时进度监控 + 相对路径/短文件名智能定位根治**：
  - 子 Agent 实时可见：AGY `invoke_subagent` 映射为 `collabAgentToolCall` 并支持从父会话 `transcript.jsonl` 反查角色/指令/`conversationId`/`logPath`，实时解析子 Agent `transcript.jsonl` 步骤、工具调用、思考与最新汇报；Codex 子代理直接通过官方 `thread/read` 解析实时进展；前端新增 `SubagentMonitorCard`（1.8s 自动跟踪、角色与步数徽章、实时活动时间线、最新汇报与一键查看完整日志，桌面与移动端双端同步）。
  - 根治点击相对路径/短文件名报错（`No such file or directory`）：前端优先匹配本会话已修改/读取路径（`pathMatch.ts`）并透传 `sessionId`；后端在精确路径不存在时自动触发三级安全回退（Codex `fuzzyFileSearch`、本机有限深度递归、SSH 参数数组 `find` 兼容 `/Users/` ↔ `/mnt/mac/Users/` 映射、以及 AGY 会话 `brain/` 目录回退），双引擎与本机/SSH 全场景打通。
