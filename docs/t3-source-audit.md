# T3 Code 源码审计与复用清单

## 0. 审计基线元数据

- **Git URL**：`https://github.com/pingdotgg/t3code`
- **Release Tag**：`v0.1.18`
- **Git Commit**：`54edf6af83e72fefa86c2977afdd762b9075101c`
- **License**：MIT License (`Copyright (c) 2026 T3 Tools Inc.`)
- **获取与审计日期**：`2026-12-29`
- **审计方式**：纯静态只读分析，未执行上游仓库中任何安装、构建、postinstall 或生命周期脚本；参考仓库位于独立临时目录，绝不成为 FeatherCode 的运行时依赖。

---

# T3 Code (`v0.1.18`) 静态只读源码审计报告

- **审计目标**：本地独立只读临时目录中的上游源码快照（未进入最终应用依赖树）
- **版本基线**：Tag `v0.1.18`（各子包 `package.json` 版本号标为 `0.1.17`），Commit `54edf6af83e72fefa86c2977afdd762b9075101c`，License `MIT`
- **审计方式**：100% 静态只读文件检查，未执行任何安装、构建或脚本命令。

---

## 1. 前端项目结构

### 1.1 Monorepo 布局（`pnpm-workspace.yaml`、`package.json`）
包管理器：`pnpm@12.26.0`，Node 要求 `26.15.1`（`apps/server` 兼容 `^22.16 || ^23.11 || >=24.10`），构建工具链为 **Vite+**（`vite-plus@1.9.0` / `@voidzero-dev/vite-plus-core@8.4.0` + Rolldown + Oxc），类型检查使用 `@effect/tsgo@0.76.2`。

- **`apps/`（7 个应用）**：
  - `apps/web` (`@t3tools/web`)：React 19.3 Web / Desktop 渲染层主应用
  - `apps/desktop` (`@t3tools/desktop`)：Electron 44.13.3 桌面宿主（主进程、preload、原生桥、本地 server 管理、自动更新）
  - `apps/server` (`t3`)：Node 后端与 CLI（HTTP/WS 服务、Orchestration V2、SQLite、多 Provider 适配、语音、浏览器预览、T3 Connect 云中继客户端）
  - `apps/mobile` & `apps/mobile-nitro`：React Native / Expo 移动端与 Nitro 原生模块
  - `apps/docs` & `apps/marketing`：文档与官网
- **`packages/`（36 个共享包）**：
  - 核心基础设施：`contracts`（Effect Schema 契约）、`shared`（通用工具）、`client-runtime`（Web/Mobile 共享的客户端状态、RPC、work-log 聚合、composer 富文本逻辑）、`terminal-ghostty`（基于 libghostty-vt WASM 的终端渲染）
  - 协议与 Provider：`effect-codex-app-server`、`effect-acp`、`provider-core`、`provider-acp`、`provider-acp-registry`、`provider-copilot`、`provider-cursor`、`provider-fx`、`provider-kiro`、`provider-muse`、`provider-opencode`、`provider-pi`、`provider-testing`
  - 连接与密钥：`ssh`、`tailscale`、`secret-provider-core`、`secret-provider-definitions`、`secret-provider-onepassword`、`audio-cpp`
  - 源码托管与工单：`source-control-*`（GitHub/GitLab/Bitbucket/Azure DevOps/Forgejo/GitCafe/Cursor Origin/TanStack Source）、`issue-tracker-linear`、`issue-tracker-jira`
- **`native/`（6 个原生子工程）**：`apple-speech`（Swift）、`browser-secret`（C）、`hyprland-snap-shot` / `kde-snap-shot` / `resource-monitor`（Rust）、`libghostty-vt`
- **`infra/`（3 个云端基础设施工程）**：`infra/relay`（Cloudflare Workers + Postgres/Hyperdrive + Durable Objects 的 T3 Connect 云中继服务）、`infra/state-key`、`infra/task-cache`

### 1.2 前端入口、路由、UI 库与构建配置（`apps/web`）
- **入口**：
  - `apps/web/src/main.tsx`：初始化 i18n（`gt-react`）、字体（`@fontsource-variable/inter`）、全局 CSS（`./index.css`）、键盘布局追踪，调用 `startAppServices()` 创建路由；若存在 `hasCloudPublicConfig()`，按 `isElectron` 动态加载 `ElectronManagedAuthShell` 或 `BrowserManagedAuthShell`（Clerk Auth Shell），包裹 `<AppRoot />`。
  - `apps/web/src/AppRoot.tsx`：挂载 `<I18nProvider>` -> `<AppAtomRegistryProvider>` -> `<AppNotifications>` + `<RouterProvider>` + `<ElectronBrowserHost>` + `<QuitHoldOverlay>`。
  - 另有第二 HTML 入口 `apps/web/epub-preview.html`（`apps/web/src/epubPreviewMain.tsx`）。
- **路由**：`@tanstack/react-router@^1.160.2` + `@tanstack/router-plugin` 自动代码分割（`apps/web/src/router.ts`、`apps/web/src/routeTree.gen.ts`、`apps/web/src/routes/*.tsx`）。
  - 关键路由：`__root.tsx`、`_chat.index.tsx`、`_chat.new.tsx`、`_chat.$environmentId.$threadId.tsx`、`_chat.draft.$draftId.tsx`、`_chat.linked.$viaEnvironmentId.$linkedEnvironmentId.$linkedThreadId.tsx`、`_chat.issues.tsx`、`_chat.pull-requests.tsx`、以及 25+ 个 `_chat.settings.*.tsx` 设置页。
- **UI 组件库与样式**：
  - 无头组件库：`@base-ui/react@^1.9.0`（封装于 `apps/web/src/components/ui/*.tsx`）
  - 样式：`tailwindcss@4.3.3`（`@tailwindcss/vite` + `lightningcss`）、`class-variance-authority`、`tailwind-merge`
  - 图标：`lucide-react@^0.564.0` + `@pierre/icons`
  - 国际化：`gt-react@12.0.0` + `@generaltranslation/compiler@12.0.0`（深度侵入几乎所有 React 组件的文本渲染）
  - 虚拟列表：`@legendapp/list@3.9.0`（带自定义 patch `patches/@legendapp__list@3.9.0.patch`）
  - 拖拽：`@dnd-kit/core`、`@dnd-kit/sortable`、`@dnd-kit/modifiers`
- **构建配置（`apps/web/vite.config.ts`）**：
  - 使用 Vite+ / Rolldown，开启 React Compiler（`react({ compiler: true })`）。
  - 编译期 `define` 注入了 `VITE_T3CODE_RELAY_URL`、`VITE_CLERK_PUBLISHABLE_KEY`、`VITE_CLERK_JWT_TEMPLATE`、`VITE_CLERK_CLI_OAUTH_CLIENT_ID`、`VITE_RELAY_OTLP_TRACES_URL/DATASET/TOKEN`、`VITE_HOSTED_APP_URL`、`T3CODE_DESKTOP_UPDATE_REPOSITORY` 等变量。
  - 自定义构建插件：`desktopFrontendPlugin`、`chunkCycleGuardPlugin`、`dropUnreferencedAssetsPlugin`、`wholeCjkFontsOnlyPlugin`、`thirdPartyLicensesPlugin`。

---

## 2. React 组件依赖关系

所有核心业务组件普遍耦合以下 4 类横向依赖：
1. **`gt-react`（GeneralTranslation i18n）**：`<T>`, `useGT()`, `useMessages()`, `msg` 遍布全部业务组件。
2. **`@effect/atom-react` + `effect/reactivity/Atom`**：用于订阅远端环境/线程/设置/额度状态，并通过 `useAtomCommand` 派发 RPC 命令。
3. **`@t3tools/contracts/*` & `@t3tools/client-runtime/*` & `@t3tools/shared/*`**：强绑定 T3 多环境（`environmentId` / `ScopedThreadRef`）和 Orchestration V2 契约。
4. **`apps/web/src/components/ui/*`**：基于 `@base-ui/react` 封装的原子组件。

按核心领域拆解：

