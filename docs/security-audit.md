# FeatherCode 安全与隐私审计报告 (docs/security-audit.md)

- **审计日期**：`2026-12-29`
- **审计范围**：FeatherCode 全部前端源码（`src/`）、Rust 后端源码（`src-tauri/src/`）、Tauri 权限与安全配置（`src-tauri/tauri.conf.json`、`src-tauri/capabilities/default.json`）、前后端依赖树（`package.json`、`pnpm-lock.yaml`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`）、构建脚本（`scripts/`）及运行时网络行为。

---

## 1. 零遥测与外部网络请求审计

| 检查项 | 审计结论 | 验证依据 |
| :--- | :--- | :--- |
| 第三方统计与错误上报 SDK（PostHog / Axiom / Sentry / GA） | ✅ **完全不存在** | `scripts/health-check.sh` 静态扫描与 `package.json` / `Cargo.toml` 依赖树核查通过，无任何分析/埋点/追踪依赖。 |
| 第三方身份体系 / 云中继（Clerk / T3 Connect / 代理服务） | ✅ **完全不存在** | 无 `@clerk/*`、无 `ingest.t3.codes`、无任何自有云端点或外部配置拉取。 |
| 隐式自动更新 / 动态代码下载 | ✅ **完全不存在** | 未集成 `tauri-plugin-updater` 或远程脚本下载，不存在 `curl \| bash` 或远程二进制拉取逻辑。 |
| 本地/公网端口监听 | ✅ **零端口监听** | Rust 后端纯 stdio 通信，不启动 HTTP/WebSocket 服务器，不监听任何本地或公网 TCP 端口（生产构建无 Vite dev server）。 |
| 出站网络边界说明 | ✅ **边界清晰** | FeatherCode 客户端本体不主动发起任何互联网 HTTP/HTTPS 请求；官方 `codex app-server` 自身的模型推理连接与用户自行配置的 MCP 服务网络行为由官方 Codex CLI 独立管理，本客户端不拦截、不中继、不代理。 |

---

## 2. 认证凭证与隐私隔离审计

| 检查项 | 审计结论 | 验证依据 |
| :--- | :--- | :--- |
| `~/.codex/auth.json` 读取检查 | ✅ **零访问 + 硬拦截** | `src-tauri/src/security/mod.rs` 中的 `is_forbidden_credential_path` 明确拦截 `/.codex/auth.json`、`/.ssh/id_`、`/.claude/.credentials`、浏览器 `cookies.sqlite`/`login data` 等敏感路径。 |
| 账号信息展示 | ✅ **仅使用官方公开协议 + 脱敏** | 仅通过官方 `account/read` 获取账号类型与工作空间，Rust 侧 `sanitize_account_payload` 在推给前端前移除 `email`/`accessToken`/`refreshToken`/`idToken`/`apiKey` 并生成 `emailMasked`（如 `al***@example.com`）。 |
| 多环境/多账号隔离 | ✅ **严格按 `envId` 隔离** | Rust `EnvironmentManager` 按 `env_id` 独立维护进程与运行时；SQLite 按 `env_id` 分区存储项目与 UI 元数据；前端 Zustand Store 与 `eventReducer` 严格校对 `event.envId === state.envId`（已由单元测试覆盖）。 |
| 本地存储内容 | ✅ **最小化 UI 元数据** | 本地 SQLite（`app_data_dir/feathercode.db`）仅存环境配置（不含密码/密钥）、项目目录、会话置顶/未读/草稿与界面偏好，不持久化模型 Token 或完整对话副本。 |
| 不篡改用户其他工具配置 | ✅ **完全遵守** | 绝不写入或修改 `~/.codex/config.toml`、`~/.codex/auth.json`、`~/.ssh/config` 或用户任何业务仓库。 |

---

## 3. Tauri 2 安全边界、CSP 与 IPC 审计

- **严格 CSP（`src-tauri/tauri.conf.json`）**：
  ```text
  default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:; font-src 'self' data:;
  connect-src 'self' ipc: http://ipc.localhost;
  object-src 'none'; base-uri 'self'; frame-ancestors 'none'
  ```
  - 彻底阻断远程脚本、外部 iframe、外部 XHR/fetch 与外链追踪像素图片加载。
- **最小化 Capabilities（`src-tauri/capabilities/default.json`）**：
  - 仅授予窗口管理、原生目录/保存对话框、原生通知与 `opener:allow-open-url`。
  - **未引入** `tauri-plugin-shell`，**未向前端暴露** `tauri-plugin-fs` 任意文件读写权限。
- **IPC 暴露面最小化（`src-tauri/src/commands/mod.rs`）**：
  - 所有前后端交互均为显式白名单业务 Command，未暴露任意原始 shell 执行接口或无校验文件读取接口。
  - 文件树与文件预览强制经 `ensure_within_workspace` 做词法路径规范化与工作区越界校验（单元测试已验证拦截 `../../etc/passwd` 与 `~/.codex/auth.json`）。

---

## 4. SSH 进程与命令注入防护审计

- **严格保留 Host Key 校验**：`src-tauri/src/ssh/mod.rs` 构造的 OpenSSH 参数为 `["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3"]`，绝不包含 `StrictHostKeyChecking=no` 或 `UserKnownHostsFile=/dev/null`（由 `test_build_ssh_base_args_never_disables_host_key_checking` 单元测试守护）。
- **零 Shell 拼接**：
  - `validate_ssh_host` 白名单仅允许 `[A-Za-z0-9._-:]` 且禁止以 `-` 开头（防止 `-oProxyCommand=...` 选项注入）。
  - `validate_codex_binary_path` 仅允许 `codex` 或无 `..` 与 Shell 元字符的绝对路径。
  - 所有远程探测脚本为编译期固定常量，可选路径作为 `$1` 位置参数传入；所有 Git 与内置终端命令均以 `argv` 数组提交至官方 `command/exec` 沙箱执行。

---

## 5. Markdown XSS 与日志脱敏审计

- **Markdown 渲染（`src/components/MarkdownRenderer.tsx`）**：
  - 未启用 `rehype-raw`，原始 `<script>` 等 HTML 标签不会被解析执行。
  - `isSafeHref` 显式拒绝 `javascript:` 与 `data:` 协议链接。
  - `img` 组件默认阻止所有 `http://`/`https://` 外部追踪图片并展示中文拦截提示（由 `tests/markdown-security.test.tsx` 验证）。
- **诊断日志脱敏（`src-tauri/src/security/mod.rs`）**：
  - `redact_sensitive` 自动对 `Bearer ...`、`sk-...`、JWT (`eyJ...`)、JSON 敏感字段 (`access_token`/`refresh_token`/`api_key`/`password`/`cookie`) 与明文邮箱执行脱敏后再写入内存诊断缓冲（由 `test_redact_sensitive` 单元测试验证）。

---

## 6. 依赖供应链与许可证合规审计

- `pnpm-workspace.yaml` 仅显式授权 `esbuild` 一个依赖执行构建脚本（`onlyBuiltDependencies: [esbuild]`），其余所有 npm 包均禁止静默运行 `postinstall`。
- 已建立 `THIRD_PARTY_NOTICES.md`、`third-party-licenses/t3code-MIT-LICENSE.txt`、`docs/upstream-components.md` 与 `docs/t3-source-audit.md`，完整履行上游 MIT 及三方开源许可证声明义务。
