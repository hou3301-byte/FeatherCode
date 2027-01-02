# FeatherCode 验收清单 (ACCEPTANCE.md)

本文件记录真实执行的测试、安全审计、性能实测与 UI 视觉检查结果。仅在实际验证通过后标记 `[x]`，受限于当前环境条件未完成的条目明确说明原因。

## 1. 基础链路与环境验收
- [x] 应用可正常冷启动并进入主界面（真机运行 `FeatherCode.app` 实测冷启动 `1.84s`）
- [x] 本地 Codex 环境探测（本机未安装时优雅提示，不阻断 SSH 远程模式）
- [x] SSH 远程 Linux 环境自动检测（修复 OpenSSH 参数传递后，真机自动通过非交互 PATH 定位 `~/.local/bin/codex`）
- [x] Codex App Server `initialize` / `initialized` 握手（原型与真机 `FeatherCode.app` 均实测通过）
- [x] 模型列表动态读取（`model/list` 实测动态获取 9 个真实模型及其推理强度和 Fast 档位，零硬编码）
- [x] 登录状态读取（`account/read` 实测通过，Rust 侧强制脱敏 `emailMasked`，零接触 `auth.json`）
- [x] 额度信息实时读取（`account/rateLimits/read` 实测获取 5 小时与每周额度及重置时间）
- [x] 原生会话列表读取与历史会话恢复（`thread/list`、`thread/read` 实测加载含 1,192 个 `ThreadItem` 的真实历史会话）
- [x] 中文输入法 IME 防误发测试（`tests/composer-ime.test.tsx` 自动化测试通过）
- [x] 流式 Markdown/代码块/表格/公式渲染与虚拟滚动（`tests/markdown-security.test.tsx` + `@tanstack/react-virtual`）
- [x] 多环境隔离与事件回放（`tests/protocol-replay.test.ts` 验证严格按 `envId` 隔离）

## 2. 独立临时项目真实任务验收
（在远程独立临时目录 `/tmp/feathercode-*` 执行，未触碰任何用户业务仓库与现有 Codex 配置）
- [x] 远程工作区文件目录读取与源码读取（`fs/readDirectory`、`fs/readFile` 实测通过）
- [x] 远程工作区模糊搜索（`fuzzyFileSearch` 实测通过）
- [x] 远程只读 Git Diff 与沙箱命令执行（`command/exec` 在 `/tmp/feathercode-git-verify` 实测 `git diff HEAD` 通过）
- [x] `thread/start` + `turn/start` + `error`/`turn/completed` 双向实时协议链路（实测贯通）
- [ ] **未验证（账号额度受限）**：在线真实模型推理完成读取/创建/修改文件、流式 Diff 产出、`turn/interrupt` 中断、`turn/steer` 追加指令与真实审批回调 —— 实测时测试账号返回官方错误 `usageLimitExceeded`，故该在线推理链路已通过 `tests/protocol-replay.test.ts` 完整协议事件回放覆盖。

## 3. 安全与隐私验收
- [x] 源码与依赖树零遥测 SDK 检查（`scripts/health-check.sh` 静态扫描通过）
- [x] 零认证文件访问检查（Rust `is_forbidden_credential_path` 单元测试拦截 `~/.codex/auth.json`、`~/.ssh/id_*` 等）
- [x] 日志敏感信息脱敏测试（`test_redact_sensitive` 单元测试通过）
- [x] SSH 参数白名单与防命令注入单元测试（`test_validate_ssh_host_rejects_injection`、`test_build_ssh_base_args_never_disables_host_key_checking` 通过）
- [x] Markdown XSS 防护与禁用外部追踪图片测试（`tests/markdown-security.test.tsx` 通过）
- [x] Tauri Capabilities 最小化与严格 CSP 检查（详见 `docs/security-audit.md`）
- [x] 主进程零网络监听与零多余出站检查（真机运行 `lsof -i` 确认 `ZERO network sockets`）
- [x] 开源协议完整性检查（根目录 `LICENSE` MIT License）

## 4. 性能实测验收
- [x] 冷启动耗时实测：`1.84s`（目标 `< 2s`）
- [x] 空闲 CPU 占用实测：`0.0%`（目标接近 `0%`）
- [x] 空闲整体内存实测（含 Tauri 主进程 + WebKit 三子进程）：未连接 `150.7 MB`，已连接远程主机 `169.8 MB`（目标 `< 200 MB`；独立统计本机 SSH `3.9 MB`、远程官方 Codex `198.6 MB`）
- [x] 应用退出子进程清理实测：`0` 残留 SSH 进程