| 领域 | 核心组件路径 | 关键三方 / 内部依赖 |
| :--- | :--- | :--- |
| **聊天消息时间线** | `apps/web/src/components/chat/MessagesTimeline.tsx`、`TimelineAssistantRows.tsx`、`TimelineUserMessageRow.tsx`、`TimelineMinimap.tsx`、`TimelineV2EventRow.tsx` | `@legendapp/list/react`（虚拟滚动与底部锚定）、`ChatMarkdown`、`WorkLog`、`TimelinePendingApprovalRow`、`@t3tools/client-runtime/work-log/*`、`@t3tools/client-runtime/state/threads`、`readAloudController` |
| **Markdown 渲染** | `apps/web/src/components/ChatMarkdown.tsx`、`apps/web/src/markdown/wordsHast.ts`、`apps/web/src/components/chat/MarkdownCodeBlock.tsx`、`MarkdownMermaidCodeBlock.tsx`、`MarkdownTable.tsx`、`MarkdownFileLink.tsx` | **核心引擎并非 `react-markdown`**，而是本地私有打包的 **`@pierre/words`**（`apps/web/deps/pierre-words-0.2.2-t3.9-95a24f16.tgz`，含 WASM 解析器 `wordsWasm`）生成 HTML/HAST + `hast-util-to-jsx-runtime` + `katex` + `dompurify` + `@t3tools/shared/markdownHast`（服务端搜索计数仍使用 `unified`/`remark-*`/`micromark` 管线，带 6 个自定义 patch） |
| **富文本输入框 (Composer)** | `apps/web/src/components/chat/ChatComposer.tsx`（5659 行巨型组件）、`ComposerControlsBar.tsx`、`ComposerCommandMenu.tsx`、`ComposerAttachmentStrip.tsx`、`ComposerCodeBlockNodeView.tsx` | `@tiptap/core` / `@tiptap/react` / `@tiptap/pm` / `@tiptap/starter-kit`（ProseMirror 富文本编辑）、`@t3tools/client-runtime/composer-editor/*`（15 个编辑器扩展）、`composerDraftStore.ts`（Zustand）、`promptStashStore.ts`、`VoiceInputSetup`、`detectPastedSecrets` |
| **工具执行与聚合** | `apps/web/src/components/chat/WorkLog.tsx`、`TimelineWorkEntryRow.tsx`、`TimelineWorkGroupRows.tsx`、`V2ItemInspector.tsx`、`ShellCommandBlock.tsx`、`CommandOutputPanel.tsx`、`FileReadResult.tsx`、`FileToolResult.tsx`、`FileSearchResults.tsx` | `@t3tools/client-runtime/work-log/*`（`threadFeed.ts`、`runFolds.ts`、`presentation.ts`、`toolPresentation.ts`、`commandLabel.ts`、`embeddedScripts.ts`）、`unbash`（Shell 命令 AST 解析，见 `client-runtime`）、`useTurnItemDetail`（按需拉取被省略的大体积工具输出）、`TimelinePendingApprovalRow` |
| **任务计划 (Plan)** | `apps/web/src/components/chat/ProposedPlanCard.tsx`、`ThreadDetailsTasks.tsx` | `ChatMarkdown`、`@t3tools/shared/proposedPlanText`、`apps/web/src/proposedPlan.ts`、`projectEnvironment.writeFile`（保存计划为工作区文件） |
| **Diff 审查** | `apps/web/src/components/diffs/StyledDiffCodeView.tsx`、`AnnotatableCodeView.tsx`、`DiffCommentAnnotation.tsx`、`DiffFileTree.tsx`、`useReviewFilePatches.ts`、`apps/web/src/components/DiffWorkerPoolProvider.tsx` | **`@pierre/diffs`**（`1.7.0-beta.4`，带大量自定义 patch）、`@pierre/trees`（文件树）、`diff`、`diffPanelStore.ts`（Zustand）、Web Worker 高亮池 |
| **模型 / 额度选择** | `apps/web/src/components/chat/ProviderModelPicker.tsx`、`ModelPickerContent.tsx`、`ComposerModelEffort.tsx`、`TraitsPicker.tsx`、`ComposerUsageLimits.tsx`、`apps/web/src/components/usage/UsageLimits.tsx`、`UsagePage.tsx` | `@base-ui/react` Popover、`@t3tools/contracts/providerUsageLimits`、`@t3tools/client-runtime/model-*`、`@t3tools/client-runtime/state/usage`、`RedactedSensitiveText`、`ChatGptSharingControl` |
| **侧栏布局** | `apps/web/src/components/Sidebar.tsx`（4513 行）、`apps/web/src/components/sidebar/SidebarThreadRow.tsx`、`SidebarThreadGroup.tsx`、`SidebarProjectFolderHeader.tsx`、`SidebarUpdateCapsule.tsx`、`apps/web/src/components/ui/sidebar.tsx` | `@dnd-kit/*`（项目/线程拖拽分组）、`@t3tools/client-runtime/state/thread-list` / `thread-groups` / `thread-inbox`、`uiStateStore.ts`（Zustand）、`window.desktopBridge`（更新胶囊与环境切换） |

---

## 3. Electron 专属依赖（`apps/desktop`）

### 3.1 Electron 版本与架构
- **运行时**：`electron@44.13.3`，打包器 `electron-builder@26.16.1`（带 `patches/app-builder-lib@26.16.1.patch`），入口 `apps/desktop/src/boot.ts` -> `apps/desktop/src/main.ts` -> `apps/desktop/src/app/DesktopApp.ts`。
- **前后端耦合**：Electron 主进程通过 `apps/desktop/src/backend/DesktopBackendManager.ts` / `DesktopBackendPool.ts` 启动并托管本地 Node `t3` 后端进程（或 WSL 后端 `apps/desktop/src/wsl/DesktopWslBackend.ts`），并通过 `FrontendServer.ts` / 自定义协议 `t3code://`（`ElectronProtocol.ts`）加载 `apps/web` 构建产物。

### 3.2 Preload 与 IPC 通道
- **Preload 脚本（4 个）**：
  - `apps/desktop/src/preload.ts`（627 行）：通过 `contextBridge.exposeInMainWorld("desktopBridge", ...)` 暴露完整桌面桥，并调用 `@clerk/electron/preload` 的 `exposeClerkBridge({ passkeys: true })`。使用 `webUtils.getPathForFile`、`webFrame.getZoomFactor()`（macOS 交通灯避让 inset）、`ipcRenderer.sendSync` 迁移旧 localStorage。
  - `apps/desktop/src/preview-pick-preload.ts` / `apps/desktop/src/preview/PickPreload.ts`：内嵌浏览器 `<webview>` 元素拾取与标注。
  - `apps/desktop/src/preview-pip-preload.ts`：画中画预览窗口。
  - `apps/desktop/src/mac-permission-preload.ts`：macOS 权限引导窗。
- **IPC 通道（`apps/desktop/src/ipc/channels.ts`、`DesktopIpcHandlers.ts`、`apps/desktop/src/ipc/methods/*.ts`）**：
  - 共定义 **140+ 个 `desktop:*` 通道**，涵盖：
    - 文件/系统对话框与剪贴板：`pick-folder`, `pick-project-favicon`, `pick-theme-files`, `read-media`, `write-clipboard-png`, `copy-file`, `start-file-drag`, `context-menu`, `open-external`
    - 窗口与生命周期：`reveal-window`, `allow-thread-popout`, `reveal-thread-popout`, `window-fullscreen-state`, `sync-html-fullscreen`, `quit-shortcut`, `system-resume`, `trackpad-scroll-begin/end`, `set-notification-badge`
    - 本地/SSH/WSL 环境托管：`get-local-environment-bootstraps`, `get-local-environment-bearer-token`, `ensure-ssh-environment`, `ssh-password-prompt`, `get-wsl-state`, `set-tailscale-serve-enabled`, `set-server-exposure-mode`
    - 自动更新：`update-state`, `update-check`, `update-download`, `update-install`, `update-set-channel`
    - 截图工具 SnapShot：`setup-snap-shot`, `list-pending-snap-shots`, `request-snap-shot-permissions`
    - 内嵌浏览器预览（BrowserHost & CDP Relay & Cookie 导入）：30+ 个 `desktop:preview-*` 和 `desktop:port-forward-*` 通道
    - 语音与杂项：`apple-speech-available/prepare/transcribe`, `cli-command-install`, `get-relay-telemetry-enabled`

### 3.3 原生模块与系统 FFI 依赖
- **`apps/desktop/package.json`**：
  - `@napi-rs/keyring`（系统密钥链）、`electron-store`、`ElectronSafeStorage.ts`（`safeStorage`）
  - `ffi-rs@1.3.7` & `koffi@3.3.6`（直接调用 OS 动态库 FFI，如 Windows 前景窗口/系统接口、macOS 审计令牌 `MacProcessAuditToken.ts`）
  - `dbus-next@0.10.2`（Linux D-Bus：托盘 `LinuxTrayHost.ts`、暗色主题 `LinuxColorScheme.ts`、省电模式 `DesktopLowPowerMode.ts`、GNOME/Portal/Niri 截图）
  - `@crowecawcaw/xa11y@0.15.4`（Windows 无障碍焦点探测 `WindowsForegroundFocusWorker.ts`）
  - `electron-webauthn` + `@electron-webauthn/macos`（依赖 `objc-js`）+ `@clerk/electron-passkeys`（桌面端 Passkey / WebAuthn）
  - `playwright-core@1.64.1`（预览与浏览器自动化）、`react-grab`
