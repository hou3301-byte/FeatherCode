import React, { useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Power,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
} from "lucide-react";
import { codexService, isTauriRuntime } from "@/services/codexService";
import type { CompanionStatus, SshHostEntry } from "@/types/codex";

interface CompanionSettingsTabProps {
  sshHosts: SshHostEntry[];
}

export const CompanionSettingsTab: React.FC<CompanionSettingsTabProps> = ({ sshHosts }) => {
  const [status, setStatus] = useState<CompanionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  const [relayEnabled, setRelayEnabled] = useState(true);
  const [relayUrlInput, setRelayUrlInput] = useState("https://relay.335210.xyz");
  const [lanIp,setLanIp]=useState("");
  const [lanPair,setLanPair]=useState(false);
  const [portInput, setPortInput] = useState("4789");
  const [publicUrlInput, setPublicUrlInput] = useState("");
  const [tunnelEnabled, setTunnelEnabled] = useState(false);
  const [tunnelHost, setTunnelHost] = useState("");
  const [tunnelRemotePort, setTunnelRemotePort] = useState("4789");
  const [preventSleep, setPreventSleep] = useState(true);

  const syncForm = (st: CompanionStatus) => {
    setRelayEnabled(st.config.relayEnabled);
    setRelayUrlInput(st.config.relayUrl || "https://relay.335210.xyz");
    setPortInput(String(st.config.port));
    setLanIp(st.config.lanIp??"");
    setPublicUrlInput(st.config.publicUrl ?? "");
    setTunnelEnabled(st.config.tunnelEnabled);
    setTunnelHost(st.config.tunnelSshHost ?? "");
    setTunnelRemotePort(String(st.config.tunnelRemotePort));
    setPreventSleep(st.config.preventSleep);
  };

  const refresh = useCallback(async (updateForm = false) => {
    if (!isTauriRuntime()) {
      setLoading(false);
      return;
    }
    try {
      const st = await codexService.companionGetStatus();
      setStatus(st);
      if (updateForm) syncForm(st);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh(true);
    const timer = setInterval(() => {
      void refresh(false);
    }, 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  // 构造 E2EE 零知识扫码配对链接：密钥仅放在 URL `#` Fragment 中，永不发往中继服务器
  const relayPairLink = useMemo(() => {
    if (!status) return "";
    if(lanPair && status.config.lanIp && status.config.lanKey){
       const url="http://"+status.config.lanIp+":"+status.config.port;
       return url+"/#"+new URLSearchParams({relay:url,room:"lan_"+status.config.relayRoomId,key:status.config.lanKey});
    }
    const base = (status.config.relayUrl || "https://relay.335210.xyz").replace(/\/+$/, "");
    const hash = new URLSearchParams({
      relay: base,
      room: status.config.relayRoomId,
      key: status.config.relayE2eeKey,
    }).toString();
    return `${base}/#${hash}`;
  }, [status,lanPair]);

  // 本地离线生成高清二维码（零外部网络请求）
  useEffect(() => {
    if (!relayPairLink) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(relayPairLink, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#1f1e1b",
        light: "#ffffff",
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [relayPairLink]);

  const buildValidatedPatch = (enabledOverride?: boolean) => {
    const port = Number(portInput);
    const remotePort = Number(tunnelRemotePort);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new Error("本地端口需为 1024~65535 之间的整数");
    }
    if (!Number.isInteger(remotePort) || remotePort < 1024 || remotePort > 65535) {
      throw new Error("远端转发端口需为 1024~65535 之间的整数");
    }
    return {
      ...(enabledOverride !== undefined ? { enabled: enabledOverride } : {}),
      port,
      lanIp:lanIp.trim(),
      publicUrl: publicUrlInput.trim(),
      tunnelEnabled,
      tunnelSshHost: tunnelHost.trim(),
      tunnelRemotePort: remotePort,
      preventSleep,
      relayEnabled,
      relayUrl: relayUrlInput.trim(),
    };
  };

  const handleToggleEnabled = async () => {
    if (!status) return;
    const nextEnabled = !status.config.enabled;
    setSaving(true);
    setError(null);
    try {
      const patch = nextEnabled ? buildValidatedPatch(true) : { enabled: false };
      const next = await codexService.companionUpdateConfig(patch);
      setStatus(next);
      syncForm(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSettings = async () => {
    setSaving(true);
    setError(null);
    try {
      const patch = buildValidatedPatch();
      const next = await codexService.companionUpdateConfig(patch);
      setStatus(next);
      syncForm(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRotateRelay = async () => {
    setSaving(true);
    setError(null);
    try {
      const next = await codexService.companionRotateRelay();
      setStatus(next);
      syncForm(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRotateToken = async () => {
    setSaving(true);
    setError(null);
    try {
      const next = await codexService.companionRotateToken();
      setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeAll = async () => {
    setSaving(true);
    setError(null);
    try {
      const next = await codexService.companionRevokeSessions();
      setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const copyText = (key: string, val: string) => {
    void navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10 text-muted">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        正在读取伴侣网关状态...
      </div>
    );
  }

  if (!status) {
    return (
      <div className="rounded-lg border border-border bg-surface-elevated/40 p-4 text-muted">
        当前运行在非 Tauri 桌面预览模式下，伴侣网关仅在 macOS 客户端内可用。
      </div>
    );
  }

  const directBaseUrl =
    status.config.publicUrl ||
    (status.listenAddr ? `http://${status.listenAddr}` : `http://127.0.0.1:${status.config.port}`);
  const directPairLink = `${directBaseUrl}/?pair=${encodeURIComponent(status.config.accessToken)}`;

  return (
    <div className="space-y-4">
      {/* 顶部总控卡 */}
      <div className="flex items-center justify-between rounded-xl border border-border bg-surface-elevated/40 p-4">
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              status.running ? "bg-success/15 text-success" : "bg-surface-elevated text-subtle"
            }`}
          >
            <Smartphone className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <span>手机扫码远程控制（E2EE 零知识加密）</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  status.running
                    ? "bg-success/15 text-success"
                    : "bg-surface-elevated text-subtle"
                }`}
              >
                {status.running ? "运行中" : "已关闭"}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-muted">
              无需 VPS、无需域名、无需配置网络。开启后用 iPhone 相机或 FeatherCode App 扫下方二维码即可加密直连本机全部 Codex / AGY 环境。
            </div>
          </div>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleToggleEnabled()}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            status.running
              ? "border border-danger/40 bg-danger/10 text-danger hover:bg-danger/15"
              : "bg-accent text-accent-fg hover:bg-accent-hover"
          }`}
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className="h-3.5 w-3.5" />}
          {status.running ? "关闭远控" : "开启扫码远控"}
        </button>
      </div>

      {(error || status.lastError) && (
        <div className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-danger">
          {error || status.lastError}
        </div>
      )}

      {/* 核心卡片：离线高清二维码配对（零门槛扫码即连） */}
      <div className="rounded-xl border border-border bg-surface p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-foreground">
            <QrCode className="h-4 w-4 text-accent" />
            <span>手机扫码配对（扫一次永久绑定）</span>
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
              status.relayState === "connected"
                ? "bg-success/15 text-success"
                : status.relayState === "connecting"
                  ? "bg-warning/15 text-warning"
                  : status.relayState === "error"
                    ? "bg-danger/15 text-danger"
                    : "bg-surface-elevated text-subtle"
            }`}
          >
            {status.relayState === "connected"
              ? "中继已连接 · E2EE"
              : status.relayState === "connecting"
                ? "中继连接中…"
                : status.relayState === "error"
                  ? "中继重连中"
                  : "未启动"}
          </span>
        </div>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="flex h-[156px] w-[156px] shrink-0 items-center justify-center rounded-2xl border border-border bg-white p-2 shadow-2xs">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="FeatherCode 手机扫码配对二维码"
                className={`h-full w-full rounded-lg ${status.running && ((lanPair&&status.config.lanIp)||status.config.relayEnabled) ? "" : "opacity-35 grayscale"}`}
              />
            ) : (
              <Loader2 className="h-5 w-5 animate-spin text-subtle" />
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="flex items-start gap-2 rounded-lg bg-success/8 px-3 py-2 text-[11px] leading-relaxed text-muted">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
              <span>
                采用 <strong className="text-foreground">AES-256-GCM 端到端加密</strong>：256 位密钥仅存于你的 Mac 与扫码手机本地（通过 URL <code>#</code> 锚点传递），中继服务器仅转发密文，绝不可见对话或代码。
              </span>
            </div>

            {status.config.lanIp && <label className="flex items-center gap-2"><input type="checkbox" checked={lanPair} onChange={e=>setLanPair(e.target.checked)}/>显示局域网专用配对码 · {status.config.lanIp}</label>}
            {status.relayDetail && (
              <div className="truncate font-mono text-[11px] text-subtle">{status.relayDetail}</div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => copyText("relayLink", relayPairLink)}
                className="inline-flex items-center gap-1 rounded-lg bg-foreground px-3 py-1.5 text-[11.5px] font-medium text-background hover:opacity-90"
              >
                {copiedKey === "relayLink" ? (
                  <Check className="h-3.5 w-3.5 text-success" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedKey === "relayLink" ? "已复制扫码配对链接" : "复制配对链接"}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleRotateRelay()}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[11.5px] text-muted hover:bg-surface-hover hover:text-foreground"
              >
                <RefreshCw className="h-3 w-3" />
                重置二维码（踢出旧手机）
              </button>
            </div>

            <label className="flex items-center gap-2 pt-1 text-[11.5px] text-foreground">
              <input
                type="checkbox"
                checked={preventSleep}
                onChange={(e) => setPreventSleep(e.target.checked)}
              />
              <span>远控开启期间防止 macOS 空闲休眠（关闭远控自动恢复）</span>
            </label>
          </div>
        </div>
      </div>

      {/* 高级模式折叠区：自定义中继 / 自有 VPS SSH 反向隧道 / 本地直连密钥 */}
      <div className="rounded-xl border border-border bg-surface">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left font-semibold text-foreground hover:bg-surface-hover/50"
        >
          <span className="inline-flex items-center gap-2">
            <Wifi className="h-3.5 w-3.5 text-codex" />
            <span>高级配置：自定义中继 / 自有 VPS 反向隧道 / 直连密钥</span>
          </span>
          {showAdvanced ? (
            <ChevronDown className="h-4 w-4 text-subtle" />
          ) : (
            <ChevronRight className="h-4 w-4 text-subtle" />
          )}
        </button>

        {showAdvanced && (
          <div className="space-y-4 border-t border-border p-4">
            {/* E2EE 中继自定义 */}
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-foreground">
                <input
                  type="checkbox"
                  checked={relayEnabled}
                  onChange={(e) => setRelayEnabled(e.target.checked)}
                />
                <span>启用 E2EE 零知识中继（默认开启，扫码即连）</span>
              </label>
              <label className="block space-y-1">
                <span className="text-muted">中继服务器地址（开源可自建，默认公共零知识中继）</span>
                <input
                  type="url"
                  value={relayUrlInput}
                  onChange={(e) => setRelayUrlInput(e.target.value)}
                  placeholder="https://relay.335210.xyz"
                  className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-foreground outline-none focus:border-accent"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-muted">局域网加密直连（可选，仅供新版移动客户端扫码）</span>
              <input className="fc-field" placeholder="Mac 私网 IPv4 地址，留空关闭" value={lanIp} onChange={e=>setLanIp(e.target.value)}/>
              <span className="text-subtle">保存后在上方切换专用配对码。仅在指定私网地址开放加密 WebSocket，端口同下。请勿对外转发该端口。</span>
            </label>
            {/* 本地端口与直连域名 */}
            <div className="grid grid-cols-3 gap-3 border-t border-border/60 pt-3">
              <label className="space-y-1">
                <span className="text-muted">本地回环端口</span>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={portInput}
                  onChange={(e) => setPortInput(e.target.value)}
                  className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-foreground outline-none focus:border-accent"
                />
              </label>
              <label className="col-span-2 space-y-1">
                <span className="text-muted">自有直连域名（使用自有 VPS/Cloudflare 时选填）</span>
                <input
                  type="url"
                  value={publicUrlInput}
                  onChange={(e) => setPublicUrlInput(e.target.value)}
                  placeholder="例如 https://fc.example.com"
                  className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-foreground outline-none focus:border-accent"
                />
              </label>
            </div>

            {/* 自有 VPS SSH 反向隧道 */}
            <div className="space-y-2 border-t border-border/60 pt-3">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-foreground">
                  <input
                    type="checkbox"
                    checked={tunnelEnabled}
                    onChange={(e) => setTunnelEnabled(e.target.checked)}
                  />
                  <span>使用自有 VPS 的 OpenSSH 反向隧道</span>
                </label>
                {status.tunnelState !== "stopped" && (
                  <span className="font-mono text-[10.5px] text-muted">
                    隧道：{status.tunnelState}
                  </span>
                )}
              </div>

              {tunnelEnabled && (
                <div className="grid grid-cols-3 gap-3 rounded-lg border border-border/80 bg-surface-elevated/40 p-3">
                  <label className="col-span-2 space-y-1">
                    <span className="text-muted">SSH Host 别名（来自 ~/.ssh/config）</span>
                    <input
                      type="text"
                      list="companion-ssh-host-list"
                      value={tunnelHost}
                      onChange={(e) => setTunnelHost(e.target.value)}
                      placeholder="选择你自己的 VPS 别名"
                      className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-foreground outline-none focus:border-accent"
                    />
                    <datalist id="companion-ssh-host-list">
                      {sshHosts.map((h) => (
                        <option key={h.alias} value={h.alias} />
                      ))}
                    </datalist>
                  </label>
                  <label className="space-y-1">
                    <span className="text-muted">VPS 远端回环端口</span>
                    <input
                      type="number"
                      min={1024}
                      max={65535}
                      value={tunnelRemotePort}
                      onChange={(e) => setTunnelRemotePort(e.target.value)}
                      className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-foreground outline-none focus:border-accent"
                    />
                  </label>
                </div>
              )}
              {status.tunnelDetail && (
                <div className="font-mono text-[11px] text-subtle">{status.tunnelDetail}</div>
              )}
            </div>

            {/* 本地/直连访问密钥 */}
            <div className="space-y-2 border-t border-border/60 pt-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <KeyRound className="h-3.5 w-3.5 text-muted" />
                  直连模式访问密钥（本地/自有域名用）
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleRevokeAll()}
                    className="rounded border border-border px-2 py-0.5 text-[11px] text-muted hover:text-foreground"
                  >
                    吊销直连会话 ({status.activeSessions})
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleRotateToken()}
                    className="rounded border border-border px-2 py-0.5 text-[11px] text-muted hover:text-foreground"
                  >
                    重置密钥
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type={showToken ? "text" : "password"}
                  readOnly
                  value={status.config.accessToken}
                  className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-[11px] text-foreground outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="rounded-lg border border-border px-2 py-1.5 text-muted hover:text-foreground"
                >
                  {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => copyText("directPair", directPairLink)}
                  className="rounded-lg border border-border px-2.5 py-1.5 text-[11px] text-muted hover:text-foreground"
                >
                  {copiedKey === "directPair" ? "已复制" : "复制直连链接"}
                </button>
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveSettings()}
                className="rounded-lg bg-foreground px-4 py-1.5 text-xs font-medium text-background hover:opacity-90 disabled:opacity-50"
              >
                保存并应用高级配置
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
