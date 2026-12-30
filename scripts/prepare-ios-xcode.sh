#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT_YML="$ROOT/src-tauri-mobile/gen/apple/project.yml"
BUNDLE_ID="${1:-}"
TEAM_ID="${2:-}"

if [ ! -f "$PROJECT_YML" ]; then
  echo "未找到 $PROJECT_YML，请先执行 pnpm tauri:ios:init" >&2
  exit 1
fi

python3 - "$PROJECT_YML" "$BUNDLE_ID" "$TEAM_ID" <<'PY'
import re, sys
from pathlib import Path

yml_path = Path(sys.argv[1])
bundle_id = sys.argv[2].strip()
team_id = sys.argv[3].strip()
text = yml_path.read_text(encoding="utf-8")

# 1. 重写 preBuildScripts：兼容 `tauri ios build/dev` 以及直接在 Xcode GUI 点击 Archive/Build
new_script = """      - script: |
          set -e
          export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
          TAURI_MOBILE_DIR="$(cd "$SRCROOT/../.." && pwd)"
          REPO_ROOT="$(cd "$TAURI_MOBILE_DIR/.." && pwd)"
          cd "$TAURI_MOBILE_DIR"
          if [ -f "$SRCROOT/.tauri/cli-options-server.json" ]; then
            "$REPO_ROOT/node_modules/.bin/tauri" ios xcode-script -v --platform "${PLATFORM_DISPLAY_NAME:?}" --sdk-root "${SDKROOT:?}" --framework-search-paths "${FRAMEWORK_SEARCH_PATHS:?}" --header-search-paths "${HEADER_SEARCH_PATHS:?}" --gcc-preprocessor-definitions "${GCC_PREPROCESSOR_DEFINITIONS:-}" --configuration "${CONFIGURATION:?}" ${ARCHS:?}
          else
            echo "[FeatherCode] Xcode GUI 独立构建模式：构建移动前端与 Rust iOS 静态库..."
            (cd "$REPO_ROOT" && pnpm build:mobile)
            rm -rf "$SRCROOT/assets"
            mkdir -p "$SRCROOT/assets"
            cp -R "$REPO_ROOT/dist-mobile/." "$SRCROOT/assets/"
            TARGET_TRIPLE="aarch64-apple-ios"
            if echo "${PLATFORM_NAME:-iphoneos}" | grep -qi simulator; then
              TARGET_TRIPLE="aarch64-apple-ios-sim"
            fi
            CONF_LOWER="$(echo "${CONFIGURATION:-release}" | tr '[:upper:]' '[:lower:]')"
            if [ "$CONF_LOWER" = "release" ]; then
              cargo build --manifest-path "$TAURI_MOBILE_DIR/Cargo.toml" --target "$TARGET_TRIPLE" --release
              LIB_SRC="$TAURI_MOBILE_DIR/target/$TARGET_TRIPLE/release/libfeathercode_mobile_lib.a"
            else
              cargo build --manifest-path "$TAURI_MOBILE_DIR/Cargo.toml" --target "$TARGET_TRIPLE"
              LIB_SRC="$TAURI_MOBILE_DIR/target/$TARGET_TRIPLE/debug/libfeathercode_mobile_lib.a"
            fi
            mkdir -p "$SRCROOT/Externals/arm64/${CONFIGURATION:?}"
            cp -f "$LIB_SRC" "$SRCROOT/Externals/arm64/${CONFIGURATION:?}/libapp.a"
          fi
        name: Build Rust Code"""

text, replaced = re.subn(
    r"      - script: \|[\s\S]*?        name: Build Rust Code",
    new_script,
    text,
    count=1,
)
if replaced == 0:
    raise SystemExit("未找到 Build Rust Code 脚本段")

# 2. 补充 App Store / TestFlight 必备 Info.plist 声明（相机扫码、局域网、出口合规）
if "NSCameraUsageDescription" not in text:
    text = re.sub(
        r'(        CFBundleVersion: [^\n]+)',
        '        CFBundleVersion: "1"\n        CFBundleDisplayName: FeatherCode\n        ITSAppUsesNonExemptEncryption: false\n        NSCameraUsageDescription: 用于扫描 Mac 版 FeatherCode 生成的配对二维码，以建立端到端加密连接。\n        NSLocalNetworkUsageDescription: 用于在局域网内直连您 Mac 上运行的 FeatherCode 伴侣网关。',
        text,
        count=1,
    )

# 3. 若传入 Bundle ID，同步替换
if bundle_id:
    text = re.sub(r'(?m)^  bundleIdPrefix: .*$', f'  bundleIdPrefix: {bundle_id}', text)
    text = re.sub(r'(?m)^      PRODUCT_BUNDLE_IDENTIFIER: .*$', f'      PRODUCT_BUNDLE_IDENTIFIER: {bundle_id}', text)

# 4. 若传入 Team ID，同步开启自动签名
if team_id:
    if "DEVELOPMENT_TEAM:" in text:
        text = re.sub(r'(?m)^      DEVELOPMENT_TEAM: .*$', f'      DEVELOPMENT_TEAM: {team_id}', text)
    else:
        text = text.replace(
            "      PRODUCT_NAME: FeatherCode\n",
            f"      PRODUCT_NAME: FeatherCode\n      DEVELOPMENT_TEAM: {team_id}\n      CODE_SIGN_STYLE: Automatic\n",
            1,
        )
elif "CODE_SIGN_STYLE:" not in text:
    text = text.replace(
        "      PRODUCT_NAME: FeatherCode\n",
        "      PRODUCT_NAME: FeatherCode\n      CODE_SIGN_STYLE: Automatic\n",
        1,
    )

yml_path.write_text(text, encoding="utf-8")
print("project.yml updated successfully")
PY

cd "$ROOT/src-tauri-mobile/gen/apple"
xcodegen generate

# 确保所有提交 App Store 的 iOS AppIcon 均为无 Alpha 通道的 PNG24（防止 ITMS-90717 拒收）
if command -v magick >/dev/null 2>&1; then
  for f in "$ROOT"/src-tauri-mobile/gen/apple/Assets.xcassets/AppIcon.appiconset/*.png; do
    [ -f "$f" ] && magick "$f" -background "#1E1D1A" -alpha remove -alpha off PNG24:"$f"
  done
fi

echo "Xcode project regenerated at $ROOT/src-tauri-mobile/gen/apple/feathercode-mobile.xcodeproj"