- **`native/` 配套原生二进制**：`apple-speech`（Swift 语音识别）、`browser-secret`（C，读取 Linux 浏览器 Cookie 密钥）、`hyprland-snap-shot` / `kde-snap-shot`（Rust 截图器）、`resource-monitor`（Rust 进程资源监控）。
- **Web 层对 Electron 的耦合点**：`apps/web/src/env.ts`（`isElectron` 检测 `window.desktopBridge`）、`apps/web/src/browser/ElectronBrowserHost.tsx`、`apps/web/src/components/clerk/ElectronManagedAuthShell.tsx`、`apps/web/src/connection/useDesktopLocalBootstraps.ts` 等均依赖 `window.desktopBridge`。

---

## 4. 客户端状态管理

T3 Code 前端采用 **双引擎分层状态管理架构**（并未使用 TanStack React Query）：

1. **服务端同步状态 / 多环境领域状态：`Effect Atom`（`@effect/atom-react@4.2.0` + `effect/reactivity/Atom` + `effect/reactivity/AtomRegistry`）**
   - 全局注册表：`apps/web/src/rpc/atomRegistry.ts`（`appAtomRegistry = AtomRegistry.make()`）。
   - 核心领域状态位于 `packages/client-runtime/src/state/`（70+ 文件）和 `apps/web/src/state/`（30+ 文件）：
     - `orchestration.ts` / `orchestrationV2Projection.ts` / `threadStream.ts` / `threadHistoryMerge.ts`：通过 WebSocket RPC 订阅服务端 Orchestration V2 实时事件流，增量归约到本地线程/Run/TurnItem 投影。
     - `entities.ts`, `projects.ts`, `threads.ts`, `session.ts`, `models.ts`, `usage.ts`, `git.ts`, `vcs.ts`, `review.ts`, `pullRequests.ts`, `issues.ts`, `terminal.ts`, `sharedSettings.ts`, `relayDiscovery.ts`。
     - 查询与命令封装：`apps/web/src/state/queries.ts`、`use-atom-query-runner.ts`、`use-atom-command.ts`、`packages/client-runtime/src/state/revisionedQuery.ts`、`queryPersistence.ts`。
2. **本地纯 UI / 瞬时交互状态：`Zustand`（`zustand@^5.0.11`）+ `@tanstack/react-pacer`（防抖持久化）**
   - `apps/web/src/uiStateStore.ts`（侧栏折叠、项目排序、最近访问时间戳，防抖写入 `localStorage` key `t3code:ui-state:v1`）
   - `apps/web/src/composerDraftStore.ts`（未发送草稿、附件、模型选择草稿）
   - `apps/web/src/diffPanelStore.ts`、`rightPanelStore.ts`、`terminalUiStateStore.ts`、`commandPaletteStore.ts`、`promptStashStore.ts`、`threadSelectionStore.ts`、`threadPopoutStore.ts`、`browserSurfaceStore.ts`、`browserHistoryStore.ts`、`apps/web/src/components/chat/canvasStore.ts`、`threadFindStore.ts` 等共 25+ 个小型 Zustand store。

---

## 5. Codex Provider 实现

### 5.1 启动与连接方式（仅支持本地子进程 `stdio`）
- **核心启动路径**：
  - `apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts` 中的 `openCodexAppServerClient`（L2427-2515）
  - `apps/server/src/provider/codexLaunchArgs.ts`（`codexAppServerArgs`）
  - `apps/server/src/provider/CodexProvider.ts`（状态探测、账号/模型/额度/skills 快照）
  - `apps/server/src/provider/Drivers/CodexDriver.ts` & `CodexHomeLayout.ts`（支持 `CODEX_HOME` 与影子主目录 `materializeCodexShadowHome`）
- **启动命令**：通过 `effect/process/ChildProcessSpawner` 启动本地子进程：
  ```
  <codex binaryPath> app-server -c thread_unload_delay_secs=0 [...launchArgs]
  ```
  （当使用 `--strict-config` 且版本 `< 0.154.0` 或未知时省略 `-c thread_unload_delay_secs=0`）。
- **子进程生命周期管理**：通过 `@t3tools/shared/AgentScope` 追踪进程组（Windows 下配合 Job Object + `WindowsProcessEnvironment` 读取子 shell 的 `CODEX_THREAD_ID`），Scope 关闭时先结束 app-server 再清理孤儿进程。
- **通信协议**：调用 `CodexClient.layerChildProcess(handle, clientOptions)`（`packages/effect-codex-app-server/src/client.ts`），将子进程 `stdout`/`stdin` 包装为 `effect/Stdio`（`packages/effect-codex-app-server/src/_internal/stdio.ts`），运行 **JSON-RPC over newline-delimited JSON (JSONL)**，单条消息上限 `128 MiB`，同时后台收集最近 `8192` 字符的 `stderr` 摘要用于报错。

### 5.2 stdio / WebSocket / SSH 支持情况（关键结论）
- **`stdio`**：✅ **唯一原生支持的 `codex app-server` 传输方式**。`packages/effect-codex-app-server` 没有任何 WebSocket 或 TCP/Socket 传输实现，仅接受 `Stdio.Stdio`（生产用 `makeChildStdio`，测试用 `makeInMemoryStdio`）。
- **`ws`（直连远程 Codex App Server WebSocket）**：❌ **不支持**。T3 Code 中的 WebSocket（`apps/server/src/ws.ts`）是前端与 `t3` Server 之间的自有 RPC 通道，而非直接对接 `codex app-server`。
- **`ssh`**：⚠️ **非直连远程 `codex app-server`，而是“远端部署完整 `t3` Server + SSH 端口转发”模式**。
  - 参见 `packages/ssh/src/tunnel.ts`、`apps/desktop/src/ssh/DesktopSshEnvironment.ts`：桌面端通过 SSH 登录远端主机 -> 自动下载/解压或启动远端的 `t3` 后端服务（默认远端端口 `3773`）-> 建立本地 SSH 端口转发隧道 -> 前端通过本地隧道的 HTTP/WS 连接远端 `t3` Server -> 再由远端 `t3` Server 在远端本机以 `stdio` 子进程方式启动 `codex app-server`。

---

## 6. Codex App Server 协议映射

### 6.1 协议包结构（`packages/effect-codex-app-server`）
- **仅依赖 `effect`**（零 T3 业务耦合！见 `packages/effect-codex-app-server/package.json`）。
- 自动生成的强类型协议定义（上游 ref `687a119f0fcaace47e1f1abcc77cec6c813fd6da`）：
  - `src/_generated/schema.gen.ts`：完整 Codex App Server V2 Effect Schema
  - `src/_generated/meta.gen.ts`：声明了 4 类消息映射表：
    - `CLIENT_REQUEST_METHODS`（110+ 方法：如 `initialize`、`thread/start`、`thread/resume`、`thread/fork`、`thread/revert`、`thread/read`、`thread/compact/start`、`turn/start`、`turn/steer`、`turn/interrupt`、`model/list`、`skills/list`、`account/read`、`account/rateLimits/read`、`account/login/start`、`config/read`、`configRequirements/read`、`mcpServerStatus/list`、`command/exec` 等）
    - `CLIENT_NOTIFICATION_METHODS`（`initialized`）
    - `SERVER_REQUEST_METHODS`（10 个服务端回调请求：`item/commandExecution/requestApproval`、`item/fileChange/requestApproval`、`item/permissions/requestApproval`、`item/tool/requestUserInput`、`mcpServer/elicitation/request`、`item/tool/call`、`account/chatgptAuthTokens/refresh`、`attestation/generate`、`applyPatchApproval`、`execCommandApproval`）
    - `SERVER_NOTIFICATION_METHODS`（80+ 服务端推送通知）
  - `src/client.ts`：对 `turn/start` 额外补丁扩展了 `collaborationMode`、`additionalContext`、`cyberAccessProgram` 字段（`V2TurnStartParams`）；对 Schema 校验失败的通知采取去重警告并丢弃策略，避免 Codex 版本漂移导致崩溃。
  - `src/protocol.ts`：JSON-RPC 双向帧编解码、pending request map、`FiberMap` 并发处理入站 server request、最多容忍 `100` 行非 JSON 杂散行（`MAX_CONSECUTIVE_STRAY_LINES`）、进程异常退出时宽限 `250ms` 抓取 exitCode + stderr。
  - `src/replay.ts`：支持录制/回放协议 JSONL 事务用于确定性测试。

