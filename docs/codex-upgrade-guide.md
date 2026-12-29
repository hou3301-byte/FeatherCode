# 官方 Codex 升级与协议维护指南 (docs/codex-upgrade-guide.md)

FeatherCode 不依赖任何第三方客户端（如 T3 Code）的后端或私有协议，仅直接对接官方 `codex app-server` JSON-RPC 2.0 协议。当本机或远程 Linux 虚拟机升级官方 Codex CLI 后，维护者只需按以下最少步骤即可完成兼容性核验与适配更新。

---

## 1. 当前验证基线

- **官方 Codex CLI 版本**：`0.180.0`（在远程 Ubuntu 26.4.0 aarch64 实测）
- **通信传输**：`codex app-server --stdio`（可选官方 `codex app-server proxy` 守护代理模式）
- **协议代际**：App Server V2 JSON-RPC 2.0 over NDJSON

---

## 2. 一键同步新版本官方协议定义

当远程 SSH 主机或本机升级 Codex CLI 后，执行内置同步脚本导出新版本的 TypeScript 绑定与 JSON Schema：

```bash
# 远程 SSH 环境（替换为你的 ~/.ssh/config 主机别名）
bash scripts/sync-codex-protocol.sh ssh <your-ssh-host> ~/.local/bin/codex

# 或本机环境
bash scripts/sync-codex-protocol.sh local "" /opt/homebrew/bin/codex
```

脚本会将最新协议输出到 `docs/codex-protocol-snapshot/`（含 `VERSION.txt`、`ts/`、`schema/`）。

---

## 3. 兼容性检查清单

导出后重点对比以下 4 个核心协议入口文件：

1. `ts/ClientRequest.ts`：检查客户端主动调用的方法名或参数变化（核心关注：`initialize`、`account/read`、`account/rateLimits/read`、`model/list`、`thread/*`、`turn/*`、`mcpServerStatus/list`、`skills/list`、`fs/*`、`fuzzyFileSearch`、`command/exec`、`config/read`）。
2. `ts/ServerNotification.ts`：检查新增或改名的流式推送事件；若新增了重要事件，将其补充进：
   - Rust 已知通知列表：`src-tauri/src/protocol/mod.rs` 中的 `is_known_notification()`
   - 前端归约器：`src/stores/eventReducer.ts` 中的 `reduceAppEvent()`
3. `ts/ServerRequest.ts`：检查审批与用户输入交互回调（`item/commandExecution/requestApproval`、`item/fileChange/requestApproval`、`item/permissions/requestApproval`、`item/tool/requestUserInput`）的响应枚举是否变化；如有变动，同步更新 `src/features/approvals/ApprovalBanner.tsx`。
4. `ts/v2/ThreadItem.ts`：检查新增的 `ThreadItem.type`，同步更新 `src/features/tools/toolAggregator.ts` 即可在对话区自动归组渲染。

---

## 4. 自动降级与防崩溃保障

即使在新版本发布当天尚未更新 FeatherCode，内置兼容性护栏也能保障日常可用：
- **未知通知安全容错**：未识别的 `ServerNotification` 不会引发解析异常，而是记录至脱敏诊断日志供维护者后续查阅。
- **可选能力自动降级**：若旧版/新版 Codex 对某个可选 RPC 返回 `-32601 (Method not found)`（如 `account/rateLimits/read`），能力探测层会将其标记为 `unsupported`，界面友好展示「暂不可用」而不阻断对话主流程。
- **动态模型列表**：模型 ID、显示名、思考强度枚举（`supportedReasoningEfforts`）与速度档位（`serviceTiers`）均实时从 `model/list` 读取，新模型上线后**零代码改动即可直接使用**。

---

## 5. 回归验证命令

完成任何协议适配调整后，运行一键健康检查与回放测试：

```bash
bash scripts/health-check.sh
```

如需构建新的 macOS 安装包：

```bash
pnpm tauri build
```
