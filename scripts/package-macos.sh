#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "=== 1. 构建 FeatherCode.app (Release) ==="
pnpm tauri build --bundles app

APP_PATH="$ROOT/src-tauri/target/release/bundle/macos/FeatherCode.app"
DMG_DIR="$ROOT/src-tauri/target/release/bundle/dmg"
DMG_OUT="$DMG_DIR/FeatherCode_0.2.0_aarch64.dmg"
STAGE_DIR="$(mktemp -d /tmp/feathercode-dmg-stage.XXXXXX)"

cleanup() {
  rm -rf "$STAGE_DIR"
}
trap cleanup EXIT

mkdir -p "$DMG_DIR"
cp -R "$APP_PATH" "$STAGE_DIR/FeatherCode.app"
ln -s /Applications "$STAGE_DIR/Applications"

echo "=== 2. 使用 macOS 原生 hdiutil 生成 DMG ==="
rm -f "$DMG_OUT"
hdiutil create -volname "FeatherCode" -srcfolder "$STAGE_DIR" -ov -format UDZO "$DMG_OUT"

echo "=== 打包完成 ==="
du -sh "$APP_PATH"
ls -lh "$DMG_OUT"