### 6.2 事件归约与映射（`apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts`，11863 行）
`CodexAdapter` 将 Codex 通知与回调请求归约为统一平台事件与 `OrchestrationV2TurnItem`：
- **流式增量（含 `ProviderTextDeltaCoalescer.ts` 节流合并）**：
  - `item/agentMessage/delta` -> `assistant_message` 文本增量
  - `item/commandExecution/outputDelta` -> `command_execution` 实时输出流（经 `CommandOutputHub.ts` 推送）
  - `item/reasoning/summaryTextDelta` & `item/reasoning/textDelta` -> `reasoning` 推理内容增量
  - `item/plan/delta` & `turn/plan/updated` -> `proposed_plan` / `todo_list`（计划步骤列表）
- **生命周期与结构化 Item**：
  - `turn/started` / `turn/completed` -> Run / ProviderTurn 状态推进、token 用量汇总（`CodexTurnTokenUsage.ts`）、停止/中断与容量重试（最多 5 次）
  - `item/started` / `item/completed` -> 映射为 `command_execution`、`file_change`、`file_search`、`web_search`、`dynamic_tool`（含 MCP tool presentation：`CodexToolPresentation.ts`、MCP App 快照、音频/生成图片嵌入）、`subagent`
  - `thread/tokenUsage/updated` & `account/rateLimits/updated` -> 实时上下文窗口占用与账号额度快照
  - `model/rerouted`、`mcpServer/startupStatus/updated`、`hook/completed`、`thread/closed`、`error` -> 系统提示/诊断/错误项
- **交互审批与用户输入（Server Requests -> `OrchestrationV2RuntimeRequest`）**：
  - `item/commandExecution/requestApproval` & `execCommandApproval` -> 命令审批卡片（支持单次/会话级/永久规则选项）
  - `item/fileChange/requestApproval` & `applyPatchApproval` -> 文件变更审批
  - `item/permissions/requestApproval` -> 沙箱权限升级审批
  - `mcpServer/elicitation/request` -> MCP 交互授权（`CodexMcpElicitation.ts`）
  - `item/tool/requestUserInput` -> 结构化多选题/自由输入表单

---

## 7. 工具事件渲染

工具渲染分为 **数据归约层（`packages/client-runtime/src/work-log/`）** 与 **React 视图层（`apps/web/src/components/chat/`）**：

1. **聚合与折叠逻辑（`packages/client-runtime/src/work-log/`）**：
   - `threadFeed.ts` & `runFolds.ts`：将一个 Run 内连续的工具调用、思考（reasoning）、搜索归组为可折叠的 `WorkGroup`（如“探索/读取了 N 个文件”、“执行了 M 个命令”），并在新 Run 开始时自动折叠旧 Run 的中间过程。
   - `presentation.ts`、`toolPresentation.ts`、`commandLabel.ts`、`commandArguments.ts`、`embeddedScripts.ts`：借助 `unbash` 解析 Shell 命令，识别内嵌脚本（python/node/bash -c）与文件读取/搜索意图，生成人类可读摘要标签与图标（`entryIcon.ts`）。
   - `itemDetail.ts`：对于列表接口被裁剪的大输出（`outputOmitted: true`），展开时通过 `useTurnItemDetail` 按需拉取完整输出。
2. **分类展示组件（`apps/web/src/components/chat/`）**：
   - **容器与分组**：`WorkLog.tsx`（`WorkLogBlock`、`WorkLogList`、`WorkLogRow`）、`TimelineWorkGroupRows.tsx`、`TimelineWorkEntryRow.tsx`、`V2ItemInspector.tsx`。
   - **命令执行**：`ShellCommandBlock.tsx`（命令高亮）、`CommandOutputPanel.tsx`（流式终端输出与退出码）。
   - **文件读取与搜索**：`FileReadResult.tsx`、`FileToolResult.tsx`、`FileSearchResults.tsx`、`FileTagChip.tsx`。
   - **补丁与文件变更**：`DiffStatLabel.tsx` + 点击跳转右侧 Diff 审查面板（`StyledDiffCodeView.tsx`，底层 `@pierre/diffs` 渲染精确 unified/split diff，支持行级批注评论）。
   - **审批 UI**：`TimelinePendingApprovalRow.tsx`（支持 `command` / `file-change` / `file-read` / `permission` / `mcp-elicitation` / `pushHooks` 6 类审批卡片，内置全权限覆盖说明 Popover）+ `ComposerPendingApprovalActions.tsx`（审批操作按钮）+ `ComposerPendingUserInputPanel.tsx`（问答表单）。

---

## 8. 会话数据模型与持久化

### 8.1 核心领域模型（`packages/contracts/src/orchestrationV2.ts`，5514 行）
采用清晰的 **多层级分离模型**（将用户视角会话与底层 Provider 进程生命周期解耦）：
- **`OrchestrationV2AppThread`**：用户可见线程（含 `lineage` 支持 `fork` / `subagent` / `sideChat` / `workflowStep`，`handoff` 支持跨环境迁移，`linkOrigin`、`delegatedFrom`、关联 PR/Issue、标签、模型默认选择）。
- **`OrchestrationV2Run` & `OrchestrationV2RunAttempt`**：一次用户提交对应的执行轮次及其重试尝试。
- **`OrchestrationV2ProviderSession` / `OrchestrationV2ProviderThread` / `OrchestrationV2ProviderTurn`**：底层 Provider（如 Codex）的进程会话、原生线程 ID 与原生 Turn 映射，支持跨 Provider 切换时的 `ContextTransfer`（`native_fork` / `portable_context` / `delta_context`）。
- **`OrchestrationV2RuntimeRequest`**：待处理的审批、用户输入、MCP elicitation 请求。
- **`OrchestrationV2TurnItem`**：统一时间线项联合体（共 26 种 `type`）：
  `user_message`、`assistant_message`、`reasoning`、`proposed_plan`、`todo_list`、`user_input_request`、`file_change`、`command_execution`、`file_search`、`web_search`、`approval_request`、`checkpoint`、`run_interrupt_request`、`run_interrupt_result`、`system_notice`、`error`、`compaction`、`handoff`、`fork`、`thread_created`、`subagent`、`dynamic_tool`、`notification`、`secret_request`、`link_request`、`handoff_request`、`feedback_request`。

### 8.2 持久化机制（`apps/server/src/persistence/` & `apps/server/src/orchestration-v2/`）
- **引擎**：Node.js 内置 **`node:sqlite`**（`@t3tools/shared/nodeSqliteClient`），启用双 Worker 线程（`readerWorker: true` + `writerWorker: true`），避免大盘写入阻塞主事件循环；配置 `journal_mode = WAL`、`synchronous = NORMAL`、`checkpoint_fullfsync = ON`、`auto_vacuum = INCREMENTAL`、`busy_timeout = 5000`、`journal_size_limit = 128MB`（`apps/server/src/persistence/Sqlite.ts`）。
- **架构模式**：**Event Sourcing + SQLite Projections + Transactional Effect Outbox**：
  - 事件表：`orchestration_v2_events`（追加写入全量事件流）
  - 投影表：`orchestration_v2_projection_threads`、`orchestration_v2_projection_runs`、`orchestration_v2_projection_run_attempts`、`orchestration_v2_projection_turn_items`、`orchestration_v2_turn_item_positions`、`orchestration_v2_projection_provider_sessions`、`orchestration_v2_projection_provider_threads`、`orchestration_v2_projection_subagents`、`orchestration_v2_projection_context_transfers`、`orchestration_v2_projection_metadata`
  - 副作用队列：`orchestration_v2_effect_outbox`（带租约 `lease_owner`/`lease_expires_at`、重试次数，驱动 `EffectWorker.ts` 异步可靠执行副作用）
  - 迁移体系：`apps/server/src/persistence/Migrations/` 共 **185+ 历史迁移** + `OrchestrationV2/*` 专项迁移，带损坏检测（`SQLITE_CORRUPT`/`SQLITE_NOTADB`）和进程锁校验（`ServerOwnership`）。

---

## 9. 网络请求（所有 HTTP / WS 端点与外部域名）

### 9.1 本地通信端点
- **Web <-> Server**：默认 `http://127.0.0.1:3773` 与 `ws://127.0.0.1:3773/ws`（开发态前端 Vite 端口 `5733`，代理 `/ws`、`/api` 等前缀到后端，定义见 `apps/web/vite.config.ts`、`apps/server/src/http.ts`、`apps/server/src/ws.ts`）。
- **OAuth 本地回环回调**：`http://127.0.0.1:34338`（T3 Cloud CLI OAuth，见 `apps/server/src/cloud/publicConfig.ts`），以及各 Provider 本地回调端口（如 Codex ChatGPT OAuth `CodexAuthCallback.ts`）。