## 5. UI 视觉检查与真机原生验收
- [x] 通过内置浏览器打开生产构建包完成视觉与交互检查（0 Console Error）：覆盖空白首页、三栏工作台布局、右侧 6 标签审查面板（变更/文件/Git/上下文/生态/终端）、设置弹窗 4 标签页（环境与 SSH/外观与排版/脱敏诊断日志/安全与零遥测）、浅色与深色模式切换。
- [x] macOS 真机原生 `FeatherCode.app` 窗口 `screencapture` 截图验收通过（覆盖暖纸浅色与暖炭深色主题、极细 Agent 切换轨道与顶部身份胶囊、统一可折叠项目树与 `+` 建会话，以及远程 AGY ACP 自动连入实时加载历史会话/动态模型/实时额度）。
- [x] 真机交互 PTY 终端验证：`portable-pty` 本地真实 Shell 创建/命令写入/尺寸调整/输出读取/退出清理自动化单元测试通过，同时集成 `@xterm/xterm` 多标签真终端与一键外部 iTerm2 / Terminal.app 启动。

## 6. 打包与交付物验收
- [x] `pnpm lint`（`tsc --noEmit && eslint src tests`）0 error / 0 warning
- [x] `pnpm test`（4 个测试文件，13 项测试全部通过，含 GFM Callout 与 XSS 防护测试）
- [x] `cargo test --manifest-path src-tauri/Cargo.toml`（13 项 Rust 单元测试全部通过，含 AGY 解析脱敏与真 PTY 交互测试，0 warning）
- [x] `pnpm build` 通过
- [x] `bash scripts/package-macos.sh` 生成可运行 `FeatherCode.app` (`7.1 MB`) 与 `FeatherCode_0.1.0_aarch64.dmg` (`4.3 MB`)
- [ ] **未执行（无证书）**：Apple Developer 代码签名与公证（Notarization）未配置签名证书，当前为个人本地未签名构建（首次打开需右键「打开」放行）。

## 7. v0.3.13 增量验收（多环境任务中心 / 局域网加密直连 / 文件树定位刷新）
- [x] `bash scripts/health-check.sh` 全部 5 步通过：零遥测静态扫描 `PASS`、`pnpm lint` 0 错误、`pnpm test` 13 文件 / 75 项通过、`pnpm build:mobile` 已重建、`cargo test --manifest-path src-tauri/Cargo.toml` 44 项通过、`cargo check --manifest-path src-tauri-mobile/Cargo.toml` 通过、`pnpm build` 通过。
- [x] SSH 保活断线恢复测试：`python3 tests/ssh_recovery.py` 通过（`OK: same PID, replayed offline response, next request received once`）。
- [x] 关键单元测试覆盖：`companion::lan::encrypted_private_session_bootstraps_then_respects_revocation`、`companion::mobile_access_applies_to_bootstrap_http_and_events`、`jobs::only_one_scheduler_can_claim_and_deleting_environment_clears_jobs`、`worktrees::worktree_round_trip_requires_review_and_clean_checkout`、`codex::generic_acp_v1_in_memory_session_and_permission`、`tests/overview-and-tree.test.tsx`。
- [ ] **待真机验证**：iOS APNs 后台推送与实时活动需配置 Apple Developer 签名、APNs Key 及独立运行 `scripts/apns-provider.mjs` 后在真机验证。
- [ ] **待真机验证**：远程 Linux 真实 SSH 断线恢复与 `CODEX_HOME` 多账号切换。
- [x] macOS Release 打包：`bash scripts/package-macos.sh` 通过（含 `codesign --verify --deep --strict` 临时签名校验），产出 `FeatherCode.app`（`15.21 MiB`）与 `FeatherCode_0.3.13_aarch64.dmg`（`9.4M`）。
- [x] `cargo check --manifest-path src-tauri-mobile/Cargo.toml`（`v0.3.13`）通过。

