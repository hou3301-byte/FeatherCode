import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Power,
  RefreshCw,
  ShieldAlert,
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

  const [portInput, setPortInput] = useState("4789");
  const [publicUrlInput, setPublicUrlInput] = useState("");
  const [tunnelEnabled, setTunnelEnabled] = useState(false);
  const [tunnelHost, setTunnelHost] = useState("");
  const [tunnelRemotePort, setTunnelRemotePort] = useState("4789");
  const [preventSleep, setPreventSleep] = useState(true);

  const syncForm = (st: CompanionStatus) => {
    setPortInput(String(st.config.port));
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

  const handleToggleEnabled = async () => {
    if (!status) return;
    const nextEnabled = !status.config.enabled;
    const port = Number(portInput);
    const remotePort = Number(tunnelRemotePort);
    if (nextEnabled) {
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        setError("本地端口需为 1024~65535 之间的整数");
        return;
      }
      if (!Number.isInteger(remotePort) || remotePort < 1024 || remotePort > 65535) {
        setError("远端转发端口需为 1024~65535 之间的整数");
        return;
      }
    }
    setSaving(true);
    setError(null);
    try {
      const next = await codexService.companionUpdateConfig(
        nextEnabled
          ? {
              enabled: true,
              port,
              publicUrl: publicUrlInput.trim(),
              tunnelEnabled,
              tunnelSshHost: tunnelHost.trim(),
              tunnelRemotePort: remotePort,
              preventSleep,
            }
          : { enabled: false }
      );
      setStatus(next);
      syncForm(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSettings = async () => {
    const port = Number(portInput);
    const remotePort = Number(tunnelRemotePort);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      setError("本地端口需为 1024~65535 之间的整数");
      return;
    }
    if (!Number.isInteger(remotePort) || remotePort < 1024 || remotePort > 65535) {
      setError("远端转发端口需为 1024~65535 之间的整数");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const next = await codexService.companionUpdateConfig({
        port,
        publicUrl: publicUrlInput.trim(),
        tunnelEnabled,
        tunnelSshHost: tunnelHost.trim(),
        tunnelRemotePort: remotePort,
        preventSleep,
      });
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

  const baseUrl =
    status.config.publicUrl || (status.listenAddr ? `http://${status.listenAddr}` : `http://127.0.0.1:${status.config.port}`);
  const pairLink = `${baseUrl}/?pair=${encodeURIComponent(status.config.accessToken)}`;

  return (
    <div className="space-y-4">
      {/* 顶部总控状态卡 */}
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
              <span>移动伴侣网关（PWA / iOS 后端底座）</span>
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
              {status.running ? (
                <>
                  仅监听本机回环 <code className="font-mono">{status.listenAddr}</code> · 已登录设备{" "}
                  <strong className="text-foreground">{status.activeSessions}</strong> · 在线实时流{" "}
                  <strong className="text-foreground">{status.activeWsClients}</strong>
                  {status.preventSleepActive ? " · 已防休眠" : ""}
                </>
              ) : (
                "默认关闭；开启后仅监听本机 127.0.0.1，配合 SSH 反向隧道或 Cloudflare 即可在手机免装 App 远程操控。"
              )}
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
          {status.running ? "停止网关" : "开启网关"}
        </button>
      </div>

      {(error || status.lastError) && (
        <div className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-danger">
          {error || status.lastError}
        </div>
      )}

      {/* 配对密钥与快捷登录链接 */}
      <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <KeyRound className="h-3.5 w-3.5 text-accent" />
            <span>设备配对密钥与安全会话</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleRevokeAll()}
              className="rounded-lg border border-border px-2.5 py-1 text-[11px] text-muted hover:bg-surface-hover hover:text-foreground"
            >
              吊销全部设备 ({status.activeSessions})
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleRotateToken()}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] text-muted hover:bg-surface-hover hover:text-foreground"
            >
              <RefreshCw className="h-3 w-3" />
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
            className="rounded-lg border border-border px-2.5 py-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
            title={showToken ? "隐藏密钥" : "显示密钥"}
          >
            {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => copyText("token", status.config.accessToken)}
            className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-[11px] text-muted hover:bg-surface-hover hover:text-foreground"
          >
            {copiedKey === "token" ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
            {copiedKey === "token" ? "已复制" : "复制密钥"}
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-elevated/60 px-3 py-2 text-[11px] text-muted">
          <span className="truncate">
            访问入口：<code className="font-mono text-foreground">{baseUrl}</code>
          </span>
          <button
            type="button"
            onClick={() => copyText("pair", pairLink)}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover"
          >
            {copiedKey === "pair" ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
            {copiedKey === "pair" ? "已复制免输链接" : "复制一键登录链接"}
          </button>
        </div>
      </div>

      {/* 本地端口 + 公网域名 + SSH 反向隧道 */}
      <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <Wifi className="h-3.5 w-3.5 text-codex" />
            <span>公网入口与 SSH 反向隧道（可选）</span>
          </div>
          {status.tunnelState !== "stopped" && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                status.tunnelState === "connected"
                  ? "bg-success/15 text-success"
                  : status.tunnelState === "connecting"
                    ? "bg-warning/15 text-warning"
                    : "bg-danger/15 text-danger"
              }`}
            >
              隧道：{status.tunnelState === "connected" ? "已连接" : status.tunnelState === "connecting" ? "连接中" : "异常"}
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-3">
          <label className="space-y-1">
            <span className="text-muted">本地回环端口 (127.0.0.1)</span>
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
            <span className="text-muted">公网访问域名（仅用于生成登录链接，可选）</span>
            <input
              type="url"
              value={publicUrlInput}
              onChange={(e) => setPublicUrlInput(e.target.value)}
              placeholder="例如 https://fc.example.com"
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-foreground outline-none focus:border-accent"
            />
          </label>
        </div>

        <label className="flex items-center gap-2 pt-1 text-foreground">
          <input
            type="checkbox"
            checked={tunnelEnabled}
            onChange={(e) => setTunnelEnabled(e.target.checked)}
          />
          <span>通过系统 OpenSSH 自动维持反向隧道（将 VPS 回环端口安全转发至本机网关）</span>
        </label>

        {tunnelEnabled && (
          <div className="grid grid-cols-3 gap-3 rounded-lg border border-border/80 bg-surface-elevated/40 p-3">
            <label className="col-span-2 space-y-1">
              <span className="text-muted">SSH Host 别名（来自 ~/.ssh/config）</span>
              <input
                type="text"
                list="companion-ssh-host-list"
                value={tunnelHost}
                onChange={(e) => setTunnelHost(e.target.value)}
                placeholder="选择或输入 ~/.ssh/config 中的 VPS 别名"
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
          <div className="rounded-lg bg-surface-elevated/60 px-3 py-1.5 font-mono text-[11px] text-muted">
            {status.tunnelDetail}
          </div>
        )}

        <label className="flex items-center gap-2 text-foreground">
          <input
            type="checkbox"
            checked={preventSleep}
            onChange={(e) => setPreventSleep(e.target.checked)}
          />
          <span>网关开启期间防止 macOS 空闲休眠（使用系统 caffeinate，关闭网关自动释放）</span>
        </label>

        <div className="flex items-center justify-between pt-1">
          <span className="inline-flex items-center gap-1 text-[11px] text-subtle">
            <ShieldAlert className="h-3.5 w-3.5" />
            远程端点仅支持查看、发消息与官方审批，严禁修改 SSH 配置或读取凭证。
          </span>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveSettings()}
            className="rounded-lg bg-foreground px-3.5 py-1.5 text-xs font-medium text-background hover:opacity-90 disabled:opacity-50"
          >
            保存并应用
          </button>
        </div>
      </div>
    </div>
  );
};