### 9.2 外部域名清单（按功能分类，已剔除测试 `.example.test` 域名）

| 分类 | 外部域名 / 端点 | 所在源码位置 | 用途 |
| :--- | :--- | :--- | :--- |
| **T3 自有云与遥测** | `https://ingest.t3.codes/v2/events` | `apps/server/src/telemetry/AnalyticsService.ts` | **默认遥测事件上报（硬编码默认值）** |
| | `https://app.t3.codes` / `https://nightly.app.t3.codes` / `https://t3.codes/download` / `https://t3.codes/install.sh` | `packages/shared/src/connectAuth.ts`, `cliRelease.ts`, `apps/server/src/cloud/publicConfig.ts`, `servicePreflight.ts` | Hosted Web App、Agent 审批页、下载与安装脚本 |
| | `VITE_T3CODE_RELAY_URL` / `T3CODE_RELAY_URL`（构建期注入，生产为 T3 Connect Relay 域名） | `apps/web/src/cloud/publicConfig.ts`, `apps/server/src/cloud/publicConfig.ts`, `infra/relay/` | T3 Connect 云中继、设备配对、隧道、推送通知 |
| | `https://t3.chat` | `infra/relay/src/t3chat/T3ChatAccounts.ts`, `apps/web/src/components/clerk/T3ChatUserProfilePage.tsx` | T3 Chat 账号绑定与套餐状态查询 |
| **认证 (Clerk)** | `https://api.clerk.com` & 动态派生 `https://clerk.<domain>`（来自 Publishable Key） | `infra/relay/src/auth/ClerkHttpClient.ts`, `packages/shared/src/relayAuth.ts`, `apps/web/src/components/clerk/*`, `apps/desktop/src/app/DesktopClerk.ts` | 用户登录、JWT 签发、Passkey、CLI OAuth Device Flow |
| **链路追踪 (Axiom/OTLP)** | `VITE_RELAY_OTLP_TRACES_URL` / `T3CODE_RELAY_CLIENT_OTLP_TRACES_URL`（Axiom OTLP endpoint）及用户自配 `OTEL_EXPORTER_OTLP_*` | `apps/web/src/observability/browserTraceExporter.ts`, `packages/shared/src/relayTracing.ts`, `apps/server/src/observability/Observability.ts` | 浏览器/服务端/Relay 的 OTLP Traces & Metrics 上报 |
| **更新与远端配置** | `https://raw.githubusercontent.com/pingdotgg/t3code/main/apps/server/src/provider/model-manifest.json` | `apps/server/src/provider/ModelManifest.ts` | **每小时拉取远端模型清单与 Provider 兼容性策略** |
| | `https://github.com/pingdotgg/t3code/releases/download` & `https://api.github.com/repos/pingdotgg/t3code/releases` | `packages/shared/src/cliRelease.ts`, `scripts/build-desktop-artifact.ts`, `packages/ssh/src/tunnel.ts` | 桌面端更新、Server 自更新、SSH 远端拉取 `t3` 二进制包 |
| **动态安装与模型下载** | `https://registry.npmjs.org/@openai/codex/latest` & `https://github.com/openai/codex/releases/download` | `apps/server/src/provider/CodexInstallation.ts` | Codex CLI 版本检查与二进制下载 |
| | `https://chatgpt.com/codex/install.sh` (`.ps1`)、`https://claude.ai/install.sh` (`.ps1`)、`https://antigravity.google/cli/install.sh` (`.ps1`) | `packages/shared/src/vendorCliInstall.ts`, `apps/server/src/provider/VendorCliInstallation.ts` | 厂商一键安装脚本 |
| | `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests` & `https://storage.googleapis.com/antigravity-public/antigravity-cli/...` | `apps/server/src/provider/antigravityCliRelease.ts` | Antigravity CLI 托管下载 |
| | `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json` | `packages/provider-acp-registry/src/server/AcpRegistrySupport.ts` | ACP Agent 注册表拉取 |
| | `https://huggingface.co` | `apps/server/src/speech/SpeechModelStore.ts`, `catalog.json` | 本地语音识别/合成模型权重下载 |
| **Provider / 第三方集成** | `https://api.openai.com`、`https://chatgpt.com`、`https://auth.openai.com`、`https://api.anthropic.com`、`https://claude.ai`、`https://openrouter.ai`、`https://api.x.ai`、`https://opencode.ai` | `apps/server/src/provider/*`, `packages/provider-*` | 模型调用、OAuth、额度探测 |
| | `https://api.github.com`、`https://github.com`、`https://gitlab.com`、`https://bitbucket.org`、`https://gitea.com`、`https://codeberg.org`、`https://linear.app`、`https://mcp.linear.app`、`https://id.atlassian.com`、`https://open-vsx.org`、`https://login.tailscale.com`、`https://api.cloudflare.com`、`https://accounts.google.com`、`https://oauth2.googleapis.com` | `packages/source-control-*`, `packages/issue-tracker-*`, `packages/tailscale`, `apps/web/src/openVsxThemes*`, `infra/relay` | Git 托管/PR、Linear/Jira、Open VSX 主题、Tailscale、Cloudflare Tunnel |

---

## 10. 遥测和统计系统

**结论：未引入 PostHog / Sentry / Mixpanel / Datadog SDK，但内置了完整的两套自研遥测与追踪系统，且默认开启 `minimal` 级别上报！**

1. **自研分析上报系统（`AnalyticsService` -> `https://ingest.t3.codes/v2/events`）**
   - 文件：`apps/server/src/telemetry/AnalyticsService.ts`、`Identify.ts`、`HealthTelemetry.ts`、`FeatureUsage.ts`、`ProviderUsageAnalytics.ts`、`DelegatedTaskAnalytics.ts`、`eventProjection.ts`。
   - **默认级别**：`DEFAULT_TELEMETRY_TIER = "minimal"`（`packages/contracts/src/settings.ts:437`），并非 `"off"`！三级分级为 `"off" | "minimal" | "full"`。
   - **采集内容**：
     - `minimal` 级：匿名安装 ID（`installId`，经 `hashTelemetryId` 哈希）、版本/频道/OS/架构/WSL 发行版/运行模式、`install.owner_observed`（将 `installId` 与哈希后的 T3 Connect 账号 ID 和客户端设备 ID 关联上报！）、基础活跃与功能计数。
     - `full` 级：自动错误报告 `error.reported`（含错误标签、指纹、应用堆栈帧，不含原始报错文本）、每 6 小时上报一次的 `HealthTelemetry`（非正常退出次数、桌面窗口崩溃数、RPC/Git P50/P95/Max 延迟与最慢 Top 10 操作）、客户端 Labs 开关列表（`getClientLabs`）。
   - **投递策略**：内存缓冲最多 1000 条、每 10 秒批量 POST（20 条/批）到 `https://ingest.t3.codes/v2/events`，失败退避重试最长 30 分钟，退出时等待 1 秒刷新。
2. **OpenTelemetry (OTLP) + Axiom 链路追踪**
   - 依赖：`effect/observability/OtlpTracer` / `OtlpMetrics`、`@distilled.cloud/axiom`、`@alchemy.run/axiom`（见 `pnpm-workspace.yaml`）。
   - **T3 Connect Relay 追踪**（`packages/shared/src/relayTracing.ts`、`apps/server/src/cloud/relayTracing.ts`、`apps/web/src/cloud/publicConfig.ts`）：构建期注入 `VITE_RELAY_OTLP_TRACES_URL` / `DATASET` / `TOKEN`（对应 Axiom Dataset + Bearer Token），在 `telemetryTier !== "off"` 时上报 T3 Connect 相关 Span。
   - **浏览器 Trace 上报**（`apps/web/src/observability/browserTraceExporter.ts`、`apps/server/src/observability/BrowserTraceCollector.ts`）：收集浏览器 Span，页面隐藏时暂存 `localStorage["t3code:browser-traces:unsent"]`，上传到服务端收集器并写入本地 trace 文件或转发用户配置的 `OTEL_EXPORTER_OTLP_*`。
   - **移动端崩溃/日志遥测**（`infra/relay/src/mobileTelemetry/MobileTelemetry.ts`、`otlpLogs.ts`、`sourceMap.ts`）：Relay 接收移动端 OTLP 日志并做 SourceMap 反解。
   - **桌面资源遥测**（`apps/desktop/src/telemetry/DesktopTelemetryPublisher.ts`、`DesktopLowPowerMode.ts`、`DesktopRendererHistory.ts`）：本地进程/渲染器资源监控回传服务端。

