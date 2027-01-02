#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT_YML="$ROOT/src-tauri-mobile/gen/apple/project.yml"
BUNDLE_ID="${1:-}"
TEAM_ID="${2:-}"
BUILD_NUMBER="${3:-}"

if [ ! -f "$PROJECT_YML" ]; then
  echo "未找到 $PROJECT_YML，请先执行 pnpm tauri:ios:init" >&2
  exit 1
fi

python3 - "$PROJECT_YML" "$BUNDLE_ID" "$TEAM_ID" "$BUILD_NUMBER" <<'PY'
import re, sys
from pathlib import Path

yml_path = Path(sys.argv[1])
bundle_id = sys.argv[2].strip()
team_id = sys.argv[3].strip()
build_number = sys.argv[4].strip()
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
              export TAURI_CONFIG='{"build":{"devUrl":null}}'
              cargo build --manifest-path "$TAURI_MOBILE_DIR/Cargo.toml" --target "$TARGET_TRIPLE" --release --features tauri/custom-protocol
              LIB_SRC="$TAURI_MOBILE_DIR/target/$TARGET_TRIPLE/release/libfeathercode_mobile_lib.a"
            else
              cargo build --manifest-path "$TAURI_MOBILE_DIR/Cargo.toml" --target "$TARGET_TRIPLE" --features tauri/custom-protocol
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

# 5. 自动从 src-tauri-mobile/tauri.conf.json 同步 CFBundleShortVersionString
import json
conf_path = yml_path.parents[2] / "tauri.conf.json"
if conf_path.exists():
    config = json.loads(conf_path.read_text(encoding="utf-8"))
    app_ver = config.get("version")
    build_number = build_number or config.get("bundle", {}).get("iOS", {}).get("bundleVersion")
    if app_ver:
        text = re.sub(
            r'(?m)^        CFBundleShortVersionString: .*$',
            f'        CFBundleShortVersionString: "{app_ver}"',
            text,
        )

# 6. 若传入 Build Number，同步替换 CFBundleVersion
if build_number:
    text = re.sub(r'(?m)^        CFBundleVersion: .*$', f'        CFBundleVersion: "{build_number}"', text)

# 7. 生成 WidgetKit 扩展，主程序与扩展共享状态类型。生成目录可随时重建。
marker = "  # FeatherCode Live Activity"
text = text.split(marker)[0].rstrip()
if "NSSupportsLiveActivities:" not in text:
    text = text.replace("        LSRequiresIPhoneOS: true", "        LSRequiresIPhoneOS: true\n        NSSupportsLiveActivities: true")
if "CFBundleURLTypes:" not in text:
    text = text.replace(
        "        NSSupportsLiveActivities: true",
        """        NSSupportsLiveActivities: true
        CFBundleURLTypes:
          - CFBundleURLName: xyz.335210.feathercode
            CFBundleURLSchemes:
              - feathercode""",
        1,
    )
text = re.sub(r"(?m)^      - path: \.\./\.\./ios/Task(?:Attributes|Activity|Push)\.swift\n", "", text)
text = text.replace("      - path: Assets.xcassets", """      - path: ../../ios/TaskAttributes.swift
      - path: ../../ios/TaskActivity.swift
      - path: ../../ios/TaskPush.swift
      - path: Assets.xcassets""", 1)
if "      - target: FeatherCodeActivity" not in text:
    text = text.replace("    dependencies:", """    dependencies:
      - target: FeatherCodeActivity
        embed: true""", 1)
if "        SWIFT_VERSION:" not in text:
    text = text.replace("        ENABLE_BITCODE:", '        SWIFT_VERSION: "5.0"\n        ENABLE_BITCODE:', 1)
def value(key):
    return re.search(rf'(?m)^ +{key}: *([^\n]+)', text).group(1).strip().strip('"')

