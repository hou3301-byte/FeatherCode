#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "=== 1. 构建 FeatherCode.app (Release) ==="
pnpm tauri build --bundles app

APP_PATH="$ROOT/src-tauri/target/release/bundle/macos/FeatherCode.app"
DMG_DIR="$ROOT/src-tauri/target/release/bundle/dmg"
VERSION="$(node -p "require('./src-tauri/tauri.conf.json').version")"
DMG_OUT="$DMG_DIR/FeatherCode_${VERSION}_aarch64.dmg"
STAGE_DIR="$(mktemp -d /tmp/feathercode-dmg-stage.XXXXXX)"

cleanup() {
  rm -rf "$STAGE_DIR"
}
trap cleanup EXIT

# 链接器生成的临时签名不覆盖 .app 资源。仅在未签名或只有链接器签名时补签。
SIGNATURE="$(codesign --display --verbose=2 "$APP_PATH" 2>&1 || true)"
if [[ "$SIGNATURE" == *linker-signed* || "$SIGNATURE" == *"not signed at all"* ]]; then
  codesign --force --sign - "$APP_PATH"
fi
codesign --verify --deep --strict "$APP_PATH"

mkdir -p "$DMG_DIR"
cp -R "$APP_PATH" "$STAGE_DIR/FeatherCode.app"
ln -s /Applications "$STAGE_DIR/Applications"

echo "=== 2. 使用 macOS 原生 hdiutil 生成 DMG ==="
rm -f "$DMG_OUT"
hdiutil create -volname "FeatherCode" -srcfolder "$STAGE_DIR" -ov -format UDZO "$DMG_OUT"

echo "=== 打包完成 ==="
du -sh "$APP_PATH"
ls -lh "$DMG_OUT"
