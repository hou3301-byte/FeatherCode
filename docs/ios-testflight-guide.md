# FeatherCode iOS (Tauri 2) 构建与 TestFlight 发布指南

FeatherCode 移动端采用 **Tauri 2 iOS + 统一 React 移动前端（`src/mobile/` → `dist-mobile/`）** 架构：

- **同一套 React 移动界面**：直接复用桌面端 `MarkdownRenderer`（GFM 表格、Callout 重点提示、KaTeX 公式、14 种语言语法高亮代码块）、单层思考摘要（`ThoughtBlock`）、步骤进度卡、工具聚合（`ToolActivityBlock`）与 Unified Diff 解析；
- **Web 伴侣 PWA 与 iOS App 100% 同源**：修改一次 `src/mobile/`，网页伴侣端与 iOS App 同步升级；
- **独立极轻 Tauri 2 Mobile 壳（`src-tauri-mobile/`）**：不引入桌面端专属的 `portable-pty`、`macos-private-api`、`rusqlite` 或 `axum`，零 iOS 交叉编译冲突。

---

## 一、前置准备（首次构建前执行一次）

1. **安装完整版 Xcode**：从 Mac App Store 安装 Xcode，安装完成后切换开发者目录并接受许可：
   ```bash
   sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
   sudo xcodebuild -license accept
   ```
2. **添加 Rust iOS 编译目标与 CocoaPods**：
   ```bash
   rustup target add aarch64-apple-ios aarch64-apple-ios-sim
   brew install cocoapods
   ```
3. **在 Xcode 中登录 Apple Developer 账号**：
   - 打开 Xcode → `Settings → Accounts` → 点击 `+` 登录你的 Apple Developer 账号；
   - 记下你的 **Team ID**（10 位字母数字，可在 [developer.apple.com/account](https://developer.apple.com/account) 的 Membership 中查看）。
4. **配置你的唯一 Bundle Identifier**：
   - 将 `src-tauri-mobile/tauri.conf.json` 中的 `"identifier"` 改为你自己在 App Store Connect 注册的唯一 ID（例如 `com.yourname.feathercode`），并在 `"bundle.iOS"` 中加入 `"developmentTeam": "<你的 10 位 Team ID>"`（无需提交到公开 Git 仓库）。

---

## 二、初始化、真机调试与打包 TestFlight

```bash
# 1. 初始化 Tauri 2 iOS Xcode 工程（自动补充相机扫码权限、出口合规声明与 Xcode GUI PATH 兼容）
pnpm tauri:ios:init

# 若需指定你自己的 Bundle ID 与 10 位 Apple Team ID（仅修改本地生成的 Xcode 工程，不会提交到 Git）：
bash scripts/prepare-ios-xcode.sh <你的BundleID> <你的TeamID>

# 2. 在 iOS 模拟器或已连接的 iPhone 上实时开发预览
pnpm tauri:ios:dev

# 3. 打包用于 App Store Connect / TestFlight 的 Release IPA
pnpm tauri:ios:build
```

打包完成后，可通过以下任一方式上传到 **TestFlight**：
- **方式 A（推荐，最稳）**：在 Xcode 中打开 `src-tauri-mobile/gen/apple/feathercode-mobile.xcodeproj` → 在 `Signing & Capabilities` 选择你的开发者团队并勾选 `Automatically manage signing` → 顶部设备选 `Any iOS Device (arm64)` → 菜单 `Product → Archive` → `Distribute App → App Store Connect → Upload`；
- **方式 B（命令行上传）**：
  ```bash
  xcrun altool --upload-app -f src-tauri-mobile/gen/apple/build/arm64/FeatherCode.ipa -t ios --apiKey <KEY_ID> --apiIssuer <ISSUER_ID>
  ```

---

## 三、在 App Store Connect 面向其他用户分发 TestFlight

1. 登录 [App Store Connect](https://appstoreconnect.apple.com/) → 进入你的 App → **TestFlight**；
2. 首次上传构建时会询问「出口合规证明」：本应用仅使用系统标准 HTTPS/TLS 加密，选择「无豁免之外的加密」（或直接在生成工程的 `Info.plist` 中添加 `ITSAppUsesNonExemptEncryption = NO` 免后续每次填写）；
3. 在 **External Testing（外部测试）** 中创建一个测试组，添加审核说明（说明用户需连接自己 Mac 上运行的 FeatherCode 开源伴侣网关），开启 **Public Link（公开测试链接）**，即可直接将 TestFlight 链接发给其他用户安装！

---

## 四、多用户通用说明

- App 内不硬编码任何固定服务器地址、域名或密钥；
- 每个 TestFlight 用户安装后，点击「粘贴登录链接」或手动输入自己 Mac 端 FeatherCode 设置页中的「伴侣网关地址 + 访问密钥」（可选填 Cloudflare Access Service Token），即可直连各自的工作台；
- Mac 伴侣网关的 CORS 中间件已精准放行 `tauri://localhost` 原生 App 来源，同时拒绝任意第三方公网网页跨站访问。