---

## 11. 身份识别和账号关联逻辑

1. **Clerk 统一用户体系（T3 Connect 账号）**
   - 依赖：`@clerk/clerk-js@6.50.4`、`@clerk/react@6.22.1`、`@clerk/electron@0.1.28`、`@clerk/electron-passkeys@0.0.3`、`@clerk/expo@4.18.8`、`electron-webauthn@1.3.1`。
   - Web 端：`apps/web/src/components/clerk/BrowserManagedAuthShell.tsx`、`ElectronManagedAuthShell.tsx`、`preloadClerkScript.ts`。
   - Desktop 端：`apps/desktop/src/app/DesktopClerk.ts` 使用 `createClerkBridge({ storage: storage({ path: <stateDir>/clerk }), passkeys: true })` 在主进程托管 Token 与系统级 Passkey；通过自定义 URL Scheme 接收 OAuth 回调。
   - CLI / Server 端：`apps/server/src/cloud/publicConfig.ts` 实现基于 Clerk OAuth Device Authorization Flow（`/oauth/device_authorization` & `/oauth/token` + 本地回环端口 `34338`）的无头登录。
   - 认证协议：Relay API 使用 **Clerk JWT + DPoP（Demonstrating Proof-of-Possession，RFC 9449）** 防重放绑定令牌（`infra/relay/src/auth/DpopProofs.ts`、`RelayTokens.ts`）。
2. **设备 ID 与安装 ID 关联**
   - **服务端匿名安装 ID**：`apps/server/src/telemetry/Identify.ts` 在 `stateDir` 持久化随机 UUIDv4（`anonymousIdPath`），上报前用 `hashTelemetryId` 哈希为 `installId`。
   - **跨设备/账号归属关联**：`Identify.ts` 的 `getServerOwners` 从 `ServerSecretStore` 读取已绑定的 `CLOUD_LINKED_USER_ID`（Clerk User ID），客户端连接时也会上报 `connect` 和 `device` ownerId，`AnalyticsService.recordOwners` 发送 `install.owner_observed` 事件将同一用户的多台设备与安装实例在后台关联。
   - **移动端设备注册**：`infra/relay/src/agentActivity/Devices.ts` 注册设备 ID 与 APNs Push/Live Activity Token。
3. **T3 Chat 账号关联**
   - `infra/relay/src/t3chat/T3ChatAccounts.ts` & `apps/web/src/components/clerk/T3ChatUserProfilePage.tsx`：Relay 读取 Clerk 用户的 Primary Email，使用共享密钥签发 HMAC-SHA256 Token（TTL 10 分钟）跳转到 T3 Chat 完成账号绑定与订阅套餐查询。
4. **Provider 自身 OAuth / 账号管理**
   - Codex ChatGPT OAuth：`apps/server/src/provider/CodexChatGptAuth.ts`、`CodexChatGptHandoff.ts`、`apps/desktop/src/app/CodexAuthCallback.ts`（支持 Hosted Web 通过桌面端 URL Scheme 接力完成 ChatGPT 登录回调）、`CodexManagedTokenBroker.ts`。
   - Claude / Antigravity / GitHub / Linear / Jira / MCP Server OAuth：各自独立凭据存储于 `apps/server/src/provider/ProviderCredentialStore.ts`、`apps/server/src/auth/ServerSecretStore.ts`。

---

## 12. 第三方云服务

1. **T3 Connect / Relay 云中继（`infra/relay/` + `apps/server/src/cloud/` + `apps/server/src/relay/` + `apps/web/src/cloud/`）**
   - 架构：部署于 **Cloudflare Workers**（使用 `alchemy` + `@alchemy.run/cloudflare` + `@alchemy.run/planetscale` + `@alchemy.run/axiom`），后端采用 Postgres（Cloudflare Hyperdrive）+ Durable Objects（`HookInboxObject.ts`）+ Queues。
   - 核心能力：
     - **环境注册与跨网访问**：主机注册（`HostEnrollment.ts`）、Managed Cloudflare Tunnel（`ManagedEndpointRuntime.ts`、`managedTunnelStartup.ts`、`previewTunnelSweep.ts`）把本地机器暴露到云端供 Web/Mobile 远程访问。
     - **Webhook / Held Hooks 收件箱**：接收外部事件并唤醒休眠/断连主机（`HeldHooksWaker.ts`）。
     - **移动端推送与灵动岛实时活动**：`AgentAwarenessRelay.ts` -> Relay `ApnsDeliveryQueue.ts` -> Apple APNs。
     - **Cloud Mint Keys**：云端签发访问本地环境的短期凭证（`CloudMintSigner.ts`、`CloudMintKeys.ts`）。
     - **T3 Chat 账号桥接**：如上所述。
2. **GitHub 远端配置与分发**
   - 模型清单与兼容性策略：`https://raw.githubusercontent.com/pingdotgg/t3code/main/apps/server/src/provider/model-manifest.json`（每小时轮询，按 `updatedAt` 覆盖内置 manifest，见 `apps/server/src/provider/ModelManifest.ts`）。
3. **企业远端托管策略（Managed Policy）**
   - `apps/server/src/policy/ManagedPolicy.ts`、`packages/shared/src/managedPolicyFile.ts`：支持本地文件 / Windows 注册表 / Ed25519 验签的远端策略拉取（`resolveRemotePolicy`），可锁定 `telemetry`、`maxRuntimeMode`、自定义 `updateMirror`、禁用云隧道等。
4. **云语音服务与 Open VSX 主题**
   - `apps/server/src/speech/CloudSpeech.ts`：支持对接云端语音转写 API。
   - `apps/web/src/openVsxThemes*`：支持从 `https://open-vsx.org` 导入编辑器配色主题。

---

## 13. 自动更新机制

T3 Code 存在 **三层独立自动更新机制**：

1. **桌面应用自动更新（`electron-updater@6.8.9`，带 patch `patches/electron-updater@6.8.9.patch` 修复 Electron net 请求无 socket 超时挂死）**
   - 核心文件：`apps/desktop/src/updates/DesktopUpdates.ts`（1804 行）、`DesktopUpdatePolicy.ts`、`DesktopRemoteUpdates.ts`、`updateMachine.ts`、`apps/desktop/src/electron/ElectronUpdater.ts`、`scripts/build-desktop-artifact.ts`。
   - **更新源 URL**：
     - 默认由构建期 `scripts/build-desktop-artifact.ts`（L2875-2895）写入 `app-update.yml`，采用 **GitHub Releases**（`provider: "github"`，读取 `T3CODE_DESKTOP_UPDATE_REPOSITORY` 或 `GITHUB_REPOSITORY`，默认仓库 `pingdotgg/t3code`），支持 `latest`（稳定版 `latest-mac.yml`/`latest-linux.yml`/`latest.yml`）和 `nightly`（预发布 `nightly-*.yml`）双频道。
     - 支持通过企业 Managed Policy 的 `policy.feedUrl` 或测试环境 `mockUpdates` 切换为 `provider: "generic"` 自定义镜像源。
   - **轮询与下载安装逻辑**：
     - 启动延迟 `15s` 首次检查，之后每 `1 小时` 轮询一次（系统唤醒也会触发），支持计量网络检测（`DesktopNetworkCost.ts`）。
     - 下载失败 24 小时后重试一次，最多 2 次；macOS 使用 `MacUpdater`，Linux AppImage 定制了关闭继承 fd 后重启的 wrapper（`appImageRelaunch.ts`），Linux `.deb` 绕过 `DebUpdater` 阻塞的 `spawnSync` 改为后台异步执行 `pkexec/sudo dpkg`（`ElectronUpdater.ts:55-128`）。
     - 安装前写入 `desktop-update-install.json` 与 `update-in-progress` 标记文件协调本地/远端 Server 关闭与数据库迁移兼容性检查（跨 Stable/Nightly 频道前会检查 npm manifest 的 `t3code.databaseMigration`）。
2. **独立 Server / CLI 自更新（`apps/server/src/cloud/selfUpdate.ts`、`pinnedRuntime.ts`、`apps/server/src/cli/update.ts`）**
   - 通过 GitHub Releases API（`https://api.github.com/repos/pingdotgg/t3code/releases`）或镜像检查最新版本，下载 `t3-<version>-<platform>.tar.gz`（或 `.zip`）与 `SHA256SUMS` 校验后解压到 pinned runtime 目录并热切换重启服务。