## 8. v0.3.14 增量验收（多 Agent 工作流 / ChatGPT 网页交接扩展 / 全链路发布）
- [x] `bash scripts/health-check.sh` 全部通过：零遥测静态扫描 `PASS`、`pnpm lint` 0 错误、`pnpm test` 88 项通过（含 `tests/workflows.test.ts` 与 `tests/mobile-workspace.test.tsx`）、`cargo test --manifest-path src-tauri/Cargo.toml` 48 项通过、`cargo check --manifest-path src-tauri-mobile/Cargo.toml`（`v0.3.14`）通过、`pnpm build` 通过。
- [x] SSH 保活断线恢复测试：`python3 tests/ssh_recovery.py` 通过（`OK: same PID, replayed offline response, next request received once`）。
- [x] 隔离 Chromium + 模拟网页 + 真实 Rust 接收端联调通过：覆盖已完成回复显示「交回 FeatherCode」按钮、正在生成/用户消息不显示按钮、双击 8,000+ 字回复仅接收一次、选区右键交回预览、取消/暂停/过期拦截以及多标签页隔离。
- [x] macOS Release 打包与覆盖安装：`bash scripts/package-macos.sh` 产出 `FeatherCode.app`（`15.32 MiB`，确认内置全部 4 个扩展文件）与 `FeatherCode_0.3.14_aarch64.dmg`（`9,904,011` 字节，SHA-256 `b513df7ec2ac448312f2cf6b67a3a4c030f1a75db2827493bb25dff9f38f0331`）；`hdiutil verify` 与 `codesign --verify --deep --strict` 通过；本机 `/Applications/FeatherCode.app` 已由 `0.3.11` 覆盖升级至 `0.3.14`（旧版已备份至 `~/Library/Caches/FeatherCode/Backups/FeatherCode-0.3.11-20270101-213917.zip`）。
- [x] GitHub Release 与官网全链路发布核验：GitHub Release `v0.3.14`（Latest）已发布并上传 DMG，公开下载流式 SHA-256 与本地构建完全一致；GitHub Pages 部署成功，官网 `https://hou3301-byte.github.io/FeatherCode/` 已更新为 `v0.3.14` 且下载链接可用。
- [ ] **待真实账号环境验证**：已登录态真实 ChatGPT 网页（DOM 结构适配与发送流）及 Microsoft Edge 实机侧载与交接。

## 9. 桌面对话体验本地预览（2027-01-01）

- [x] `pnpm lint`、`pnpm test`（15 个文件，98 项）、`cargo test --manifest-path src-tauri/Cargo.toml`（49 项）及静态零遥测检查通过。
- [x] 覆盖三档权限组合、默认与旧设置显示、完全访问取消和确认、切换会话隔离、AGY 模拟引擎拒绝降级、长文输入及 IME、提问选项编辑、过程折叠与回复引用。
- [x] 隔离的 macOS Chrome 使用本地演示数据检查明暗主题、权限菜单、引用聚焦、右侧变更面板、减少动态效果、940 × 620 和 706 × 620 窄窗口。短草稿展开后按 Esc 可恢复正常高度。
- [x] `pnpm tauri build --bundles app` 完成桌面与移动 Web 资源及 Apple Silicon 应用构建。本地 ad-hoc 签名后 `codesign --verify --deep --strict` 通过，未公证。
- [ ] 真实 Codex / AGY 在线轮次与原生 WebKit 交互尚未实测。本次未调用模型、覆盖安装或发布。

## 2027-01-01 附件、项目看板与工具模型

- [x] `pnpm lint`、`pnpm test`（17 个文件，106 项）、Rust 单测（51 项）及静态隐私检查通过。
- [x] 模拟引擎验证 Codex 临时会话、AGY 独立会话的模型选择和最终消息收集。覆盖首条文字仅触发一次、关闭开关、手动改名优先、模型缺失及错误档位。
- [x] macOS Chrome 使用演示数据检查四图与文档卡片、任务提问、三成员并行小队、工具模型页、940 × 620 看板、拖到进行中发送原文和拖动验收。观察侧栏中间宽度和 Agent 指示器中间位置，减少动态效果时侧栏直接切换。
- [x] 读取实际 CLI 模型清单，用 Codex app-server 创建指定模型的临时只读会话并退出，没有发送模型轮次。
- [ ] 尚未以真实模型验证端到端任务交付、AGY 标题生成与原生 WebKit 逐帧动效。
- [x] 本轮已重新构建 Apple Silicon 的 FeatherCode.app，完成本机 ad-hoc 签名并通过 `codesign --verify --deep --strict`。未公证，未替换已安装版本。

## 2027-01-01 图片灯箱切图、即时悬停提示与右侧工具栏

