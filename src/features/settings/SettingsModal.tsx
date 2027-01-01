import { titleModel } from "@/services/titleModel";
import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Laptop,
  Server,
  Plus,
  RefreshCw,
  Trash2,
  X,
  ChevronLeft,
  ChevronRight,
  Puzzle,
  Palette,
  Search,
  ShieldCheck,
  Smartphone,
  Clock3,
  Bell,
  Monitor,
  Activity,
  Check,
  Sun,
  Moon,
} from "lucide-react";
import { AgentIcon } from "@/components/AgentIcon";
import { Schedules } from "@/features/overview/Schedules";
import { useAppStore } from "@/stores/useAppStore";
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

const navigation = [
  ["appearance", "外观", Palette, "主题 字号 宽度 代码 字体 深色 浅色"],
  ["alerts", "通知", Bell, "提醒 macOS 审批 消息"],
  ["environments", "Agent 与环境", Server, "账号 SSH 主机 Codex AGY ACP 远程连接 模型 目录 保活 工作"],
  ["tools", "工具模型", Activity, "Codex AGY 标题 总结 Luna Helium 思考"],
  ["extension", "浏览器扩展", Puzzle, "安装 Chrome Edge ChatGPT 网页 工作流 交接"],
  ["schedule", "定时任务", Clock3, "自动化 每天 每周 计划"],
  ["companion", "远程访问", Smartphone, "手机 伴侣 配对 二维码 中继 局域网 iOS"],
  ["privacy", "隐私与权限", ShieldCheck, "安全 遥测 凭证"],
  ["diagnostics", "诊断", Activity, "日志 错误 运行"],
] as const;
type SettingsTab = (typeof navigation)[number][0];
function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <input
      type="checkbox"
      role="switch"
      className="studio-switch"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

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
  const runtimes = useAppStore((s) => s.envStates);
  const [tab, setTab] = useState<SettingsTab>("environments");
  const [query, search] = useState("");
  const [deleting, confirm] = useState(false);
  const [page, go] = useState(0);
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
    kind: "local",
    agentKind: "codex",
    sshHost: "",
    sshUser: "",
    sshPort: "",
    codexPath: "",
    defaultCwd: "",
    options: { desktopOnly: true },
    args: "",
    useDaemonProxy: false,
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [probeResults, setProbeResults] = useState<Record<string, EnvironmentProbeResult>>({});

  const refreshRef = React.useRef(onRefreshDiagnostics);
  useEffect(() => {
    refreshRef.current = onRefreshDiagnostics;
  }, [onRefreshDiagnostics]);
  useEffect(() => {
    if (open && tab === "diagnostics") void refreshRef.current();
  }, [open, tab]);

  const startNewProfile = () => {
    go(0);
    confirm(false);
    setEditingId("__new__");
    setFormError(null);
    setForm({
      name: "",
      kind: "local",
      agentKind: "codex",
      sshHost: "",
      sshUser: "",
      sshPort: "",
      codexPath: "",
      defaultCwd: "",
      options: { desktopOnly: true },
      args: "",
      useDaemonProxy: false,
    });
  };

  const startEditProfile = (p: EnvProfile) => {
    go(0);
    confirm(false);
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
      options: p.options ?? {},
      args: p.options?.acpArgs?.join(" ") ?? "",
      useDaemonProxy: p.useDaemonProxy,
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
          mutedProjects: form.options.mutedProjects?.map((path) => path.trim()).filter(Boolean) ?? [],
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
    } catch (e) {
      setFormError(String(e));
    } finally {
      setProbingId(null);
    }
  };

  const existing = !!editingId && editingId !== "__new__";
  const title = navigation.find((item) => item[0] === tab)![1];
  const matches = navigation.filter(([, name, , tags]) =>
    (name + " " + tags).toLowerCase().includes(query.toLowerCase().trim()),
  );
  const options = form.options;
  const patch = (data: Partial<typeof form>) => setForm({ ...form, ...data });
  const option = (data: Partial<typeof options>) => patch({ options: { ...options, ...data } });
  function navigate(next: SettingsTab) {
    setTab(next);
    search("");
    setFormError(null);
  }
  const select = async (env: string, id: string) => {
    onOpenChange(false);
    await onConnectProfile(env);
    if (useAppStore.getState().activeEnvId === env) await useAppStore.getState().selectThread(env, id);
  };
  const editor = tab === "environments" && editingId;
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="studio-scrim" />
        <Dialog.Content
          aria-describedby={undefined}
          className="studio prefs"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <aside>
            <Dialog.Title className="px-2 pb-4 text-base font-semibold">设置</Dialog.Title>
            <label className="studio-search">
              <Search />
              <input
                aria-label="搜索设置"
                value={query}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229 && matches.length)
                    navigate(matches[0][0]);
                }}
                placeholder="搜索设置"
              />
              {query && (
                <button aria-label="清除搜索" onClick={() => search("")}>
                  <X />
                </button>
              )}
            </label>
            <nav>
              {matches.map(([id, label, Icon]) => (
                <React.Fragment key={id}>
                  {!query && ["appearance", "environments", "privacy"].includes(id) && (
                    <h3 className="studio-caption">
                      {id === "appearance" ? "偏好设置" : id === "environments" ? "工作区" : "系统"}
                    </h3>
                  )}
                  <button aria-pressed={tab === id} onClick={() => navigate(id)}>
                    <Icon />
                    {label}
                  </button>
                </React.Fragment>
              ))}
              {!matches.length && <p className="p-3 text-xs text-subtle">未找到相关设置</p>}
            </nav>
            <div className="studio-row mt-auto px-2 pt-5 text-xs text-subtle">
              <Laptop />
              FeatherCode
            </div>
          </aside>
          <main>
            <header className="studio-row">
              {editor && (
                <button
                  title="返回环境列表"
                  className="studio-icon"
                  onClick={() => {
                    setEditingId(null);
                    setFormError(null);
                  }}
                >
                  <ChevronLeft />
                </button>
              )}
              <h2 className="mr-auto truncate">
                {editor ? (existing ? form.name || "编辑环境" : "添加环境") : title}
              </h2>
              {tab === "environments" && !editingId && (
                <button className="studio-btn" onClick={startNewProfile}>
                  <Plus />
                  添加环境
                </button>
              )}
              <Dialog.Close className="studio-icon ml-2" aria-label="关闭设置">
                <X />
              </Dialog.Close>
            </header>
            <div className="studio-scroll prefs-page" key={tab + editingId + page}>
              {formError && (
                <div role="alert" className="mb-3 text-danger">
                  {formError}
                </div>
              )}
              {tab === "environments" && !editingId && (
                <>
                  {(["local", "ssh"] as EnvKind[]).map((kind) => {
                    const group = profiles.filter((p) => p.kind === kind);
                    return (
                      <section key={kind}>
                        <h3 className="studio-caption studio-row">
                          {kind === "local" ? (
                            <>
                              <Laptop />
                              本机
                            </>
                          ) : (
                            <>
                              <Server />
                              远程主机
                            </>
                          )}
                        </h3>
                        <div className="pref-group">
                          {group.map((p) => {
                            const probe = probeResults[p.id];
                            return (
                              <div key={p.id} className="env-profile">
                                <div className="studio-row">
                                  <button className="env-name" onClick={() => startEditProfile(p)}>
                                    <span className={"engine-mark " + p.agentKind}>
                                      <AgentIcon kind={p.agentKind} className="" />
                                    </span>
                                    <div className="min-w-0">
                                      <strong className="block truncate">
                                        {p.name}{" "}
                                        {p.options?.work && <small className="text-warning">工作</small>}
                                      </strong>
                                      <span className="block truncate text-xs text-subtle">
                                        {p.agentKind === "agy"
                                          ? "Antigravity"
                                          : p.agentKind === "acp"
                                            ? "ACP"
                                            : "Codex"}{" "}
                                        · {kind === "local" ? "Mac" : p.sshHost} ·{" "}
                                        {p.options?.desktopOnly
                                          ? "仅桌面"
                                          : p.options?.lanOnly
                                            ? "仅局域网"
                                            : "允许手机"}
                                      </span>
                                    </div>
                                  </button>
                                  <button
                                    className="studio-icon"
                                    title="测试连接"
                                    disabled={!!probingId}
                                    onClick={() => void handleProbe(p.id)}
                                  >
                                    <RefreshCw className={probingId === p.id ? "animate-spin" : ""} />
                                  </button>
                                  <button
                                    className="studio-btn"
                                    onClick={() => {
                                      void onConnectProfile(p.id);
                                      onOpenChange(false);
                                    }}
                                  >
                                    打开
                                  </button>
                                  <button
                                    aria-label={"编辑 " + p.name}
                                    className="studio-icon"
                                    onClick={() => startEditProfile(p)}
                                  >
                                    <ChevronRight />
                                  </button>
                                </div>
                                {probe && (
                                  <details className="mt-2 break-all text-xs">
                                    <summary className={probe.ok ? "text-success" : "text-danger"}>
                                      {probe.message}
                                    </summary>
                                    <p>
                                      {[
                                        probe.codexVersion,
                                        probe.remoteHostname,
                                        probe.remoteOs,
                                        probe.supportsDaemon ? "支持 Daemon" : "",
                                        probe.diagnosticDetail,
                                      ]
                                        .filter(Boolean)
                                        .join(" · ")}
                                    </p>
                                  </details>
                                )}
                              </div>
                            );
                          })}
                          {!group.length && (
                            <button
                              className="env-name p-4"
                              onClick={() => {
                                startNewProfile();
                                setForm((prev) => ({ ...prev, kind }));
                              }}
                            >
                              <Plus />
                              {kind === "local" ? "添加本机环境" : "连接 SSH 主机"}
                            </button>
                          )}
                        </div>
                      </section>
                    );
                  })}
                  <p className="studio-help">
                    点击环境名称管理账号、连接和手机访问。为每个账号单独添加环境，项目和会话按环境保存。
                  </p>
                </>
              )}
              {editor && (
                <div className="studio-fields space-y-5">
                  <div className="studio-segment">
                    {["基本信息", "连接与账号", "权限与通知"].map((name, i) => (
                      <button key={name} aria-pressed={page === i} onClick={() => go(i)}>
                        {name}
                      </button>
                    ))}
                  </div>
                  {page === 0 && (
                    <>
                      <label>
                        环境名称
                        <input
                          placeholder="例如 个人 Mac"
                          value={form.name}
                          onChange={(e) => patch({ name: e.target.value })}
                        />
                      </label>
                      <fieldset disabled={existing} className="space-y-4">
                        <div className="grid grid-cols-2 gap-4">
                          <label>
                            Agent
                            <select
                              value={form.agentKind}
                              onChange={(e) =>
                                patch({ agentKind: e.target.value as AgentKind, codexPath: "" })
                              }
                            >
                              <option value="codex">Codex</option>
                              <option value="agy">Antigravity · AGY</option>
                              <option value="acp">通用 ACP</option>
                            </select>
                          </label>
                          <label>
                            运行位置
                            <select
                              value={form.kind}
                              onChange={(e) => patch({ kind: e.target.value as EnvKind })}
                            >
                              <option value="local">本机 Mac</option>
                              <option value="ssh">SSH 主机</option>
                            </select>
                          </label>
                        </div>
                        {form.kind === "ssh" && (
                          <>
                            <label>
                              SSH 主机
                              <input
                                list="host-list"
                                value={form.sshHost}
                                onChange={(e) => patch({ sshHost: e.target.value })}
                                placeholder="主机别名或地址"
                              />
                              <datalist id="host-list">
                                {sshHosts.map((h) => (
                                  <option key={h.alias} value={h.alias} />
                                ))}
                              </datalist>
                            </label>
                            <div className="grid grid-cols-2 gap-4">
                              <label>
                                用户
                                <input
                                  placeholder="跟随 SSH 配置"
                                  value={form.sshUser}
                                  onChange={(e) => patch({ sshUser: e.target.value })}
                                />
                              </label>
                              <label>
                                端口
                                <input
                                  type="number"
                                  min="1"
                                  max="65535"
                                  placeholder="跟随 SSH 配置"
                                  value={form.sshPort}
                                  onChange={(e) => patch({ sshPort: e.target.value })}
                                />
                              </label>
                            </div>
                          </>
                        )}
                      </fieldset>
                      {existing && <p className="studio-help">要更换主机、引擎或登录账号，请新建环境。</p>}
                      <label>
                        默认项目目录
                        <input
                          value={form.defaultCwd}
                          onChange={(e) => patch({ defaultCwd: e.target.value })}
                          placeholder={form.agentKind === "acp" ? "必填，使用绝对路径" : "可选"}
                        />
                      </label>
                      <div className="pref-group">
                        <label>
                          工作账号
                          <Toggle checked={!!options.work} onChange={(work) => option({ work })} />
                        </label>
                      </div>
                      {existing && profiles.length > 1 && (
                        <div className="studio-row">
                          <button
                            className="studio-btn text-danger"
                            onClick={() => {
                              if (!deleting) {
                                confirm(true);
                                return;
                              }
                              void onDeleteProfile(editingId!)
                                .then(() => setEditingId(null))
                                .catch((e) => setFormError(String(e)));
                            }}
                          >
                            <Trash2 />
                            {deleting ? "确认删除环境和定时任务" : "删除环境"}
                          </button>
                          {deleting && (
                            <button className="studio-btn" onClick={() => confirm(false)}>
                              取消
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                  {page === 1 && (
                    <>
                      <label>
                        可执行文件
                        <input
                          disabled={existing && form.agentKind === "acp"}
                          placeholder={
                            form.agentKind === "acp" ? "必填，填写可信 ACP 程序绝对路径" : "留空自动探测"
                          }
                          value={form.codexPath}
                          onChange={(e) => patch({ codexPath: e.target.value })}
                        />
                      </label>
                      {form.agentKind === "codex" && (
                        <label>
                          账号目录 · CODEX_HOME
                          <input
                            disabled={existing}
                            placeholder="留空沿用默认登录"
                            value={options.codexHome ?? ""}
                            onChange={(e) => option({ codexHome: e.target.value })}
                          />
                          <small>请先在对应主机使用官方 CLI 登录。</small>
                        </label>
                      )}
                      {form.agentKind === "acp" && (
                        <label>
                          启动参数
                          <input
                            disabled={existing}
                            value={form.args}
                            onChange={(e) => patch({ args: e.target.value })}
                            placeholder="例如 --stdio"
                          />
                          <small>仅支持已登录的 ACP v1 程序，参数用空格分隔，请勿填写密钥。</small>
                        </label>
                      )}
                      {form.agentKind === "agy" && (
                        <p className="studio-help">
                          AGY 使用主机用户的官方登录，多个账号请分配独立用户或主机。
                        </p>
                      )}
                      <div className="pref-group">
                        {form.kind === "ssh" && (
                          <label>
                            <span>
                              断线保活
                              <small>
                                Mac 和远程 Linux 需 Python 3。断网最多保留 12 小时，退出应用后无法接回。
                              </small>
                            </span>
                            <Toggle
                              checked={!!options.persistent}
                              onChange={(persistent) => option({ persistent })}
                            />
                          </label>
                        )}
                        {form.agentKind === "codex" && (
                          <label>
                            <span>
                              Daemon 代理<small>仅在目标主机已启动官方 Codex Daemon 时开启。</small>
                            </span>
                            <Toggle
                              checked={form.useDaemonProxy}
                              onChange={(useDaemonProxy) => patch({ useDaemonProxy })}
                            />
                          </label>
                        )}
                      </div>
                    </>
                  )}
                  {page === 2 && (
                    <>
                      <div className="pref-group">
                        <label>
                          <span>
                            允许手机访问<small>配对设备可读取会话、文件并处理审批。</small>
                          </span>
                          <Toggle
                            checked={!options.desktopOnly}
                            onChange={(v) => option({ desktopOnly: !v })}
                          />
                        </label>
                        {!options.desktopOnly && (
                          <label>
                            仅限局域网直连
                            <Toggle checked={!!options.lanOnly} onChange={(lanOnly) => option({ lanOnly })} />
                          </label>
                        )}
                        {!options.desktopOnly && !options.lanOnly && (
                          <label>
                            <span>
                              iOS 状态推送<small>需本机 APNs 服务及手机端授权。</small>
                            </span>
                            <Toggle checked={!!options.push} onChange={(push) => option({ push })} />
                          </label>
                        )}
                      </div>
                      <label>
                        静音项目
                        <textarea
                          rows={4}
                          value={options.mutedProjects?.join("\n") ?? ""}
                          placeholder="每行一个完整目录"
                          onChange={(e) => option({ mutedProjects: e.target.value.split("\n") })}
                        />
                        <small>这些项目不发送桌面和 iOS 状态提醒。</small>
                      </label>
                    </>
                  )}
                </div>
              )}
              {tab === "appearance" && (
                <>
                  <h3 className="studio-caption">主题</h3>
                  <div className="theme-picker">
                    {(
                      [
                        ["system", "跟随系统", Monitor],
                        ["light", "浅色", Sun],
                        ["dark", "深色", Moon],
                      ] as const
                    ).map(([key, name, Icon]) => (
                      <button
                        key={key}
                        aria-pressed={preferences.theme === key}
                        onClick={() => void onUpdatePreferences({ theme: key as ThemeMode })}
                      >
                        <div className={"theme-sample " + key}>
                          <div />
                          <i />
                          <i />
                          <i />
                        </div>
                        <span className="studio-row">
                          <Icon />
                          {name}
                          {preferences.theme === key && <Check className="ml-auto text-accent" />}
                        </span>
                      </button>
                    ))}
                  </div>
                  <h3 className="studio-caption mt-8">阅读与排版</h3>
                  <div className="pref-group">
                    <label>
                      对话宽度
                      <select
                        value={preferences.contentWidth ?? "comfortable"}
                        onChange={(e) =>
                          void onUpdatePreferences({ contentWidth: e.target.value as ContentWidthMode })
                        }
                      >
                        <option value="comfortable">舒适居中</option>
                        <option value="wide">宽屏阅读</option>
                        <option value="full">全宽铺满</option>
                      </select>
                    </label>
                    <label>
                      正文字号
                      <span className="studio-row">
                        <input
                          type="range"
                          min="12"
                          max="18"
                          value={preferences.fontSize}
                          onChange={(e) => void onUpdatePreferences({ fontSize: Number(e.target.value) })}
                        />
                        {preferences.fontSize} px
                      </span>
                    </label>
                    <label>
                      代码字体
                      <input
                        className="w-[62%] truncate text-right font-mono text-xs"
                        value={preferences.codeFontFamily}
                        onChange={(e) => void onUpdatePreferences({ codeFontFamily: e.target.value })}
                      />
                    </label>
                  </div>
                </>
              )}
              {tab === "tools" && (
                <>
                  <h3 className="studio-caption">自动总结会话标题</h3>
                  <div className="pref-group">
                    {(["codex", "agy"] as const).map(kind => (
                      <label key={kind}>
                        <span>
                          <span className="studio-row"><AgentIcon kind={kind} className="size-4" />
                            {kind === "codex" ? "Codex · GPT-5.6-Luna" : "AGY · Gemini Helium"}
                          </span>
                          <small>最低思考</small>
                        </span>
                        <Toggle checked={preferences.titleModels?.[kind] !== false}
                          onChange={enabled=>void onUpdatePreferences({titleModels:{...preferences.titleModels,[kind]:enabled}})} />
                      </label>
                    ))}
                  </div>
                  <p className="my-4 text-xs leading-5 text-muted">
                    每次新对话首次发送成功后，用同一环境的工具模型总结标题，额外消耗一次调用。
                    仅使用首条文字的前 1200 个字符，标题保存在本机。模型不可用时沿用原来的摘要。
                  </p>
                  <h3 className="studio-caption">各环境可用性</h3>
                  <div className="pref-group">
                    {profiles.filter(p=>p.agentKind!=="acp").map(p=>{
                      const runtime=runtimes[p.id];
                      const selected=titleModel(p.agentKind,runtime?.models??[]);
                      return <div key={p.id} className="studio-row justify-between">
                        <span>{p.name}</span><span className="text-xs text-muted">
                          {runtime?.connectionState!=="connected"?"连接后检查":selected?selected.model+" · "+selected.effort:"未提供指定模型或思考档位"}
                        </span>
                      </div>;
                    })}
                  </div>
                </>
              )}
              {tab === "alerts" && (
                <>
                  <h3 className="studio-caption">系统通知</h3>
                  <div className="pref-group">
                    <label>
                      <span>
                        桌面提醒<small>任务完成或需要审批时通知我。</small>
                      </span>
                      <Toggle
                        checked={preferences.desktopNotifications}
                        onChange={(desktopNotifications) =>
                          void onUpdatePreferences({ desktopNotifications })
                        }
                      />
                    </label>
                  </div>
                  <h3 className="studio-caption">按环境管理</h3>
                  <div className="pref-group">
                    {profiles.map((p) => (
                      <button
                        className="env-name"
                        key={p.id}
                        onClick={() => {
                          startEditProfile(p);
                          navigate("environments");
                          go(2);
                        }}
                      >
                        <AgentIcon kind={p.agentKind} className="" />
                        {p.name}
                        <small className="ml-auto">{p.options?.mutedProjects?.length || 0} 个静音项目</small>
                        <ChevronRight />
                      </button>
                    ))}
                  </div>
                </>
              )}
              {tab === "extension" && <ExtensionSettings />}
              {tab === "schedule" && <Schedules select={select} active={open} />}
              {tab === "privacy" && (
                <div className="pref-group">
                  {[
                    [
                      "本机数据",
                      "环境、任务输入与交付结果保存在本机。删除任务记录不会删除引擎中的原始会话。",
                    ],
                    [
                      "模型调用",
                      "发送消息、启动卡片或小队、执行定时任务会触发调用。开启工具模型后，新会话会额外调用一次生成标题。工作账号的步骤结果不能跨环境交接。",
                    ],
                    ["登录与凭证", "由官方 CLI 管理登录，应用不读取登录文件、SSH 私钥或浏览器 Cookie。"],
                    ["远程访问", "手机访问默认在新环境关闭。启用局域网后，指定私网地址只接受加密连接。"],
                    ["遥测", "不收集使用统计，不上报错误。"],
                  ].map(([name, info]) => (
                    <div key={name}>
                      <strong>{name}</strong>
                      <small>{info}</small>
                    </div>
                  ))}
                </div>
              )}
              {tab === "companion" && <CompanionSettingsTab sshHosts={sshHosts} />}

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
                          <span className="shrink-0 text-subtle">{d.timestamp.slice(11, 19)}</span>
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
            </div>
            {editor && (
              <div className="studio-row justify-end border-t border-border px-7 py-4">
                <button className="studio-btn" disabled={saving} onClick={() => setEditingId(null)}>
                  取消
                </button>
                <button
                  className="studio-btn primary"
                  disabled={saving}
                  onClick={() => {
                    if (!form.name.trim() || (form.kind === "ssh" && !form.sshHost.trim())) {
                      go(0);
                      setFormError("请填写环境名称和主机");
                      return;
                    }
                    if (form.agentKind === "acp" && !form.defaultCwd) {
                      go(0);
                      setFormError("请选择 ACP 的默认项目");
                      return;
                    }
                    if (form.agentKind === "acp" && !form.codexPath) {
                      go(1);
                      return;
                    }
                    void handleSave();
                  }}
                >
                  {saving ? "保存中…" : form.agentKind === "acp" && !form.codexPath ? "下一步" : "保存并检测"}
                </button>
              </div>
            )}
          </main>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

function ExtensionSettings() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function install(browser: "chrome" | "edge") {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await codexService.installWebExtension(browser);
      localStorage.setItem("flow.browser", browser);
      setMessage("已在 Finder 选中扩展文件夹。如果管理页没有打开，请访问 " + browser + "://extensions/");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4">
      <h3 className="studio-caption">ChatGPT 网页交接 · 0.2.0</h3>
      <div className="pref-group">
        {(["chrome", "edge"] as const).map((browser) => (
          <div className="studio-row" key={browser}>
            <strong className="mr-auto">{browser === "chrome" ? "Google Chrome" : "Microsoft Edge"}</strong>
            <button className="studio-btn" disabled={busy} onClick={() => void install(browser)}>
              安装扩展
            </button>
          </div>
        ))}
      </div>
      {message && (
        <p role="status" className="studio-help">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <p className="studio-help">
        首次安装时，开启浏览器扩展管理页的开发者模式，把选中的文件夹拖到该页。也可用「加载已解压的扩展程序」选择它。安装后请保留该文件夹。
      </p>
      <h3 className="studio-caption pt-3">使用方式</h3>
      <div className="pref-group">
        <div>
          <strong>打开并预填</strong>
          <small>从工作流打开专用标签页，核对指令后自行发送。</small>
        </div>
        <div>
          <strong>交回 FeatherCode</strong>
          <small>点击一条回复下的按钮直接继续，后续 Agent 可能消耗额度。选区右键交回则可先编辑。</small>
        </div>
      </div>
      <p className="studio-help">
        扩展仅连接本机和 chatgpt.com。单次交接有效期为一小时，不读取 Cookie，不在后台收集回复。
      </p>
    </section>
  );
}
