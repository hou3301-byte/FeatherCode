# 第三方开源组件与上游参考声明 (THIRD_PARTY_NOTICES.md)

FeatherCode 为独立设计开发的个人专属 macOS Codex 桌面客户端，不使用任何第三方项目的商标、Logo、品牌名称或云端身份服务。

## 1. 设计与交互参考项目

### T3 Code (`https://github.com/pingdotgg/t3code`)
- **参考版本**：Release `v0.1.18` (Commit `54edf6af83e72fefa86c2977afdd762b9075101c`)
- **许可证**：MIT License (`Copyright (c) 2026 T3 Tools Inc.`)
- **许可证全文**：见 `third-party-licenses/t3code-MIT-LICENSE.txt`
- **说明**：FeatherCode 在产品三栏工作台布局密度、工具执行日志聚合折叠交互、审批操作语义与协议健壮性策略方面参考了 T3 Code 的开源设计与架构经验，未引入其 Electron/Node 运行时、云端中继、遥测、Clerk 认证或任何私有二进制包。详细清单见 `docs/upstream-components.md` 与 `docs/t3-source-audit.md`。

### OpenAI Codex (`https://github.com/openai/codex`)
- **参考与对接版本**：官方安装版 `codex-cli 0.180.0`
- **许可证**：Apache-2.0
- **说明**：FeatherCode 严格通过用户本机或远程环境中已安装的官方 `codex app-server` 标准 JSON-RPC 2.0 stdio 协议通信，前端与后端类型契约依据官方 CLI 导出的 Schema 定义。

## 2. 核心运行时开源依赖

### Rust / Tauri 生态
- **Tauri 2** (`tauri`, `tauri-plugin-dialog`, `tauri-plugin-notification`, `tauri-plugin-opener`) — MIT / Apache-2.0
- **Tokio** — MIT
- **Serde / serde_json** — MIT / Apache-2.0
- **rusqlite** (含 bundled SQLite) — MIT / Public Domain
- **chrono / uuid / thiserror / regex / dirs / base64** — MIT / Apache-2.0

### 前端生态
- **React 19 / React DOM** — MIT
- **Vite / Tailwind CSS v4** — MIT
- **Radix UI Primitives** (`@radix-ui/react-*`) — MIT
- **Lucide React** — ISC
- **Zustand** — MIT
- **TanStack Virtual** (`@tanstack/react-virtual`) — MIT
- **react-markdown / remark-gfm / remark-math / rehype-katex / katex** — MIT
- **highlight.js** — BSD-3-Clause
- **clsx / tailwind-merge** — MIT
