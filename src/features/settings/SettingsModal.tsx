import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  CheckCircle2,
  Laptop,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { codexService } from "@/services/codexService";
import { CompanionSettingsTab } from "@/features/settings/CompanionSettingsTab";
import type {
  AgentKind,
  AppUiPreferences,
  ContentWidthMode,
  DiagnosticEntry,
  EnvKind,
  EnvProfile,
  EnvironmentProbeResult,
  SshHostEntry,
  ThemeMode,
} from "@/types/codex";

interface SettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profiles: EnvProfile[];
  sshHosts: SshHostEntry[];
  preferences: AppUiPreferences;
  diagnostics: DiagnosticEntry[];
  onSaveProfile: (input: {
    id?: string;
    name: string;
    kind: EnvKind;
    agentKind?: AgentKind;
    sshHost?: string | null;
    sshUser?: string | null;
    sshPort?: number | null;
    codexPath?: string | null;
    defaultCwd?: string | null;
    options?: EnvProfile["options"];
    useDaemonProxy?: boolean;
  }) => Promise<EnvProfile>;
  onDeleteProfile: (envId: string) => Promise<void>;
  onConnectProfile: (envId: string) => Promise<void>;
  onUpdatePreferences: (patch: Partial<AppUiPreferences>) => Promise<void>;
  onRefreshDiagnostics: () => Promise<void>;
  onClearDiagnostics: () => Promise<void>;
}

