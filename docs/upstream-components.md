# 上游组件参考与复用记录 (docs/upstream-components.md)

本文档记录 FeatherCode 对上游开源项目 T3 Code (`v0.1.18`, Commit `54edf6af83e72fefa86c2977afdd762b9075101c`, MIT License) 的源码审查结论与复用边界。

## 总体策略

经 `docs/t3-source-audit.md` 全量静态审计，T3 Code 前端组件高度耦合 `gt-react`（商业翻译编译器）、`@effect/atom-react`、`@t3tools/contracts` 多环境抽象及私有 tarball `@pierre/words`，其桌面端与后端绑定 Electron + 常驻 Node 服务 + Clerk + T3 Connect Relay。

因此，FeatherCode 遵循**最小依赖、零运行时污染、原生 Tauri 2 + Rust 重构**原则：
- **直接复制上游代码文件数**：`0`（无任何带历史包袱或隐含依赖的文件直接拷入）。
- **设计模式与交互算法参考（以 FeatherCode 原生 TypeScript / Rust 独立重写）**：

| FeatherCode 模块 | 参考的 T3 Code 源文件 (`v0.1.18`) | 借鉴要点 | 修改与独立实现说明 |
| :--- | :--- | :--- | :--- |
| `src/features/tools/toolAggregator.ts` | `packages/client-runtime/src/work-log/runFolds.ts`, `commandLabel.ts` | 同类工具调用（读取文件/搜索/执行命令/修改文件）连续归组与摘要计数，旧轮次默认折叠、活跃轮次自动展开。 | 去除 `gt-i18n` 与 `OrchestrationV2` 依赖，直接基于官方 `codex 0.180.0` `ThreadItem` 与 `CommandAction` 纯 TypeScript 实现。 |
| `src/features/approvals/ApprovalBanner.tsx` | `apps/web/src/components/chat/TimelinePendingApprovalRow.tsx` | 区分命令审批、文件修改审批、权限申请与用户输入请求，清晰呈现命令内容、工作目录与单次/会话级/拒绝按钮语义。 | 使用 FeatherCode 原生中文文案与官方 `CommandExecutionApprovalDecision` / `FileChangeApprovalDecision` 协议枚举。 |
| `src/features/diff/diffParser.ts` & `DiffPanel.tsx` | `apps/web/src/components/diffs/StyledDiffCodeView.tsx` | Unified / Side-by-Side 切换、单文件与多文件导航、忽略空白、大文件防卡死按需展示。 | 独立实现纯前端轻量 Diff 解析与渲染器，不引入 `@pierre/diffs` beta 补丁与重型 Web Worker 池，大幅降低 WebKit 内存占用。 |
| `src-tauri/src/protocol/mod.rs` | `packages/effect-codex-app-server/src/protocol.ts` | JSON-RPC NDJSON 双向请求/响应映射、未知通知容错降级、非 JSON 杂散行容忍与子进程退出 stderr 诊断摘要。 | 使用 Rust + Tokio 独立实现，并原生支持本地 stdio、SSH stdio 与官方 `daemon`/`proxy` 传输。 |
| `src/app/WorkbenchLayout.tsx` | `apps/web/src/components/Sidebar.tsx` | 三栏可调宽度与折叠工作台、按项目分组会话与运行态/待审批角标。 | 结合原生 macOS Overlay 标题栏与轻量 Monochrome 视觉语言独立实现。 |

## 明确排除的上游模块（绝不引入）
- `apps/server/src/telemetry/*`（`ingest.t3.codes` 上报）
- `@clerk/*` 与 `apps/desktop/src/app/DesktopClerk.ts`
- `infra/relay/*`、`apps/server/src/cloud/*`、`apps/server/src/relay/*`
- `apps/desktop/src/updates/*` 与 `VendorCliInstallation.ts`（`curl | bash` 远端脚本执行）
- `apps/desktop/src/preview/BrowserImport/*` 与 `native/browser-secret/*`（浏览器 Cookie 读取）
- `gt-react` 与 `apps/web/deps/pierre-words-*.tgz`