3. **Provider CLI 后台自动更新（`apps/server/src/provider/ProviderAutoUpdate.ts`）**
   - 启用 `autoUpdateProviders && enableProviderUpdateChecks` 时，启动 5 分钟后开始、每 30 分钟巡检一次；对落后于最新版的 Provider CLI，在确认该版本稳定发布满 24 小时且未被 `model-manifest.json` 标记为 `broken`/`unsupported` 且无活跃任务时，自动静默升级。

---

## 14. 动态代码下载逻辑

静态审计发现 **6 处明确的运行时远程脚本/二进制/模型拉取与执行逻辑**，另有若干打包期静态内嵌的 WASM：

| # | 位置 | 下载内容与来源 | 风险与行为详情 |
| :--- | :--- | :--- | :--- |
| 1 | `apps/server/src/provider/VendorCliInstallation.ts` + `packages/shared/src/vendorCliInstall.ts` | **直接管道执行远端 Shell/PowerShell 脚本**：<br>- `curl -fsSL https://claude.ai/install.sh \| bash`<br>- `curl -fsSL https://chatgpt.com/codex/install.sh \| CODEX_NON_INTERACTIVE=1 sh`<br>- `curl -fsSL https://antigravity.google/cli/install.sh \| bash`<br>（Windows 使用 `powershell.exe -ExecutionPolicy Bypass -Command "irm ... \| iex"`） | **高危供应链与安全边界**：无本地校验和验证，直接执行远端脚本，且 Windows 绕过 ExecutionPolicy。 |
| 2 | `apps/server/src/provider/CodexInstallation.ts` | 从 `https://registry.npmjs.org/@openai/codex/latest` 探测版本，从 `https://github.com/openai/codex/releases/download/rust-v<ver>/codex-package-<target>.tar.gz`（165~202 MB）下载 Codex 原生二进制并解压执行 | 内置固定版本 SHA-256，但升级上游新版时动态下载校验；每小时后台检查更新。 |
| 3 | `packages/ssh/src/tunnel.ts` + `apps/server/src/cloud/pinnedRuntime.ts` + `selfUpdate.ts` | 通过 SSH 在远端主机自动从 `https://github.com/pingdotgg/t3code/releases/download/v<ver>/t3-<ver>-<platform>.tar.gz`（~70 MB）下载并解压运行 `t3` 独立可执行包 | 会通过 `SHA256SUMS` 校验，但属于远程向目标主机动态投放可执行二进制。 |
| 4 | `apps/server/src/provider/AntigravityInstallation.ts` + `antigravityCliRelease.ts` | 从 `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests` 拉取 manifest 并从 `storage.googleapis.com/antigravity-public/...` 下载二进制 | 托管型第三方 CLI 二进制下载。 |
| 5 | `apps/server/src/speech/SpeechModelStore.ts` + `apps/server/src/speech/catalog.json` | 从 `https://huggingface.co` 下载 GGUF/ONNX/tar.gz 语音识别与合成模型到 `stateDir/speech/models`，交由 `onnxruntime-node` / `transcribe-cpp` 加载 | 带文件大小与 SHA-256 校验，支持本地缓存软链复用。 |
| 6 | `packages/provider-acp-registry/src/server/AcpRegistrySupport.ts` + `apps/server/src/provider/ModelManifest.ts` | 动态拉取 `cdn.agentclientprotocol.com/registry/v1/latest/registry.json`（含外部 Agent 启动定义）与 GitHub raw `model-manifest.json` | 远端动态配置驱动本地 Agent 行为与兼容性判定。 |
| 注 | **前端 WASM（静态打包，非远程动态拉取）** | `@pierre/words/wasm`（Markdown）、`sql.js`、`pdfjs-dist/wasm`、`@betteroffice/*`、`packages/terminal-ghostty`（`libghostty-vt` WASM） | 均通过 `apps/web/vite.config.ts` 的 `assetsInclude: ["**/*.wasm"]` 构建打包进静态资源目录，由本地前端资源服务器提供，不从外网动态拉取。 |

---

## 15. 源码复用清单（5 级分类）

基于 FeatherCode 的目标定位（假设为自主可控、无 T3 云端/遥测/Clerk 绑定的轻量 Codex/AI 编码桌面或 Web 工作台），整理 5 级复用清单如下：

### 一级：可以直接复用（Clean / 零业务污染 / MIT 许可）
| 参考路径 | 原因 | 处理建议 |
| :--- | :--- | :--- |
| `packages/effect-codex-app-server/` | 仅依赖 `effect`，完整覆盖 Codex App Server V2 JSON-RPC over stdio 协议、自动生成 Schema（`schema.gen.ts`/`meta.gen.ts`）、帧解析、背压/大消息限制、错误分级与回放测试框架，无任何 T3 业务或遥测依赖。 | 可直接整体引入或作为独立内部包使用（注意保留 MIT 声明；若后续需要直连 WS/SSH，仅需基于 `protocol.ts` 的 `Stdio` 抽象扩展传输层即可）。 |
| `apps/web/src/components/ui/*`（除 `toast.tsx` 等少量耦合点外） | 基于 `@base-ui/react` + Tailwind v4 的高质量无障碍原子组件（Dialog, Popover, Menu, Select, ScrollArea, Tooltip, Sidebar, Sheet, Kbd 等），视觉克制且交互精致。 | 按需复制需要的原子组件及对应 Tailwind token，剥离极少数 `gt-react` 默认 aria 文案。 |
| `apps/web/src/components/chat/WorkLog.tsx`、`ShellCommandBlock.tsx`、`DiffStatLabel.tsx`、`AgentElapsed.tsx`、`HighlightedCodeLines.tsx` | 偏纯展示型组件，代码短小、排版与折叠细节成熟。 | 仅替换少量 `cn`/图标/i18n 导入即可直接使用。 |
| `packages/shared/src/semver.ts`、`cliArgs.ts`、`shell.ts`、`atomicWrite.ts`、`terminalOutput.ts`、`proposedPlanText.ts` | 纯工具函数，边界情况（Windows 路径/引号/原子落盘/ANSI 清理）处理充分。 | 按单文件精确摘取复用。 |

### 二级：需要解除依赖后复用（核心价值高，但耦合了 `gt-react` / `@t3tools/contracts` / `Atom`）
| 参考路径 | 耦合点与原因 | 处理建议 |
| :--- | :--- | :--- |
| `packages/client-runtime/src/work-log/*`（`presentation.ts`, `toolPresentation.ts`, `commandLabel.ts`, `runFolds.ts`, `threadFeed.ts`, `embeddedScripts.ts`） | 工具调用人类可读摘要、Shell 命令解析（`unbash`）、多步工作日志自动折叠/分组算法极有价值，但强依赖 `@t3tools/contracts/orchestrationV2` 与 `gt-i18n`。 | 剥离 `gt-i18n`（替换为纯文本或本地 i18n）并将输入类型适配为 FeatherCode 自身的 ToolItem/Event 结构后复用。 |
| `apps/web/src/components/chat/TimelineWorkEntryRow.tsx`、`TimelineWorkGroupRows.tsx`、`TimelinePendingApprovalRow.tsx`、`ProposedPlanCard.tsx`、`FileReadResult.tsx`、`FileSearchResults.tsx` | 工具聚合渲染、审批卡片交互与计划卡片（折叠预览/复制/导出）打磨极好，但耦合了 `gt-react`、`@effect/atom-react`、`environmentId` 多环境路由和 `TimelineRowCtx`。 | 抽离为纯 Props 驱动的展示组件，移除多环境 `environmentId` 和 `gt-react` 依赖后复用。 |
| `apps/web/src/components/diffs/StyledDiffCodeView.tsx`、`AnnotatableCodeView.tsx`、`DiffCommentAnnotation.tsx`、`DiffFileTree.tsx`、`diffTextSelection.ts` | 基于 `@pierre/diffs` 的高质量 Diff 审查与行级评论交互（含屏幕阅读器超长行防卡死处理、跨虚拟滚动文本选择修复）。 | 剥离 `gt-react`；注意同时评估是否需要引入 `patches/@pierre__diffs@1.7.0-beta.4.patch` 或等待上游发版。 |
| `packages/client-runtime/src/composerEditor/*`（Tiptap/ProseMirror 扩展：代码块、列表续行、@提及、粘贴、撤销分组） | 输入框体验极佳，逻辑已下沉为纯 TypeScript 模块。 | 去除 `@t3tools/contracts` 的上下文引用类型后，可复用于 FeatherCode 输入框。 |
| `apps/server/src/provider/codexLaunchArgs.ts`、`CodexTurnTokenUsage.ts`、`CodexToolPresentation.ts`、`codexUsageLimits.ts` | Codex 启动参数过滤、Token 统计、MCP 工具展示与限额解析非常细粒度，但引用了部分 `@t3tools/contracts` 类型。 | 替换少量类型定义后可直接用于 Codex Provider 层。 |
| `apps/server/src/persistence/Sqlite.ts` & `packages/shared/src/nodeSqliteClient*` | 基于 `node:sqlite` + 双 Worker 线程 + WAL + 损坏检测的 SQLite 最佳实践。 | 移除 `ServerConfig`/`ServerOwnership`/OTLP Span 属性耦合后复用。 |

