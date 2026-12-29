# FeatherCode 架构决策记录 (DECISIONS.md)

## ADR-001：采用 Tauri 2 + Rust 后端，完全替代 Electron 与常驻 Node 后端
- **日期**：2026-12-29
- **决定**：使用 Tauri 2（macOS 原生 WebKit）+ Rust 后端直接管理子进程、SSH 通道、JSON-RPC 协议与本地 SQLite 存储。
- **理由**：相比 Electron 打包 Chromium + Node 运行时动辄 400MB+ 内存占用，Tauri 2 可将空闲整体内存控制在 200MB 以内目标，同时消除常驻本地 HTTP/WS 端口带来的安全暴露面。

## ADR-002：严格以官方 `codex app-server` v2 JSON-RPC stdio 协议作为唯一事实源
- **日期**：2026-12-29
- **决定**：基于远程 Linux 环境实测的 `codex-cli 0.180.0` 官方 `generate-ts` / `generate-json-schema` 产物构建 `src-tauri/src/protocol/` 适配层，不依赖 ACP、不解析终端 ANSI 输出、不逆向官方私有桌面接口。
- **验证事实**：实测 `codex 0.180.0` 原生提供 `account/rateLimits/read`、`model/list`（9 个动态模型与真实 `supportedReasoningEfforts`）、`thread/*`、`turn/*`、`turn/diff/updated`、`turn/plan/updated`、`mcpServerStatus/list`、`skills/list`、`fs/*`、`fuzzyFileSearch`、`command/exec`。

## ADR-003：SSH 远程连接采用系统 OpenSSH `ssh -T` + 非交互多路径探测 + 可选官方 Daemon Proxy
- **日期**：2026-12-29
- **决定**：通过系统 `/usr/bin/ssh` 复用 `~/.ssh/config`、SSH Key 与 SSH Agent，绝不关闭 Host Key 校验，绝不将用户输入拼接为 Shell 字符串。
- **实测依据**：远程 Linux 非交互 SSH 默认 PATH 通常不含 `~/.local/bin`，而 `codex` 常安装于 `~/.local/bin/codex`。因此连接探测阶段自动检查常见用户路径（`$HOME/.local/bin`、`~/.cargo/bin`、`/opt/homebrew/bin`、`/usr/local/bin` 等）并允许用户显式指定自定义二进制路径。
- **持久化策略**：默认直连 `codex app-server --stdio`（明确告知用户 SSH 断开将导致直连进程退出）；同时发现 0.180.0 原生支持 `codex app-server daemon` 与 `codex app-server proxy`，提供可选的“持久化守护模式”供用户主动启用，绝不虚假承诺直连断网不断任务。

## ADR-004：T3 Code 采用“审计后白名单参考/提取”，零运行时依赖
- **日期**：2026-12-29
- **决定**：在独立临时目录获取 T3 Code 稳定版本 `v0.1.18`（MIT License）进行全量只读审计（详见 `docs/t3-source-audit.md`），严禁执行上游任何脚本，严禁 Fork 其 Electron/Node/Effect 后端与云端/遥测逻辑；仅参考或白名单摘取极少量无副作用纯 UI 工具算法并规范保留 MIT 版权声明。

## ADR-005：Diff 查看器选用轻量原生 React + 语法高亮方案（替代重型 Monaco）
- **日期**：2026-12-29
- **决定**：Diff 审查与文件预览优先实现基于标准 Unified Diff 解析器 + 轻量行级高亮/虚拟滚动的双视图（Unified & Side-by-Side），按需加载大文件与忽略空白开关，避免引入 50MB+ 内存开销的 Monaco 编辑器。

## ADR-006：严禁客户端发起任何额外模型调用
- **日期**：2026-12-29
- **决定**：所有会话标题默认使用官方 `thread.name` 或截取首条消息前 40 字，绝不调用模型生成标题/摘要/翻译/意图分类；不注入任何隐藏系统提示词。