text += f"""
{marker}
  FeatherCodeActivity:
    type: app-extension
    platform: iOS
    deploymentTarget: "16.2"
    sources:
      - path: ../../ios/TaskAttributes.swift
      - path: ../../ios/TaskWidget.swift
    settings:
      groups: [app]
      base:
        PRODUCT_NAME: FeatherCodeActivity
        PRODUCT_BUNDLE_IDENTIFIER: {value("PRODUCT_BUNDLE_IDENTIFIER")}.activity
        SWIFT_VERSION: "5.0"
        SKIP_INSTALL: YES
        APPLICATION_EXTENSION_API_ONLY: YES
    info:
      path: FeatherCodeActivity/Info.plist
      properties:
        CFBundleDisplayName: FeatherCode
        CFBundleShortVersionString: "{value("CFBundleShortVersionString")}"
        CFBundleVersion: "{value("CFBundleVersion")}"
        NSExtension:
          NSExtensionPointIdentifier: com.apple.widgetkit-extension
"""
main = yml_path.parent / "Sources" / "feathercode-mobile" / "main.mm"
source = main.read_text()
source = source.replace(
    "extern \"C\" void fc_update_activity(int32_t, int32_t, int32_t, int64_t);",
    "extern \"C\" void fc_update_activity(const char *);",
)
if "fc_register_activity_handler" not in source:
    if "ffi::start_app();" not in source:
        raise SystemExit("未找到 Tauri iOS 入口")
    source = """#include <stdint.h>
extern "C" void fc_update_activity(const char *);
extern "C" void fc_register_activity_handler(decltype(&fc_update_activity));

""" + source.replace("ffi::start_app();", "fc_register_activity_handler(fc_update_activity);\n    ffi::start_app();")
    main.write_text(source)
else:
    main.write_text(source)

if "fc_register_push_handler" not in source:
    source = """#include <stdint.h>
extern "C" void fc_push_control(int32_t);
extern "C" void fc_register_push_handler(decltype(&fc_push_control));
""" + source.replace("ffi::start_app();", "fc_register_push_handler(fc_push_control);\n    ffi::start_app();")
    main.write_text(source)
import os
text = text.replace("      properties:\n        aps-environment: development\n", "")
if os.environ.get("FC_APNS") == "1":
    text = re.sub(r"(?m)^(      path: .*\.entitlements)$", r"\1\n      properties:\n        aps-environment: development", text,count=1)
yml_path.write_text(text, encoding="utf-8")
print("project.yml updated successfully")
PY

cd "$ROOT/src-tauri-mobile/gen/apple"
xcodegen generate

# 从 src-tauri-mobile/icons/icon.png 按 Contents.json 精确覆盖全部 iOS AppIcon（无 Alpha 通道 PNG24，彻底替换 Tauri 默认占位图标）
APPICON_DIR="$ROOT/src-tauri-mobile/gen/apple/Assets.xcassets/AppIcon.appiconset"
SRC_ICON="$ROOT/src-tauri-mobile/icons/icon.png"
if [ -f "$SRC_ICON" ] && [ -f "$APPICON_DIR/Contents.json" ] && command -v magick >/dev/null 2>&1; then
  python3 - "$APPICON_DIR" "$SRC_ICON" <<'PY'
import json, subprocess, sys
from pathlib import Path

icon_dir = Path(sys.argv[1])
src_icon = Path(sys.argv[2])
data = json.loads((icon_dir / "Contents.json").read_text(encoding="utf-8"))
count = 0
for item in data.get("images", []):
    fname = item.get("filename")
    size_str = item.get("size", "")
    scale_str = item.get("scale", "1x")
    if not fname or "x" not in size_str:
        continue
    base = float(size_str.split("x")[0])
    scale = float(scale_str.rstrip("x"))
    px = int(round(base * scale))
    out_path = icon_dir / fname
    subprocess.run(
        [
            "magick",
            str(src_icon),
            "-background",
            "#1E1D1A",
            "-alpha",
            "remove",
            "-alpha",
            "off",
            "-resize",
            f"{px}x{px}!",
            f"PNG24:{out_path}",
        ],
        check=True,
    )
    count += 1
print(f"Generated {count} FeatherCode iOS AppIcon PNG24 assets")
PY
fi

echo "Xcode project regenerated at $ROOT/src-tauri-mobile/gen/apple/feathercode-mobile.xcodeproj"