### 三级：仅参考设计和交互（体量过大或深度耦合 T3 特有概念，不宜直接搬代码）
| 参考路径 | 原因 | 处理建议 |
| :--- | :--- | :--- |
| `apps/web/src/components/chat/ChatComposer.tsx`（5659 行） | 杂糅了语音录音、密钥粘贴检测、多模型并发送、云上传队列、暂存箱、多环境路由、桌面剪贴板回退等所有特性，维护负担极重。 | 仅参考其交互细节（命令菜单、附件条、模式/Effort 切换栏、待审批内联操作区），用简洁模块化方式重写。 |
| `apps/web/src/components/chat/MessagesTimeline.tsx`（2449 行） | 强耦合 `@legendapp/list`（含魔改 patch）、朗读高亮、引用跳转、历史缺口分页加载、多环境状态机。 | 参考其虚拟化底部锚定、Minimap 导航与滚动位置保持设计，结合项目选型精简实现。 |
| `apps/web/src/components/Sidebar.tsx`（4513 行） | 耦合了多环境过滤、Inbox 搁置/稍后提醒（Snooze）、拖拽分组、更新胶囊、项目克隆状态。 | 仅参考侧栏视觉层次、线程状态指示与分组交互。 |
| `apps/web/src/components/ChatMarkdown.tsx`（2734 行） & `apps/web/src/markdown/wordsHast.ts` | 依赖私有预打包的 `apps/web/deps/pierre-words-0.2.2-t3.9-95a24f16.tgz`（非公开稳定 npm 包），且耦合了 Codex 特殊指令、Artifact 模板、工作流/线程内链、Office/音频预览。 | 仅参考其代码块工具栏、文件路径链接识别、Mermaid 渲染与安全清洗策略；建议使用标准开源 Markdown 管线重建。 |
| `apps/web/src/components/chat/ProviderModelPicker.tsx`、`ComposerUsageLimits.tsx`、`apps/web/src/components/usage/*` | 耦合了多 Provider 实例池、账号额度共享池、T3 特有配置模型。 | 仅参考模型分组、Reasoning Effort 选择器与 5h/7d 额度进度条的 UI/UX。 |
| `apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts`（11863 行） | 极其庞大，塞入了 MCP App 快照、音频/生图、子代理、上下文跨 Provider 迁移、端口扫描、Windows Job Object 等海量特性。 | **极有参考价值的协议说明书**：参考其对 Codex App Server 边界情况（steer、interrupt、revert、compact、审批映射、错误重试）的处理策略，但必须按需精简重写。 |

### 四级：必须重新实现（架构/运行时差异决定不可直接复用）
| 模块 / 参考路径 | 原因 | 处理建议 |
| :--- | :--- | :--- |
| **前端状态管理与 RPC 层**（`apps/web/src/state/*`、`packages/client-runtime/src/state/*`、`apps/web/src/rpc/atomRegistry.ts`） | 深度绑定 Effect Atom + T3 多环境（Local/SSH/Relay/WSL）拓扑与 5500 行 Orchestration V2 契约。 | 根据 FeatherCode 自身后端通信协议（如轻量 WS/IPC/Tauri/Electron）设计简洁的状态层。 |
| **会话数据模型与事件存储**（`packages/contracts/src/orchestrationV2.ts`、`apps/server/src/orchestration-v2/*`） | 为支持 10+ Provider、跨机线程迁移、Workflow、Guest Share、Subagent 树而设计，复杂度过高（185+ 迁移）。 | 借鉴其 `Thread -> Turn -> Item` 分层与 SQLite WAL 落盘思想，定义精简的本土化 Schema。 |
| **Codex 远程连接（WS / 直连 SSH）** | T3 Code 的 `effect-codex-app-server` 仅支持本机 `stdio`；其 SSH 方案是向远端投放 70MB `t3` 后端服务。 | 若 FeatherCode 需要直连远端 `codex app-server`（WS 或 SSH stdio 转发），必须自行实现对应 Transport 层。 |
| **桌面端外壳与原生桥**（`apps/desktop/src/*`、`native/*`） | 强耦合 Electron 44 + Clerk Electron Bridge + 自建本地 `t3` Server 托管池 + 内嵌 `<webview>` CDP 浏览器预览 + 跨桌面 SnapShot 截图体系。 | 按 FeatherCode 自身的桌面运行时（Electron / Tauri / Web）重新实现最小化宿主与 IPC。 |
| **自动更新机制**（`apps/desktop/src/updates/*`） | 强绑定 `pingdotgg/t3code` GitHub Releases、Stable/Nightly 数据库迁移检查与多进程 Server 协调逻辑。 | 若需自动更新，必须指向自有发布源并按自身版本策略重新实现。 |

### 五级：禁止引入（存在隐私、遥测、账号绑定、外部云依赖或高危动态代码执行）
| 禁止引入路径 / 依赖 | 禁止原因 |
| :--- | :--- |
| `apps/server/src/telemetry/*`（`AnalyticsService.ts`, `Identify.ts`, `HealthTelemetry.ts`, `FeatureUsage.ts` 等） | **默认开启（`minimal`）**，硬编码上报至 `https://ingest.t3.codes/v2/events`，持久化生成 `installId` 并采集 `ownerId` 关联设备与账号。 |
| `packages/shared/src/relayTracing.ts`、`apps/server/src/cloud/relayTracing.ts`、`apps/web/src/observability/browserTraceExporter.ts`、`infra/relay/src/mobileTelemetry/*` | 面向 T3 Connect / Axiom 的 OTLP 遥测与追踪上报链路。 |
| `@clerk/*`、`apps/desktop/src/app/DesktopClerk.ts`、`apps/web/src/components/clerk/*`、`apps/desktop/src/preload.ts` 中的 `exposeClerkBridge` | 强绑定 T3 的 Clerk 商业认证体系、Passkey 与 T3 Chat 账号联动。 |
| `infra/relay/`、`apps/server/src/cloud/*`、`apps/server/src/relay/*`、`apps/web/src/cloud/*`、`apps/web/src/components/cloud/*` | T3 Connect 专属云中继、Cloudflare Tunnel 暴露、APNs 推送、远端 Hosted App（`app.t3.codes`）体系。 |
| `apps/server/src/provider/VendorCliInstallation.ts` & `packages/shared/src/vendorCliInstall.ts` | 通过 `/bin/sh -c "curl -fsSL ... \| sh"` 和 Windows `powershell -ExecutionPolicy Bypass "irm ... \| iex"` 直接执行远端未校验脚本，严重违反安全与可控边界。 |
| `apps/server/src/provider/CodexInstallation.ts`、`AntigravityInstallation.ts`、`ProviderAutoUpdate.ts`、`apps/server/src/cloud/selfUpdate.ts`、`packages/ssh/src/tunnel.ts` 中的远端二进制下载逻辑 | 运行时自动从 GitHub Releases / npm / GCS 下载并执行第三方或 T3 预编译二进制包。 |
| `apps/server/src/provider/ModelManifest.ts` 中的远端拉取逻辑（`raw.githubusercontent.com/pingdotgg/t3code/.../model-manifest.json`） | 运行时每小时静默从外部 GitHub 仓库拉取远端配置并覆盖本地模型与兼容性策略。 |
| `apps/server/src/speech/SpeechModelStore.ts`（Hugging Face 动态模型下载）& `packages/provider-acp-registry/`（`cdn.agentclientprotocol.com` 远端注册表） | 非核心能力且引入外部 CDN/Hugging Face 运行时下载依赖。 |
| `apps/desktop/src/preview/BrowserImport/*` & `native/browser-secret/` | 读取用户本机 Chrome/Firefox/Safari 浏览器 Cookie 数据库与系统密钥链解密密钥，具有高度敏感的系统权限与隐私风险。 |
| `gt-react` / `gt-i18n` / `@generaltranslation/*` | 商业化外部翻译编译工具链，对代码侵入性极强，不应引入。 |
| `apps/web/deps/pierre-words-0.2.2-t3.9-95a24f16.tgz` | 非标准公开 npm 包的私有修改 tarball，长期维护与安全审计成本高。 |
