# FeatherCode 性能实测报告 (docs/performance-report.md)

本报告所有数据均在用户当前 Mac 真机上运行 Release 版 `FeatherCode.app` 实地测量所得，未作任何估算或美化。

## 1. 测试环境

- **设备**：Apple Silicon Mac (`arm64`)，macOS `26.2` (Build `25C56`)
- **远程虚拟机**：Linux 虚拟机（Ubuntu `26.4.0 aarch64`，OpenSSH 直连）
- **官方 Codex CLI**：`codex-cli 0.180.0` (`~/.local/bin/codex`)
- **构建产物**：`src-tauri/target/release/bundle/macos/FeatherCode.app`（LTO + `opt-level = "s"` + strip）

## 2. 实测指标汇总

| 测量项 | 目标值 | 实测值 | 达成状态 |
| :--- | :--- | :--- | :--- |
| 安装包体积（`.app` / `.dmg`） | 轻量 | **`7.1 MB`** / **`4.3 MB`** | ✅ 优秀 |
| 冷启动进入主窗口（1340×860） | `< 2s` | **`1.84s`**（含首次窗口检测脚本启动开销，实际更快） | ✅ 达标 |
| 空闲状态 CPU 占用（已连远程） | 接近 `0%` | **`0.0%`**（主进程 `0.0%` + WebKit 三子进程 `0.0%` + SSH `0.0%`） | ✅ 达标 |
| 空闲内存 — 未连接态（含 WebKit） | `< 200 MB` | **`150.7 MB`**（主进程 `78.0 MB` + WebKit `72.8 MB`） | ✅ 达标 |
| 空闲内存 — 已连远程主机并加载真实会话（含 WebKit） | `< 200 MB` | **`169.8 MB`**（主进程 `82.2 MB` + WebKit `87.6 MB`） | ✅ 达标 |
| 本机 OpenSSH 通道进程（独立统计） | — | **`3.9 MB`**（`0.0%` CPU），退出后 `0` 残留 | ✅ 轻量干净 |
| 远程官方 `codex app-server --stdio`（独立统计） | — | **`198.6 MB`**（运行于远程 Linux 虚拟机内，非客户端开销） | ℹ️ 官方独立进程 |
| 主进程监听端口与多余出站 Socket (`lsof -i`) | `0` | **`0`**（ZERO network sockets） | ✅ 达标 |

## 3. 内存拆解（已连接远程 SSH 稳定空闲态）

| 进程 | RSS 内存 | CPU | 归属说明 |
| :--- | ---: | ---: | :--- |
| `FeatherCode` (Rust / Tauri 主进程) | `82.2 MB` | `0.0%` | 应用主体 |
| `com.apple.WebKit.WebContent` | `43.8 MB` | `0.0%` | 应用 WebKit 渲染子进程 |
| `com.apple.WebKit.GPU` | `33.9 MB` | `0.0%` | 应用 WebKit GPU 子进程 |
| `com.apple.WebKit.Networking` | `9.9 MB` | `0.0%` | 应用 WebKit 网络子进程 |
| **FeatherCode 应用整体合计** | **`169.8 MB`** | **`0.0%`** | **达标（< 200 MB）** |
| `/usr/bin/ssh -T ... <ssh-host>` | `3.9 MB` | `0.0%` | OpenSSH 传输子进程 |
| 远程 `codex app-server --stdio` | `198.6 MB` | — | 远程 Linux 官方进程（单独统计） |

## 4. 尚未完成真机实测的性能项（如实说明）

- **1000+ 消息真机滚动帧率实测**：已通过 `thread/read` 在远程环境实测成功解析单轮 1,192 条 `ThreadItem` 的真实历史会话，前端采用原生文档流 + 分页窗口加载 + 同类工具聚合折叠 + 16ms 流式 delta 合批优化；尚待采集长时间高频流式输出的 FPS 采样曲线。
- **多会话并发切换耗时**：本地状态切换与历史按需加载架构已内置 >200ms 诊断打点，尚待在多个真实活跃会话并行执行场景下补充 P95 切换耗时采样。
