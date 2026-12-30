import React, { useState } from "react";
import { ClipboardPaste, KeyRound, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import {
  isStandaloneMobileApp,
  normalizeGatewayUrl,
  parsePairingInput,
  type SavedGateway,
} from "./api";

interface MobileLoginProps {
  savedGateways: SavedGateway[];
  initialToken?: string;
  initialUrl?: string;
  error: string | null;
  connecting: boolean;
  onLogin: (params: {
    baseUrl: string;
    token: string;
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
  initialUrl = "",
  error,
  connecting,
  onLogin,
  onSelectSaved,
  onDeleteSaved,
}) => {
  const standalone = isStandaloneMobileApp();
  const [baseUrl, setBaseUrl] = useState(initialUrl);
  const [token, setToken] = useState(initialToken);
  const [name, setName] = useState("");
  const [showCf, setShowCf] = useState(false);
  const [cfId, setCfId] = useState("");
  const [cfSecret, setCfSecret] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const handlePasteLink = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setNotice("剪贴板为空，请先在 Mac 端复制「一键登录链接」");
        return;
      }
      const parsed = parsePairingInput(text);
      if (parsed) {
        if (standalone) setBaseUrl(parsed.baseUrl);
        setToken(parsed.token);
        if (!name) setName(parsed.name);
        setNotice("已自动填入配对信息，点击下方即可连接");
      } else {
        setToken(text.trim());
        setNotice("已粘贴访问密钥");
      }
    } catch {
      setNotice("无法读取剪贴板，请直接长按输入框粘贴");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedToken = token.trim();
    if (!cleanedToken) return;
    const finalUrl = standalone ? normalizeGatewayUrl(baseUrl) : "";
    if (standalone && !finalUrl) return;
    await onLogin({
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
              {standalone
                ? "连接你的 Mac 伴侣网关 · Codex & AGY 移动工作台"
                : "输入 Mac 端设置页中的配对密钥即可安全接入"}
            </p>
          </div>
        </div>

        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-xs"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <KeyRound className="h-3.5 w-3.5 text-accent" />
              配对认证
            </span>
            <button
              type="button"
              onClick={() => void handlePasteLink()}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-elevated/60 px-2.5 py-1 text-[11px] font-medium text-muted hover:text-foreground"
            >
              <ClipboardPaste className="h-3 w-3" />
              粘贴登录链接
            </button>
          </div>

          {standalone && (
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted">伴侣网关地址</span>
              <input
                type="url"
                required
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://fc.example.com"
                className="w-full rounded-xl border border-border-strong bg-background px-3.5 py-2.5 font-mono text-sm text-foreground outline-none focus:border-accent"
              />
            </label>
          )}

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-muted">配对访问密钥</span>
            <input
              type="password"
              required
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="fc_..."
              className="w-full rounded-xl border border-border-strong bg-background px-3.5 py-2.5 font-mono text-sm text-foreground outline-none focus:border-accent"
            />
          </label>

          {standalone && (
            <>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-muted">工作台名称（可选）</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：主力 MacBook"
                  className="w-full rounded-xl border border-border bg-background px-3.5 py-2 text-sm text-foreground outline-none focus:border-accent"
                />
              </label>

              <div>
                <button
                  type="button"
                  onClick={() => setShowCf((v) => !v)}
                  className="text-xs text-muted underline-offset-2 hover:text-foreground hover:underline"
                >
                  {showCf ? "收起 Cloudflare Access 高级配置" : "高级：配置 Cloudflare Access Service Token（可选）"}
                </button>
                {showCf && (
                  <div className="mt-2.5 space-y-2 rounded-xl border border-border bg-background p-3">
                    <input
                      type="text"
                      value={cfId}
                      onChange={(e) => setCfId(e.target.value)}
                      placeholder="CF-Access-Client-Id"
                      className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-foreground outline-none"
                    />
                    <input
                      type="password"
                      value={cfSecret}
                      onChange={(e) => setCfSecret(e.target.value)}
                      placeholder="CF-Access-Client-Secret"
                      className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-foreground outline-none"
                    />
                  </div>
                )}
              </div>
            </>
          )}

          {notice && <p className="text-xs text-success">{notice}</p>}
          {error && (
            <div className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={connecting || !token.trim() || (standalone && !baseUrl.trim())}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent py-3 text-sm font-semibold text-accent-fg transition-opacity active:opacity-85 disabled:opacity-50"
          >
            {connecting && <Loader2 className="h-4 w-4 animate-spin" />}
            {connecting ? "正在验证连接..." : "连接工作台"}
          </button>
        </form>

        {standalone && savedGateways.length > 0 && (
          <div className="space-y-2">
            <div className="px-1 text-xs font-medium text-muted">已保存的工作台</div>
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
                  <div className="truncate text-sm font-semibold text-foreground">{gw.name}</div>
                  <div className="truncate font-mono text-[11px] text-subtle">{gw.baseUrl}</div>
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

        <div className="flex items-start gap-2 px-1 text-[11.5px] leading-relaxed text-subtle">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
          <span>
            零遥测、零云端中继，直连你自己的 Mac 伴侣网关。在 Safari 中点击「分享 → 添加到主屏幕」即可获得原生全屏体验。
          </span>
        </div>
      </div>
    </div>
  );
};