type SettingsTab = "environments" | "companion" | "appearance" | "diagnostics" | "privacy";

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onOpenChange,
  profiles,
  sshHosts,
  preferences,
  diagnostics,
  onSaveProfile,
  onDeleteProfile,
  onConnectProfile,
  onUpdatePreferences,
  onRefreshDiagnostics,
  onClearDiagnostics,
}) => {
  const [tab, setTab] = useState<SettingsTab>("environments");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<{
    name: string;
    kind: EnvKind;
    agentKind: AgentKind;
    sshHost: string;
    sshUser: string;
    sshPort: string;
    codexPath: string;
    defaultCwd: string;
    options: NonNullable<EnvProfile["options"]>;
    args: string;
    useDaemonProxy: boolean;
  }>({
    name: "",
    kind: "ssh",
    agentKind: "codex",
    sshHost: "",
    sshUser: "",
    sshPort: "",
    codexPath: "",
    defaultCwd: "",
    options: { desktopOnly: true }, args: "", useDaemonProxy: false,
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [probeResults, setProbeResults] = useState<Record<string, EnvironmentProbeResult>>({});

  useEffect(() => {
    if (open && tab === "diagnostics") {
      void onRefreshDiagnostics();
    }
  }, [open, tab, onRefreshDiagnostics]);

  const startNewProfile = () => {
    setEditingId("__new__");
    setFormError(null);
    setForm({
      name: "",
      kind: "ssh",
      agentKind: "codex",
      sshHost: sshHosts[0]?.alias ?? "",
      sshUser: sshHosts[0]?.user ?? "",
      sshPort: sshHosts[0]?.port ? String(sshHosts[0].port) : "",
      codexPath: "",
      defaultCwd: "",
      options: { desktopOnly: true }, args: "", useDaemonProxy: false,
    });
  };

  const startEditProfile = (p: EnvProfile) => {
    setEditingId(p.id);
    setFormError(null);
    setForm({
      name: p.name,
      kind: p.kind,
      agentKind: p.agentKind ?? "codex",
      sshHost: p.sshHost ?? "",
      sshUser: p.sshUser ?? "",
      sshPort: p.sshPort ? String(p.sshPort) : "",
      codexPath: p.codexPath ?? "",
      defaultCwd: p.defaultCwd ?? "",
      options: p.options ?? {}, args: p.options?.acpArgs?.join(" ") ?? "", useDaemonProxy: p.useDaemonProxy,
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setFormError(null);
    try {
      const saved = await onSaveProfile({
        id: editingId && editingId !== "__new__" ? editingId : undefined,
        name: form.name,
        kind: form.kind,
        agentKind: form.agentKind,
        sshHost: form.kind === "ssh" ? form.sshHost : null,
        sshUser: form.kind === "ssh" && form.sshUser.trim() ? form.sshUser.trim() : null,
        sshPort: form.kind === "ssh" && form.sshPort.trim() ? Number(form.sshPort) : null,
        codexPath: form.codexPath.trim() || null,
        defaultCwd: form.defaultCwd.trim() || null,
        options: {
          ...form.options,
          persistent: form.kind === "ssh" && !!form.options.persistent,
          push: !form.options.desktopOnly && !form.options.lanOnly && !!form.options.push,
          mutedProjects: form.options.mutedProjects?.map(path=>path.trim()).filter(Boolean) ?? [],
          codexHome: form.agentKind === "codex" ? form.options.codexHome?.trim() || null : null,
          acpArgs: form.agentKind === "acp" ? form.args.trim().split(/\s+/).filter(Boolean) : [],
        },
        useDaemonProxy: form.agentKind === "codex" && form.useDaemonProxy,
      });
      setEditingId(null);
      // 自动测试新保存的环境
      setProbingId(saved.id);
      const probe = await codexService.probeEnvProfile(saved.id);
      setProbeResults((prev) => ({ ...prev, [saved.id]: probe }));
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
      setProbingId(null);
    }
  };

  const handleProbe = async (envId: string) => {
    setProbingId(envId);
    try {
      const res = await codexService.probeEnvProfile(envId);
      setProbeResults((prev) => ({ ...prev, [envId]: res }));
    } finally {
      setProbingId(null);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px]" />
        <Dialog.Content className="fc-popover-card fixed top-1/2 left-1/2 z-50 flex h-[600px] w-[780px] max-w-[94vw] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-2xl border border-border bg-surface outline-none">
          {/* 左侧分类导航 */}
          <div className="flex w-46 shrink-0 flex-col border-r border-border/75 bg-sidebar p-3.5">
            <Dialog.Title className="font-editorial mb-3 px-2.5 text-base font-medium text-foreground">
              偏好与环境设置
            </Dialog.Title>
            <nav className="space-y-1 text-xs">
              {(
                [
                  ["environments", "环境与 SSH 连接"],
                  ["companion", "远程伴侣 (手机)"],
                  ["appearance", "外观与排版"],
                  ["diagnostics", "脱敏诊断日志"],
                  ["privacy", "安全与零遥测"],
                ] as Array<[SettingsTab, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`w-full rounded-xl px-3 py-2 text-left transition-colors ${
                    tab === id
                      ? "bg-surface font-medium text-foreground shadow-2xs ring-1 ring-border/70"
                      : "text-muted hover:bg-surface-hover hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>
          </div>

          {/* 右侧内容区 */}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center justify-between border-b border-border px-5 py-3">
              <div className="text-sm font-medium text-foreground">
                {tab === "environments" && "运行环境管理（本地与远程 SSH 隔离）"}
                {tab === "companion" && "移动伴侣网关与远程访问（PWA / iOS 后端）"}
                {tab === "appearance" && "外观主题、字号与通知"}
                {tab === "diagnostics" && "运行时诊断日志（已自动脱敏）"}
                {tab === "privacy" && "隐私保护与数据边界"}
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="关闭设置"
                  title="关闭"
                  className="rounded p-1 text-subtle hover:bg-surface-hover hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>

            <div className="flex-1 overflow-y-auto p-5 text-xs">
              {tab === "environments" && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-muted">
                      不同环境拥有独立的进程、会话列表与缓存，互不混合。
                    </p>
                    <button
                      type="button"
                      onClick={startNewProfile}
                      className="inline-flex items-center gap-1 rounded bg-foreground px-2.5 py-1.5 text-xs font-medium text-background hover:opacity-90"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      新建环境
                    </button>
                  </div>

                  {editingId && (
                    <div className="space-y-3 rounded-lg border border-border-strong bg-surface-elevated/50 p-4">
                      <div className="font-semibold text-foreground">
                        {editingId === "__new__" ? "新建运行环境" : "编辑运行环境"}
                      </div>

                      <div className="grid grid-cols-3 gap-3">
                        <label className="space-y-1">
                          <span className="text-muted">环境名称</span>
                          <input
                            type="text"
                            value={form.name}
                            onChange={(e) => setForm({ ...form, name: e.target.value })}
                            placeholder="例如：远程开发机 (AGY)"
                            className="w-full rounded-xl border border-border bg-background px-2.5 py-1.5 text-foreground outline-none focus:border-accent"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-muted">Agent 引擎</span>
                          <select
                            value={form.agentKind}
                            onChange={(e) =>
                              setForm({ ...form, agentKind: e.target.value as AgentKind })
                            }
                            className="w-full rounded-xl border border-border bg-background px-2.5 py-1.5 text-foreground outline-none focus:border-accent"
                          >
                            <option value="codex">OpenAI Codex (App Server)</option>
                            <option value="acp">通用 ACP · v1</option>
                            <option value="agy">Antigravity AGY (ACP)</option>
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-muted">运行模式</span>
                          <select
                            value={form.kind}
                            onChange={(e) => setForm({ ...form, kind: e.target.value as EnvKind })}
                            className="w-full rounded-xl border border-border bg-background px-2.5 py-1.5 text-foreground outline-none focus:border-accent"
                          >
                            <option value="ssh">远程 SSH (OpenSSH stdio)</option>
                            <option value="local">本地 Mac 子进程</option>
                          </select>
                        </label>
                      </div>

                      {form.kind === "ssh" && (
                        <div className="grid grid-cols-3 gap-3">
                          <label className="space-y-1">
                            <span className="text-muted">SSH Host 别名 / 地址</span>
                            <input
                              type="text"
                              list="ssh-host-options"
                              value={form.sshHost}
                              onChange={(e) => setForm({ ...form, sshHost: e.target.value })}
                              placeholder="my-dev-host"
                              className="w-full rounded border border-border bg-background px-2.5 py-1.5 font-mono text-foreground outline-none focus:border-accent"
                            />
                            <datalist id="ssh-host-options">
                              {sshHosts.map((h) => (
                                <option key={h.alias} value={h.alias} />
                              ))}
                            </datalist>
                          </label>
                          <label className="space-y-1">
                            <span className="text-muted">用户名（可选，默认读 ssh config）</span>
                            <input
                              type="text"
                              value={form.sshUser}
                              onChange={(e) => setForm({ ...form, sshUser: e.target.value })}
                              placeholder="devuser"
                              className="w-full rounded border border-border bg-background px-2.5 py-1.5 font-mono text-foreground outline-none focus:border-accent"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-muted">端口（可选）</span>
                            <input
                              type="number"
                              value={form.sshPort}
                              onChange={(e) => setForm({ ...form, sshPort: e.target.value })}
                              placeholder="22"
                              className="w-full rounded border border-border bg-background px-2.5 py-1.5 font-mono text-foreground outline-none focus:border-accent"
                            />
                          </label>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <span className="text-muted">{form.agentKind === "acp" ? "可信 ACP 可执行文件（绝对路径）" : (form.agentKind === "agy" ? "AGY" : "Codex") + " 路径（留空自动探测）"}</span>
                          <input
                            type="text"
                            value={form.codexPath}
                            onChange={(e) => setForm({ ...form, codexPath: e.target.value })}
                            placeholder={form.agentKind === "acp" ? "/usr/local/bin/agent" : "/home/devuser/.local/bin/" + form.agentKind}
                            className="w-full rounded border border-border bg-background px-2.5 py-1.5 font-mono text-foreground outline-none focus:border-accent"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-muted">默认项目目录（可选）</span>
                          <input
                            type="text"
                            value={form.defaultCwd}
                            onChange={(e) => setForm({ ...form, defaultCwd: e.target.value })}
                            placeholder="/home/devuser"
                            className="w-full rounded border border-border bg-background px-2.5 py-1.5 font-mono text-foreground outline-none focus:border-accent"
                          />
                        </label>
                      </div>

                      {form.agentKind === "codex" && <label className="block space-y-1">
                        <span>账号目录 · CODEX_HOME（可选）</span>
                        <input className="fc-field" value={form.options.codexHome ?? ""} placeholder="留空沿用默认账号，或填写目标主机上已登录的独立目录" onChange={e=>setForm({...form,options:{...form.options,codexHome:e.target.value}})} />
                        <span className="text-subtle">先在对应主机用官方 CLI 登录。每个账号新建一个环境，名称用作账号别名。</span>
                      </label>}
                      {form.agentKind === "acp" && <label className="block space-y-1">
                        <span>启动参数（空格分隔）</span>
                        <input className="fc-field" value={form.args} placeholder="例如 acp 或 --stdio，独立适配器可留空" onChange={e=>setForm({...form,args:e.target.value})}/>
                        <span className="text-subtle">上方需填可信程序的绝对路径。仅使用已登录的 ACP v1 程序，沿用其模型与权限，请勿填密钥。部分程序不支持历史。</span>
                      </label>}
                      {form.agentKind === "agy" && <p className="text-subtle">AGY 沿用主机用户的官方登录。不同账号请使用独立系统用户或主机。</p>}
                      <div className="grid gap-2">
                        {form.kind==="ssh" && <label><input type="checkbox" checked={!!form.options.persistent} onChange={e=>setForm({...form,options:{...form.options,persistent:e.target.checked}})}/> SSH 断线保活 · Linux 和 Mac 需 Python 3，断网最多等待 12 小时。主动断开结束进程，退出应用后不能接回。重新连接后生效。</label>}
                        <label><input type="checkbox" checked={!form.options.desktopOnly} onChange={e=>setForm({...form,options:{...form.options,desktopOnly:!e.target.checked}})}/> 允许已配对手机访问此环境的会话、文件和审批</label>
                        {!form.options.desktopOnly && <label><input type="checkbox" checked={!!form.options.lanOnly} onChange={e=>setForm({...form,options:{...form.options,lanOnly:e.target.checked}})}/> 仅允许私网地址直连，禁止中继与回环隧道</label>}
                        <label><input type="checkbox" checked={!!form.options.work} onChange={e=>setForm({...form,options:{...form.options,work:e.target.checked}})}/> 在环境栏用橙色标记工作账号</label>
                        <label>静音项目（每行一个完整目录，关闭桌面和 iOS 提醒）
                          <textarea className="fc-field" rows={2} value={form.options.mutedProjects?.join("\n")??""} onChange={e=>setForm({...form,options:{...form.options,mutedProjects:e.target.value.split("\n")}})}/>
                        </label>
                        {!form.options.desktopOnly && !form.options.lanOnly && <label><input type="checkbox" checked={!!form.options.push} onChange={e=>setForm({...form,options:{...form.options,push:e.target.checked}})}/> 允许 iOS 推送状态提醒（需要本机 APNs 提供程序）</label>}
                      </div>
                      {form.agentKind === "codex" && <label className="flex items-start gap-2 rounded border border-border bg-background p-2.5">
                        <input
                          type="checkbox"
                          checked={form.useDaemonProxy}
                          onChange={(e) => setForm({ ...form, useDaemonProxy: e.target.checked })}
                          className="mt-0.5 accent-accent"
                        />
                        <div className="space-y-0.5">
                          <div className="font-medium text-foreground">
                            启用官方 Daemon 持久化代理模式 (`codex app-server proxy`)
                          </div>
                          <div className="text-[11px] text-subtle">
                            仅当目标环境已提前运行 `codex app-server daemon start` 时开启；默认直连模式下 SSH 断开会终止本次直连进程。
                          </div>
                        </div>
                      </label>}

                      {formError && (
                        <div className="rounded border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-danger">
                          {formError}
                        </div>
                      )}

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded border border-border px-3 py-1 text-muted hover:bg-surface-hover"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSave()}
                          className="rounded bg-accent px-3 py-1 font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
                        >
                          {saving ? "保存中..." : "保存并检测"}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 环境列表 */}
                  <div className="space-y-2.5">
                    {profiles.map((p) => {
                      const probe = probeResults[p.id];
                      return (
                        <div
                          key={p.id}
                          className="rounded-lg border border-border bg-background p-3.5"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                                {p.kind === "ssh" ? (
                                  <Server className="h-3.5 w-3.5 text-accent" />
                                ) : (
                                  <Laptop className="h-3.5 w-3.5 text-muted" />
                                )}
                                <span>{p.name}</span>
                                <span className="rounded-full bg-surface-elevated px-2 py-0.5 font-mono text-[10px] font-medium uppercase text-muted">
                                  {p.agentKind === "acp" ? "ACP" : p.agentKind === "agy" ? "AGY" : "Codex"}
                                </span>
                                {p.useDaemonProxy && (
                                  <span className="rounded bg-accent-subtle px-1.5 py-0.5 text-[10px] text-accent">
                                    Daemon Proxy
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[11px] text-subtle">
                                {p.kind === "ssh"
                                  ? `ssh://${p.sshUser ? `${p.sshUser}@` : ""}${p.sshHost}${p.sshPort ? `:${p.sshPort}` : ""}`
                                  : "local://localhost"}
                                {p.codexPath ? ` · ${p.codexPath}` : ` · 自动探测 ${p.agentKind ?? "codex"}`}
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                disabled={probingId === p.id}
                                onClick={() => void handleProbe(p.id)}
                                className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-muted hover:bg-surface-hover hover:text-foreground"
                              >
                                {probingId === p.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <RefreshCw className="h-3 w-3" />
                                )}
                                测试
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  void onConnectProfile(p.id);
                                  onOpenChange(false);
                                }}
                                className="rounded bg-surface-elevated px-2 py-1 font-medium text-foreground hover:bg-surface-hover"
                              >
                                连接
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditProfile(p)}
                                className="rounded border border-border px-2 py-1 text-muted hover:bg-surface-hover"
                              >
                                编辑
                              </button>
                              {profiles.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => void onDeleteProfile(p.id)}
                                  className="rounded p-1 text-subtle hover:text-danger"
                                  title="删除环境"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          {probe && (
                            <div
                              className={`mt-2.5 flex items-start gap-2 rounded border px-2.5 py-2 text-[11.5px] ${
                                probe.ok
                                  ? "border-success/30 bg-success/10 text-foreground"
                                  : "border-danger/30 bg-danger/10 text-danger"
                              }`}
                            >
                              {probe.ok ? (
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                              ) : (
                                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
                              )}
                              <div className="space-y-0.5">
                                <div>{probe.message}</div>
                                {probe.ok && (
                                  <div className="font-mono text-[10.5px] text-muted">
                                    主机：{probe.remoteHostname ?? "--"} ({probe.remoteOs ?? "--"}) ·
                                    Daemon 支持：{probe.supportsDaemon ? "是" : "否"}
                                  </div>
                                )}
                                {probe.diagnosticDetail && (
                                  <div className="font-mono text-[10.5px] opacity-80">
                                    {probe.diagnosticDetail}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {tab === "appearance" && (
                <div className="space-y-5">
                  <div className="space-y-2">
                    <div className="font-medium text-foreground">主题模式</div>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          ["system", "跟随系统"],
                          ["light", "浅色模式"],
                          ["dark", "深色模式"],
                        ] as Array<[ThemeMode, string]>
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => void onUpdatePreferences({ theme: mode })}
                          className={`rounded-md border px-3 py-2 text-center transition-colors ${
                            preferences.theme === mode
                              ? "border-accent bg-accent-subtle font-medium text-accent"
                              : "border-border bg-background text-foreground hover:bg-surface-hover"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="font-medium text-foreground">对话阅读宽度</div>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          ["comfortable", "舒适居中"],
                          ["wide", "宽屏阅读"],
                          ["full", "全宽铺满"],
                        ] as Array<[ContentWidthMode, string]>
                      ).map(([mode, label]) => {
                        const current = preferences.contentWidth ?? "comfortable";
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => void onUpdatePreferences({ contentWidth: mode })}
                            className={`rounded-md border px-3 py-2 text-center transition-colors ${
                              current === mode
                                ? "border-accent bg-accent-subtle font-medium text-accent"
                                : "border-border bg-background text-foreground hover:bg-surface-hover"
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-foreground">正文字号</span>
                      <span className="font-mono text-muted">{preferences.fontSize}px</span>
                    </div>
                    <input
                      type="range"
                      min={12}
                      max={18}
                      step={1}
                      value={preferences.fontSize}
                      onChange={(e) =>
                        void onUpdatePreferences({ fontSize: Number(e.target.value) })
                      }
                      className="w-full accent-accent"
                    />
                  </div>

                  <label className="block space-y-1.5">
                    <span className="font-medium text-foreground">等宽代码字体栈</span>
                    <input
                      type="text"
                      value={preferences.codeFontFamily}
                      onChange={(e) =>
                        void onUpdatePreferences({ codeFontFamily: e.target.value })
                      }
                      className="w-full rounded border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground outline-none focus:border-accent"
                    />
                  </label>

                  <label className="flex items-center justify-between rounded border border-border bg-background p-3">
                    <div>
                      <div className="font-medium text-foreground">macOS 原生桌面通知</div>
                      <div className="text-[11px] text-subtle">
                        后台任务完成或收到权限审批请求时发送系统通知
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={preferences.desktopNotifications}
                      onChange={(e) =>
                        void onUpdatePreferences({ desktopNotifications: e.target.checked })
                      }
                      className="h-4 w-4 accent-accent"
                    />
                  </label>
                </div>
              )}

              {tab === "diagnostics" && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-muted">
                      所有日志均在 Rust 侧自动脱敏（邮箱、Bearer Token、API Key）。
                    </span>
                    <div className="flex shrink-0 gap-1.5">
                      <button
                        type="button"
                        onClick={() => void onRefreshDiagnostics()}
                        className="shrink-0 whitespace-nowrap rounded border border-border px-2.5 py-1 hover:bg-surface-hover"
                      >
                        刷新
                      </button>
                      <button
                        type="button"
                        onClick={() => void onClearDiagnostics()}
                        className="shrink-0 whitespace-nowrap rounded border border-border px-2.5 py-1 text-danger hover:bg-danger/10"
                      >
                        清空
                      </button>
                    </div>
                  </div>
                  <div className="max-h-96 space-y-1 overflow-y-auto rounded border border-border bg-background p-2.5 font-mono text-[11px]">
                    {diagnostics.length === 0 ? (
                      <div className="py-6 text-center text-subtle">暂无诊断记录</div>
                    ) : (
                      diagnostics.map((d, idx) => (
                        <div key={idx} className="flex gap-2 border-b border-border/40 py-1 last:border-b-0">
                          <span className="shrink-0 text-subtle">
                            {d.timestamp.slice(11, 19)}
                          </span>
                          <span
                            className={`w-10 shrink-0 uppercase ${
                              d.level === "error"
                                ? "text-danger"
                                : d.level === "warn"
                                  ? "text-warning"
                                  : "text-accent"
                            }`}
                          >
                            {d.level}
                          </span>
                          <span className="shrink-0 text-muted">[{d.category}]</span>
                          <span className="break-all text-foreground">{d.message}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {tab === "companion" && <CompanionSettingsTab sshHosts={sshHosts} />}

              {tab === "privacy" && (
                <div className="space-y-3 leading-relaxed text-muted">
                  <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/10 p-3 text-foreground">
                    <ShieldCheck className="h-5 w-5 shrink-0 text-success" />
                    <div>
                      <div className="font-semibold">FeatherCode 默认零遥测 · 零额外模型调用</div>
                      <div className="text-[11px] text-muted">
                        纯本地 Tauri 2 + Rust 桌面客户端，不连接任何第三方中继、统计或广告服务。
                      </div>
                    </div>
                  </div>
                  <ul className="list-disc space-y-1.5 pl-5">
                    <li>
                      不读取、不解析、不复制、不上传{" "}
                      <code className="rounded bg-surface-elevated px-1 py-0.5 font-mono text-[11px]">
                        ~/.codex/auth.json
                      </code>
                      、SSH 私钥或浏览器 Cookie。
                    </li>
                    <li>不自动生成标题、总结或翻译，绝不在你的 Prompt 中注入隐藏提示词。</li>
                    <li>
                      默认不开放任何本地或公网 HTTP/WebSocket 端口；仅当你在「远程伴侣」中显式开启时监听本机{" "}
                      <code className="rounded bg-surface-elevated px-1 py-0.5 font-mono text-[11px]">
                        127.0.0.1
                      </code>
                      ，绝不直接绑定{" "}
                      <code className="rounded bg-surface-elevated px-1 py-0.5 font-mono text-[11px]">
                        0.0.0.0
                      </code>
                      。
                    </li>
                    <li>
                      SSH 通道严格保留 OpenSSH{" "}
                      <code className="rounded bg-surface-elevated px-1 py-0.5 font-mono text-[11px]">
                        StrictHostKeyChecking
                      </code>
                      ，所有命令使用参数数组执行。
                    </li>
                    <li>
                      独立网络边界说明：官方{" "}
                      <code className="rounded bg-surface-elevated px-1 py-0.5 font-mono text-[11px]">
                        codex app-server
                      </code>{" "}
                      自身的模型推理请求及你明确配置的 MCP 服务网络访问由官方 Codex CLI 独立管理，不受本客户端代理。
                    </li>
                  </ul>
                </div>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
