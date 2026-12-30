import React, { useState } from "react";
import { Camera, ClipboardPaste, KeyRound, Loader2, QrCode, ShieldCheck, Trash2 } from "lucide-react";
import {
  isStandaloneMobileApp,
  normalizeGatewayUrl,
  parsePairingInput,
  type ParsedPairingPayload,
  type SavedGateway,
} from "./api";

interface MobileLoginProps {
  savedGateways: SavedGateway[];
  initialToken?: string;
  error: string | null;
  connecting: boolean;
  onLogin: (params: {
    mode: "direct" | "relay";
    baseUrl: string;
    token?: string;
    roomId?: string;
    e2eeKey?: string;
    name: string;
    cfAccessClientId?: string;
    cfAccessClientSecret?: string;
  }) => Promise<void>;
  onSelectSaved: (gw: SavedGateway) => Promise<void>;
  onDeleteSaved: (id: string) => void;
}

export const MobileLogin: React.FC<MobileLoginProps> = ({
  savedGateways,
  initialToken = "",
  error,
  connecting,
  onLogin,
  onSelectSaved,
  onDeleteSaved,
}) => {
  const standalone = isStandaloneMobileApp();
  const [pairInput, setPairInput] = useState(initialToken);
  const [showDirectManual, setShowDirectManual] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [token, setToken] = useState(initialToken);
  const [name, setName] = useState("");
  const [cfId, setCfId] = useState("");
  const [cfSecret, setCfSecret] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [cameraDenied, setCameraDenied] = useState(false);

  const connectFromParsed = async (parsed: ParsedPairingPayload) => {
    await onLogin({
      mode: parsed.mode,
      baseUrl: parsed.baseUrl,
      token: parsed.token,
      roomId: parsed.roomId,
      e2eeKey: parsed.e2eeKey,
      name: name.trim() || parsed.name,
      cfAccessClientId: cfId.trim() || undefined,
      cfAccessClientSecret: cfSecret.trim() || undefined,
    });
  };

  const handleNativeScan = async () => {
    setNotice(null);
    setCameraDenied(false);
    setScanning(true);
    try {
      const scanner = await import("@tauri-apps/plugin-barcode-scanner");
      let perm = await scanner.checkPermissions();
      if (perm !== "granted") {
        perm = await scanner.requestPermissions();
      }
      if (perm !== "granted") {
        setCameraDenied(true);
        setNotice("需要相机权限才能扫描 Mac 二维码，可在系统设置中开启或改用「一键粘贴配对」。");
        return;
      }
      const result = await scanner.scan({
        windowed: false,
        formats: [scanner.Format.QRCode],
        cameraDirection: "back",
      });
      const content = result?.content?.trim() ?? "";
      if (!content) {
        setNotice("未识别到二维码内容，请重试");
        return;
      }
      const parsed = parsePairingInput(content);
      if (!parsed) {
        setNotice("该二维码不是有效的 FeatherCode 配对码，请扫描 Mac 端「远程伴侣」页面中的二维码。");
        return;
      }
      setPairInput(content);
      setNotice("已扫描配对二维码，正在建立端到端加密连接…");
      await connectFromParsed(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/cancel/i.test(msg)) {
        setNotice(`扫码失败：${msg}`);
      }
    } finally {
      setScanning(false);
    }
  };

  const handleOpenSettings = async () => {
    try {
      const scanner = await import("@tauri-apps/plugin-barcode-scanner");
      await scanner.openAppSettings();
    } catch {
      // ignore
    }
  };

  const handlePasteLink = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setNotice("剪贴板为空，请先在 Mac 端复制配对链接");
        return;
      }
      const parsed = parsePairingInput(text);
      if (parsed) {
        setPairInput(text.trim());
        setNotice(
          parsed.mode === "relay"
            ? "已识别 E2EE 加密扫码链接，正在建立端到端连接…"
            : "已识别直连配对链接，正在连接…"
        );
        await connectFromParsed(parsed);
      } else {
        setPairInput(text.trim());
        setToken(text.trim());
        setNotice("已粘贴访问密钥");
      }
    } catch {
      setNotice("无法自动读取剪贴板，请直接粘贴到下方输入框");
    }
  };

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = pairInput.trim();
    if (!raw) return;
    const parsed = parsePairingInput(raw);
    if (parsed) {
      await connectFromParsed(parsed);
      return;
    }
    // 非 URL 文本：如果是同源直连模式，按访问密钥登录
    if (!standalone) {
      await onLogin({
        mode: "direct",
        baseUrl: "",
        token: raw,
        name: window.location.hostname,
      });
      return;
    }
    setNotice("请粘贴完整的 Mac 配对链接（https://.../#room=...&key=...），或展开下方手动填写直连信息。");
  };

  const handleManualDirectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedToken = token.trim();
    if (!cleanedToken) return;
    const finalUrl = standalone ? normalizeGatewayUrl(baseUrl) : "";
    if (standalone && !finalUrl) return;
    await onLogin({
      mode: "direct",
      baseUrl: finalUrl,
      token: cleanedToken,
      name: name.trim() || (finalUrl ? new URL(finalUrl).hostname : window.location.hostname),
      cfAccessClientId: cfId.trim() || undefined,
      cfAccessClientSecret: cfSecret.trim() || undefined,
    });
  };

  return (
    <div
      className="flex min-h-[100dvh] flex-col justify-center bg-background px-5 py-8"
      style={{
        paddingTop: "calc(env(safe-area-inset-top) + 24px)",
        paddingBottom: "calc(env(safe-area-inset-bottom) + 24px)",
      }}
    >
      <div className="mx-auto w-full max-w-md space-y-5">
        <div className="flex items-center gap-3.5">
          <img
            src="./assets/logo.png"
            alt="FeatherCode"
            className="h-12 w-12 rounded-2xl shadow-sm ring-1 ring-border"
          />
          <div>
            <h1 className="text-xl font-bold tracking-tight text-foreground">FeatherCode</h1>
            <p className="text-xs text-muted">
              扫码或粘贴 Mac 配对链接，端到端加密控制你的 Codex 与 AGY
            </p>
          </div>
        </div>

        {/* 主入口：E2EE 扫码/配对链接一键接入 */}
        <form
          onSubmit={(e) => void handleQuickSubmit(e)}
          className="space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-xs"
        >
          {standalone && (
            <button
              type="button"
              disabled={connecting || scanning}
              onClick={() => void handleNativeScan()}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent py-3.5 text-sm font-semibold text-accent-fg shadow-xs transition-opacity active:opacity-85 disabled:opacity-50"
            >
              {scanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
              {scanning ? "正在打开相机扫码…" : "扫描 Mac 二维码连接"}
            </button>
          )}

          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <QrCode className="h-3.5 w-3.5 text-accent" />
              {standalone ? "或通过配对链接连接" : "配对连接（推荐）"}
            </span>
            <button
              type="button"
              onClick={() => void handlePasteLink()}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated/60 px-2.5 py-1 text-[11px] font-medium text-muted hover:text-foreground"
            >
              <ClipboardPaste className="h-3 w-3" />
              一键粘贴配对
            </button>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-muted">
              {standalone
                ? "Mac 端「复制配对链接」（支持 E2EE 扫码链接与直连链接）"
                : "粘贴 Mac 配对链接，或直接输入访问密钥"}
            </span>
            <input
              type="password"
              required
              autoComplete="off"
              value={pairInput}
              onChange={(e) => setPairInput(e.target.value)}
              placeholder={standalone ? "https://relay.335210.xyz/#room=...&key=..." : "配对链接或 fc_... 密钥"}
              className="w-full rounded-xl border border-border-strong bg-background px-3.5 py-2.5 font-mono text-sm text-foreground outline-none focus:border-accent"
            />
          </label>

          {notice && (
            <div className="space-y-1.5">
              <p className="text-xs text-success">{notice}</p>
              {cameraDenied && (
                <button
                  type="button"
                  onClick={() => void handleOpenSettings()}
                  className="text-xs font-medium text-accent underline"
                >
                  前往 iOS 系统设置开启相机权限
                </button>
              )}
            </div>
          )}
          {error && (
            <div className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={connecting || !pairInput.trim()}
            className={`flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold transition-opacity active:opacity-85 disabled:opacity-50 ${
              standalone
                ? "border border-border-strong bg-surface-elevated text-foreground"
                : "bg-accent text-accent-fg"
            }`}
          >
            {connecting && <Loader2 className="h-4 w-4 animate-spin" />}
            {connecting ? "正在建立加密连接…" : "连接 Mac 工作台"}
          </button>

          <p className="text-[11px] leading-relaxed text-subtle">
            {standalone
              ? "打开 Mac 版 FeatherCode → 设置 →「远程伴侣 (手机)」，点击上方「扫描 Mac 二维码连接」即可一键完成加密配对。"
              : "提示：在 Mac 版 FeatherCode → 设置 →「远程伴侣 (手机)」开启扫码远控后，直接用 iPhone 原生相机扫描二维码即可一步打开并自动加密配对。"}
          </p>
        </form>

        {/* 已保存的工作台列表 */}
        {savedGateways.length > 0 && (
          <div className="space-y-2">
            <div className="px-1 text-xs font-medium text-muted">已绑定的 Mac 工作台</div>
            {savedGateways.map((gw) => (
              <div
                key={gw.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3.5 py-2.5"
              >
                <button
                  type="button"
                  onClick={() => void onSelectSaved(gw)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold text-foreground">{gw.name}</span>
                    <span className="rounded-full bg-accent-subtle px-2 py-0.5 text-[10px] font-medium text-accent">
                      {gw.mode === "relay" ? "E2EE 中继" : "直连"}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-subtle">
                    {gw.baseUrl || "同源直连"}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSaved(gw.id)}
                  className="rounded-lg p-1.5 text-subtle hover:bg-danger/10 hover:text-danger"
                  title="删除"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* 高级手动直连（针对自有 VPS / Cloudflare Access 用户） */}
        {standalone && (
          <div className="rounded-2xl border border-border bg-surface/60 p-4">
            <button
              type="button"
              onClick={() => setShowDirectManual((v) => !v)}
              className="flex w-full items-center justify-between text-xs font-medium text-muted hover:text-foreground"
            >
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5" />
                高级：手动填写自有域名 / Cloudflare Access 直连
              </span>
              <span>{showDirectManual ? "收起" : "展开"}</span>
            </button>

            {showDirectManual && (
              <form
                onSubmit={(e) => void handleManualDirectSubmit(e)}
                className="mt-3 space-y-2.5"
              >
                <input
                  type="url"
                  required
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://fc.example.com"
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-xs text-foreground outline-none"
                />
                <input
                  type="password"
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="访问密钥 fc_..."
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-xs text-foreground outline-none"
                />
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="工作台备注名（可选）"
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground outline-none"
                />
                <input
                  type="text"
                  value={cfId}
                  onChange={(e) => setCfId(e.target.value)}
                  placeholder="CF-Access-Client-Id（可选）"
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-xs text-foreground outline-none"
                />
                <input
                  type="password"
                  value={cfSecret}
                  onChange={(e) => setCfSecret(e.target.value)}
                  placeholder="CF-Access-Client-Secret（可选）"
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-xs text-foreground outline-none"
                />
                <button
                  type="submit"
                  disabled={connecting}
                  className="w-full rounded-xl bg-foreground py-2.5 text-xs font-semibold text-background"
                >
                  使用直连模式连接
                </button>
              </form>
            )}
          </div>
        )}

        <div className="flex items-start gap-2 px-1 text-[11.5px] leading-relaxed text-subtle">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
          <span>
            AES-256-GCM 端到端加密，密钥仅保存在你自己的 Mac 与手机本地；中继服务器零知识转发密文，零遥测。
          </span>
        </div>
      </div>
    </div>
  );
};