- [x] `bash scripts/health-check.sh` 全部通过：静态零遥测扫描 `PASS`、`pnpm lint` 0 错误、`pnpm test`（18 个文件，116 项，含新增 `tests/viewer-and-inspector.test.tsx` 10 项）全部通过、`pnpm build:mobile` 与 `pnpm build` 通过、`cargo test --manifest-path src-tauri/Cargo.toml`（51 项）及 `cargo check --manifest-path src-tauri-mobile/Cargo.toml` 通过。
- [x] 修复 `src/app/InstantHints.tsx` 在无全局 `PointerEvent` 的 jsdom 环境下触发 `ReferenceError` 的问题，并避免跨位置复测时的坐标残余。
- [x] 单元测试与 macOS 浏览器实测覆盖：多轮回复图片跨轮切换（含跳过用户输入/过程解说/行内代码/未许可外链/重复项及切图重置缩放）、从右侧文件预览放大本会话产物图切图与独立文件隔离、悬停即时提示与移出恢复 `title`、右侧「文件」与「变更」左右分栏折叠不重建预览、固定当前工具及铺满窗口（`⌥⌘F` / `Esc`）、消息时间分级格式化与提问/回答时间展示、外部链接点击及 `capabilities/default.json` 协议白名单校验、文件树与变更列表右键菜单（复制路径/复制相对路径/在访达中打开及远程禁用）、以及移动端项目看板快速加卡与四列切换。
- [x] 本轮已正式构建 Apple Silicon `v0.4.1` `FeatherCode.app`（`15.46 MiB`，内置最新 `dist-mobile/` 移动端前端）与 `FeatherCode_0.4.1_aarch64.dmg`（`9,994,519` 字节，SHA-256 `44019c10c28fb7fe5f39af746355f4e2b577ff870d8eeabbae988072976fc4b9`），`hdiutil verify` 与 `codesign --verify --deep --strict` 全部通过，并已完成本机 `/Applications/FeatherCode.app` 备份（旧版 `0.3.14` 备份至 `~/Library/Caches/FeatherCode/Backups/FeatherCode-0.3.14-20270102-002915.zip`）与原子覆盖安装。
- [x] GitHub Release `v0.4.1`（Latest）与官网全链路发布核验：已推送 `main` 与 `v0.4.1` 标签并上传 DMG，公网流式下载 SHA-256 与本地构建完全一致；GitHub Pages（`https://hou3301-byte.github.io/FeatherCode/`）已自动部署生效并核验版本号、下载链接与 SHA-256。
- [x] iOS TestFlight `0.4.1`（build `17`，Release 配置）归档与上传通过：校验包内内置最新 `dist-mobile/` 静态资源及 `FeatherCode.app.dSYM` / `FeatherCodeActivity.appex.dSYM`，已成功上传至 App Store Connect 处理队列（注：build 16 为排查 `Release`/`release` 大小写时的 debug 归档，已在 App Store Connect 侧使用正式 Release build 17）。
- [x] 排版与 iOS 375px 视觉复核通过：前端 18 个测试文件 117 项全过、Rust 52 项测试全过（新增 `test_parse_and_apply_agy_transcript_timings`）；在 macOS Chrome `375×812` 视口实测验证行内 `.md` 紧凑样式、独立附件卡片、提问/回答时间显示、权限胶囊单行不折行（height 28px）、对称顶栏与两列环境网格。
- [x] AGY 原生实时追加（Steering）与 Mac/iOS 队列双向同步验收：新增 Rust 单测 `test_push_steered_user_message_preserves_live_turn_order` 与 `test_thread_queue_enqueue_promote_pop_and_remove`，更新前端 `tests/steer-fallback.test.tsx` 与 `tests/mobile-workspace.test.tsx` 验证 AGY 双端实时追加/排队及跨端即时回显，全量 `scripts/health-check.sh` 通过（按用户要求未关闭/替换本机运行中的 `/Applications/FeatherCode.app`）。
- [x] 官网/仓库清理与 iOS 锁屏任务卡重构及 `v0.4.2` 打包验收：全局复查零旧参考残留；`bash scripts/health-check.sh` 全部通过（静态零遥测 `PASS`、`pnpm lint` 0 错误、`pnpm test` 18 文件 / 120 项全通过、Rust 单测与移动宿主编译通过）；iOS SDK `swiftc -typecheck`（`FeatherCodeActivity` 扩展与主程序双目标）及 `xcodegen generate` 通过；`bash scripts/package-macos.sh` 产出 `FeatherCode.app`（`15.58 MiB`）与 `FeatherCode_0.4.2_aarch64.dmg`（`10,058,843` 字节，SHA-256 `06092d3b4e69eef1dc0dd5134386d3a8032913ad86b8003fc52792113d058fad`），`codesign --verify --deep --strict` 与 `hdiutil verify` 通过。
- [x] `v0.4.2` 全链路发布核验：已推送 `main`（`292d4c8`）与 `v0.4.2` 标签，发布 GitHub Release `v0.4.2`（Latest）并同步清理 `v0.4.1` Release 说明，公网下载流式 SHA-256 与本地构建完全一致；GitHub Pages 部署成功且线上官网已核验为 `v0.4.2` 与独立 `MIT 开源协议`；iOS TestFlight `0.4.2`（build `18`，`release` 配置）归档含 `FeatherCode.app.dSYM` 与 `FeatherCodeActivity.appex.dSYM`，已成功上传至 App Store Connect 处理队列（`** EXPORT SUCCEEDED **`）。
- [x] `v0.4.3` 桌面冷启动热修复与本机覆盖安装验收：在覆盖安装实测冷启动时捕获并修复 `EnvironmentManager::spawn_queue_dispatcher` 在 Tauri 同步 `setup` 钩子内调用 `tokio::spawn` 引发的 panic（改为 `tauri::async_runtime::spawn` 并新增同步线程回归测试 `test_spawn_queue_dispatcher_works_outside_tokio_context`，Rust 55 项单测全过）；重新构建 `FeatherCode.app`（`15.58 MiB`）与 `FeatherCode_0.4.3_aarch64.dmg`（`10,058,814` 字节，SHA-256 `2fcce28c7243e7a4b4108792b9c0ea258ed8fa3cd4b7eb4503f0e21b67e0e276`），`codesign --verify --deep --strict` 与 `hdiutil verify` 通过；旧版 `0.4.1` 已备份至 `~/Library/Caches/FeatherCode/Backups/FeatherCode-0.4.1-20270102-101205.zip`，原子覆盖 `/Applications/FeatherCode.app` 后真机拉起进程稳定存活（`0.4.3`）。
- [x] `v0.4.4` 后台任务实时日志监控、可预览文件令牌重设计、焕新官网/README 与全链路发布验收：新增后端单测 `test_extract_background_task_meta_and_preserve_command`、`test_tail_task_log_reads_tail_and_blocks_non_log_paths` 及前端单测 `tests/background-task-live-output.test.tsx`（3 项）；全量 `bash scripts/health-check.sh` 通过（前端 19 文件 / 123 项、Rust 57 项全过）；制作并视觉验收 5 张全新 `v0.4.4` 高清展示图及全新官网整页布局；打包 `FeatherCode.app`（`15.63 MiB`）与 `FeatherCode_0.4.4_aarch64.dmg`（`10,081,424` 字节，SHA-256 `2f3635e9ff4bf8422ee62da81f5f3658f3615a4b391a212f342fc10b4328221b`），`codesign --verify --deep --strict` 与 `hdiutil verify` 通过，并已覆盖安装本机 `/Applications/FeatherCode.app` 实测进程存活（`0.4.4`）；GitHub Release `v0.4.4` 公网下载校验一致、焕新官网 Pages 部署上线，iOS TestFlight `0.4.4`（build `19`，`release` 配置，含 `FeatherCode.app.dSYM` 与 `FeatherCodeActivity.appex.dSYM`）已成功上传至 App Store Connect（`** EXPORT SUCCEEDED **`）。
- [x] `v0.4.5` Codex & AGY 子 Agent 实时进度面板与相对路径智能回退定位及全链路发布验收：新增后端单测 `test_map_invoke_subagent_and_parse_subagent_transcript`、`test_resolve_missing_preview_path_finds_nested_subdirectory_file` 与前端单测（子代理卡片实时轮询 + 短相对路径/裸文件名同会话匹配），全量 `bash scripts/health-check.sh` 通过（前端 19 文件 / 125 项、Rust 59 项全过）；打包 `FeatherCode.app`（`15.69 MiB`）与 `FeatherCode_0.4.5_aarch64.dmg`（`10,165,638` 字节，SHA-256 `28d74ae51d24d64cfed4892bea35da109f797b4365286d2824e734714178a204`），`codesign --verify --deep --strict` 与 `hdiutil verify` 通过，并已原子覆盖安装本机 `/Applications/FeatherCode.app` 实测进程存活（`0.4.5`）；GitHub Release `v0.4.5`（Latest）公网流式下载 SHA-256 核验一致、GitHub Pages 官网自动部署生效，iOS TestFlight `0.4.5`（build `20`，`release` 配置，含 `FeatherCode.app.dSYM` 与 `FeatherCodeActivity.appex.dSYM`）已成功上传至 App Store Connect 处理队列（`** EXPORT SUCCEEDED **`）。
