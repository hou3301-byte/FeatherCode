# FeatherCode 工程协作规范 (AGENTS.md)

本文档为跨会话、跨 Agent 协作的唯一工程指南，新接手的 Agent 请先阅读本文件与 `docs/PROGRESS.md`。

## 1. 项目定位与原则

- **产品名称**：FeatherCode（个人专属的轻量级 macOS Codex 桌面客户端）
- **默认展示语言**：简体中文（专业术语如 `Diff`、`MCP`、`Skills`、`SSH`、`Worktree`、`Token` 等可保留英文）
- **核心架构**：Tauri 2 + Rust (Tokio / Serde / SQLite) + React 19 + TypeScript + Vite + Tailwind CSS v4 + Zustand
- **通信核心**：官方 `codex app-server` JSON-RPC 2.0 over stdio（本地子进程 / 远程系统 OpenSSH `ssh -T` stdio，可选官方 `daemon`/`proxy` 持久化模式）
- **零遥测、零多余模型消耗、零凭证接触**：
  - 禁止任何遥测/埋点/错误上报/云端中继/隐式自动更新。
  - 禁止读取、解析、复制或上传 `~/.codex/auth.json`、SSH 私钥、浏览器 Cookie 或其他工具凭证。
  - 禁止引入额外 AI Agent 调用（自动生成标题/总结/翻译/路由等），严禁篡改用户 Prompt。
  - 严格隔离不同环境（本地 / 各 SSH 远程环境）的会话、路径与缓存。

## 2. 目录结构约定

```text
FeatherCode/
├── src/                      # React + TypeScript 前端
│   ├── app/                  # 应用外壳、三栏工作台布局、全局快捷键与命令面板
│   ├── components/           # 通用基础 UI 组件（Radix/原生风格、Markdown、Diff）
│   ├── features/             # 业务域模块（chat, sessions, workspace, models, usage, approvals, tools, diff, settings, git, mcp, terminal）
│   ├── hooks/                # 通用 Hooks（IME、自动滚动、快捷键等）
│   ├── stores/               # Zustand 状态管理（按环境隔离）
│   ├── services/             # Tauri IPC 调用封装与事件订阅
│   ├── styles/               # Tailwind v4 主题令牌与排版样式
│   ├── i18n/                 # 简体中文文案集中管理
│   └── types/                # 前端领域类型与 Codex 协议适配类型
├── src-tauri/                # Rust 后端与 Tauri 2 配置
│   ├── src/
│   │   ├── commands/         # Tauri Commands（最小暴露面）
│   │   ├── codex/            # Codex 能力发现、会话服务、事件归约
│   │   ├── protocol/         # JSON-RPC 2.0 与官方 App Server 协议适配层
│   │   ├── transport/        # 本地 stdio / SSH stdio / daemon proxy 传输层
│   │   ├── ssh/              # ~/.ssh/config 解析、参数安全校验、环境与 PATH 探测
│   │   ├── workspace/        # 工作目录与路径安全校验
│   │   ├── git/              # 只读/安全 Git 状态与变更归属区分
│   │   ├── storage/          # SQLite 本地 UI 元数据与偏好设置
│   │   ├── security/         # 参数白名单校验、日志脱敏、敏感字段过滤
│   │   └── diagnostics/      # 脱敏诊断日志与健康检查
│   └── capabilities/         # Tauri 2 最小化权限配置
├── tests/                    # 协议契约测试、事件回放测试、安全测试
├── scripts/                  # 协议更新脚本、健康检查、打包脚本
├── docs/                     # 架构、决策、进度、审计、验收与升级指南
├── third-party-licenses/     # 第三方许可证全文
├── THIRD_PARTY_NOTICES.md    # 第三方开源组件与上游参考声明
└── README.md
```

## 3. 统一开发命令

```bash
pnpm install          # 安装前端依赖
pnpm dev              # 启动 Vite 前端开发服务器
pnpm test             # 运行前端单元测试、协议契约与事件回放测试
pnpm lint             # 运行 TypeScript 类型检查与 ESLint 静态检查
pnpm build            # 构建前端生产包
pnpm tauri dev        # 启动完整 macOS Tauri 2 开发应用
pnpm tauri build      # 构建 macOS .app / .dmg 安装包
cargo test --manifest-path src-tauri/Cargo.toml   # 运行 Rust 后端单元测试
```

## 4. 编码与安全铁律

1. **禁止命令拼接**：任何本地或 SSH 进程调用一律使用 `Command::arg(...)` 参数数组，绝不将用户输入拼接为 Shell 字符串；SSH 严禁关闭 `StrictHostKeyChecking`。
2. **协议事实依据**：禁止凭经验编造 Codex RPC 方法、模型名、推理强度或额度；所有模型、权限、额度必须以官方 `codex app-server` 实时返回为准，未知事件安全忽略并记录脱敏诊断日志。
3. **审批与回滚安全**：审批请求严格透传官方决策语义，绝不默认自动批准；Git 回滚必须先验证修改归属，严禁执行 `git reset --hard` 或 `git checkout .`。
4. **中文输入法兼容**：所有输入框必须检查 `isComposing` / `keyCode === 229`，IME 组合输入期间回车绝不触发发送。
5. **变更追踪**：每完成一个阶段或重要决策，同步更新 `docs/PROGRESS.md`、`docs/DECISIONS.md` 与 `docs/ACCEPTANCE.md`。
