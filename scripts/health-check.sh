#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "=== 1. 静态隐私与零遥测检查 ==="
if grep -rnE "posthog|sentry\.io|ingest\.t3\.codes|@clerk/|api\.axiom\.co|google-analytics|StrictHostKeyChecking=no" src src-tauri/src extensions/chatgpt package.json src-tauri/Cargo.toml | grep -v "assert!"; then
  echo "[FAIL] 发现违禁遥测或弱安全配置！"
  exit 1
else
  echo "[PASS] 未发现任何遥测 SDK、第三方身份中继或禁用 SSH HostKey 校验代码"
fi

echo "=== 2. 前端类型与 ESLint 检查 ==="
pnpm lint

echo "=== 3. 前端单元测试（协议回放 / Diff 归属 / Markdown XSS / IME） ==="
pnpm test

echo "=== 4. 移动端产物与 Rust 后端单元测试（安全 / SSH / 协议 / 脱敏 / Git） ==="
pnpm build:mobile
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri-mobile/Cargo.toml

echo "=== 5. 前端生产构建检查 ==="
pnpm build

echo "=== 全部健康检查通过 ==="
