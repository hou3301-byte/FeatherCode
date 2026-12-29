#!/usr/bin/env bash
set -euo pipefail

# FeatherCode 协议同步与版本检查脚本
# 用法：
#   本地：bash scripts/sync-codex-protocol.sh local
#   远程：bash scripts/sync-codex-protocol.sh ssh my-dev-host ~/.local/bin/codex

MODE="${1:-local}"
TARGET="${2:-my-dev-host}"
CODEX_BIN="${3:-codex}"
OUT_DIR="$(cd "$(dirname "$0")/.." && pwd)/docs/codex-protocol-snapshot"

mkdir -p "$OUT_DIR/ts" "$OUT_DIR/schema"

if [ "$MODE" = "local" ]; then
  VERSION=$("$CODEX_BIN" --version)
  echo "本机 Codex 版本: $VERSION"
  "$CODEX_BIN" app-server generate-ts --out "$OUT_DIR/ts"
  "$CODEX_BIN" app-server generate-json-schema --out "$OUT_DIR/schema"
else
  VERSION=$(ssh -o BatchMode=yes -T "$TARGET" "$CODEX_BIN --version")
  echo "远程 ($TARGET) Codex 版本: $VERSION"
  ssh -o BatchMode=yes -T "$TARGET" "rm -rf /tmp/fc-proto-sync && mkdir -p /tmp/fc-proto-sync/ts /tmp/fc-proto-sync/schema && '$CODEX_BIN' app-server generate-ts --out /tmp/fc-proto-sync/ts && '$CODEX_BIN' app-server generate-json-schema --out /tmp/fc-proto-sync/schema"
  ssh -o BatchMode=yes -T "$TARGET" "tar -C /tmp/fc-proto-sync -cf - ." | tar -C "$OUT_DIR" -xf -
  ssh -o BatchMode=yes -T "$TARGET" "rm -rf /tmp/fc-proto-sync"
fi

echo "$VERSION" > "$OUT_DIR/VERSION.txt"
echo "协议定义已导出到: $OUT_DIR"
echo "下一步：对比 ClientRequest.ts / ServerNotification.ts / ServerRequest.ts 变更并运行 pnpm test && pnpm test:rust"
