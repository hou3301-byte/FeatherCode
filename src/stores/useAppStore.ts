import { titleModel } from "@/services/titleModel";
import { collectKnownThreadPaths, resolvePathFromKnownThreadFiles } from "@/utils/pathMatch";
import { create } from "zustand";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { codexService, isTauriRuntime, subscribeAppEvents } from "@/services/codexService";
import { terminalBus } from "@/services/terminalBus";
import {
  createEmptyEnvRuntimeState,
  reduceAppEvent,
  type EnvRuntimeState,
} from "@/stores/eventReducer";
import type {
  AppEvent,
  AppUiPreferences,
  ApprovalPolicyOption,
  CodexModel,
  ComposerAttachment,
  DiagnosticEntry,
  EnvProfile,
  GitWorkspaceSnapshot,
  McpServerStatusItem,
  PendingServerRequest,
  RightPanelTab,
  SandboxModeOption,
  SkillMetadataItem,
  SshHostEntry,
  ThreadLocalMeta,
  ThreadSummary,
  TurnRecord,
  WorkspaceProject,
} from "@/types/codex";

export interface ThreadRuntimeSettings {
  model: string | null;
  effort: string | null;
  serviceTier: string | null; // "priority" for Fast, null for default
  approvalPolicy: ApprovalPolicyOption;
  sandboxMode: SandboxModeOption;
}

export interface QueuedMessage {
  id: string;
  text: string;
  attachments: ComposerAttachment[];
  imageCount?: number;
  createdAt: number;
}

const LOCAL_ARCHIVED_STORAGE_KEY = "feathercode.localArchivedByEnv.v1";
const HIDDEN_PROJECTS_STORAGE_KEY = "feathercode.hiddenProjectsByEnv.v1";
const SIDE_CHAT_THREADS_STORAGE_KEY = "feathercode.sideChatThreadsByEnv.v1";
const SIDE_CHAT_INHERIT_STORAGE_KEY = "feathercode.sideChatInheritContext.v1";

function loadSideChatInheritPref(): boolean {
  try {
    const raw = window.localStorage.getItem(SIDE_CHAT_INHERIT_STORAGE_KEY);
    if (raw === "false") return false;
    return true; // 默认开启上下文继承，避免半句划词失去背景
  } catch {
    return true;
  }
}

function saveSideChatInheritPref(val: boolean) {
  try {
    window.localStorage.setItem(SIDE_CHAT_INHERIT_STORAGE_KEY, val ? "true" : "false");
  } catch {
    // ignore
  }
}

function normalizeProjectPath(p: string): string {
  const trimmed = p.trim();
  return trimmed.length > 1 ? trimmed.replace(/\/+$/, "") : trimmed;
}

function loadLocalArchivedByEnv(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(LOCAL_ARCHIVED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(v)) {
        out[k] = v.filter((x): x is string => typeof x === "string");
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveLocalArchivedByEnv(map: Record<string, string[]>) {
  try {
    window.localStorage.setItem(LOCAL_ARCHIVED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 忽略隐私模式或配额异常
  }
}

function loadHiddenProjectsByEnv(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(HIDDEN_PROJECTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(v)) {
        out[k] = v
          .filter((x): x is string => typeof x === "string")
          .map(normalizeProjectPath)
          .filter(Boolean);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveHiddenProjectsByEnv(map: Record<string, string[]>) {
  try {
    window.localStorage.setItem(HIDDEN_PROJECTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 忽略隐私模式或配额异常
  }
}

function loadSideChatThreadsByEnv(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(SIDE_CHAT_THREADS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(v)) {
        out[k] = v.filter((x): x is string => typeof x === "string");
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveSideChatThreadsByEnv(map: Record<string, string[]>) {
  try {
    window.localStorage.setItem(SIDE_CHAT_THREADS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 忽略隐私模式或配额异常
  }
}

const DEFAULT_PREFERENCES: AppUiPreferences = {
  theme: "system",
  fontSize: 14,
  codeFontFamily: '"SF Mono", Menlo, Monaco, ui-monospace, monospace',
  leftSidebarWidth: 268,
  leftSidebarOpen: true,
  rightSidebarWidth: 420,
  rightSidebarOpen: false,
  lastEnvId: null,
  lastProjectPathByEnv: {},
  desktopNotifications: true,
};

interface AppStoreState {
  initialized: boolean;
  preferences: AppUiPreferences;
  sshHosts: SshHostEntry[];
  envProfiles: EnvProfile[];
  activeEnvId: string | null;
  envStates: Record<string, EnvRuntimeState>;
  projectsByEnv: Record<string, WorkspaceProject[]>;
  hiddenProjectsByEnv: Record<string, string[]>;
  selectedProjectPathByEnv: Record<string, string | null>;
  draftSettingsByEnv: Record<string, ThreadRuntimeSettings>;
  threadMetaByEnv: Record<string, Record<string, ThreadLocalMeta>>;
  threadSettingsByKey: Record<string, ThreadRuntimeSettings>;
  queuedMessagesByThread: Record<string, QueuedMessage[]>;

  // 右侧与全局 UI 面板状态
  inspectorPinned: boolean;
  rightPanelTab: RightPanelTab;
  sideChatThreadIdByEnv: Record<string, string | null>;
  sideChatThreadIdsByEnv: Record<string, string[]>;
  sideChatQuotes: Array<{ id: number; text: string; source?: string; turnId?: string }>;
  sideChatInheritContext: boolean;
  gitSnapshotByKey: Record<string, GitWorkspaceSnapshot>;
  mcpServersByEnv: Record<string, McpServerStatusItem[]>;
  skillsByEnv: Record<string, SkillMetadataItem[]>;
  previewFile: {
    path: string;
    fileKind?: "text" | "image" | "pdf" | "binary" | "directory";
    mimeType?: string;
    content: string;
    dataBase64?: string | null;
    entries?: Array<{ name: string; path: string; isDirectory: boolean }>;
    truncated: boolean;
    sizeBytes: number;
  } | null;
  settingsOpen: boolean;
  commandPaletteOpen: boolean;
  searchQuery: string;
  showArchived: boolean;
  diagnostics: DiagnosticEntry[];
  toastMessage: { type: "info" | "error" | "success"; text: string } | null;
  writerLockConflict: {
    envId: string;
    threadId: string;
    text: string;
    attachments: ComposerAttachment[];
  } | null;

  // 核心动作
  bootstrap: () => Promise<void>;
  updatePreferences: (patch: Partial<AppUiPreferences>) => Promise<void>;
  setRightPanelTab: (tab: RightPanelTab, open?: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setSearchQuery: (q: string) => void;
  setShowArchived: (show: boolean) => void;
  showToast: (type: "info" | "error" | "success", text: string) => void;
  clearToast: () => void;
  clearWriterLockConflict: () => void;
  forkLockedThreadAndSend: () => Promise<void>;
  forkFromTurn: (envId: string, threadId: string, turnId: string) => Promise<void>;

  // 环境管理
  refreshEnvProfiles: () => Promise<void>;
  saveEnvProfile: (input: Parameters<typeof codexService.saveEnvProfile>[0]) => Promise<EnvProfile>;
  deleteEnvProfile: (envId: string) => Promise<void>;
  switchEnv: (envId: string) => Promise<void>;
  connectEnv: (envId: string, reuse?:boolean) => Promise<void>;
  disconnectEnv: (envId: string) => Promise<void>;

  // 项目管理
  addProject: (envId: string, path: string, name?: string) => Promise<void>;
  togglePinProject: (envId: string, project: WorkspaceProject) => Promise<void>;
  removeProject: (envId: string, path: string) => Promise<void>;
  selectProject: (envId: string, path: string | null) => Promise<void>;

  // 会话管理
  refreshThreads: (envId: string, opts?: { searchTerm?: string; archived?: boolean }) => Promise<void>;
  selectThread: (envId: string, threadId: string) => Promise<void>;
  syncThreadState: (envId: string, threadId: string) => Promise<void>;
  beginNewThread: (envId: string, cwd?: string | null) => void;
  moveThreadProject: (envId: string, threadId: string, cwd: string) => Promise<void>;
  createNewThread: (envId: string, cwd?: string | null) => Promise<string | null>;
  renameThread: (envId: string, threadId: string, name: string) => Promise<void>;
  archiveThread: (envId: string, threadId: string, archived: boolean) => Promise<void>;
  togglePinThread: (envId: string, threadId: string) => Promise<void>;
  saveThreadDraft: (envId: string, threadId: string, draft: string) => Promise<void>;
  compactActiveThread: () => Promise<void>;

  // 模型与轮次设置
  getThreadSettings: (envId: string, threadId: string | null) => ThreadRuntimeSettings;
  updateThreadSettings: (
    envId: string,
    threadId: string | null,
    patch: Partial<ThreadRuntimeSettings>
  ) => void;

  // 消息发送 / 追加 / 排队 / 中断 / 审批
  sendUserMessage: (payload: {
    text: string;
    attachments?: ComposerAttachment[];
    mode?: "auto" | "steer" | "queue";
    targetEnvId?: string;
    targetThreadId?: string;
  }) => Promise<void>;
  removeQueuedMessage: (threadId: string, msgId: string) => void;
  sendQueuedMessageNow: (threadId: string, msgId: string, interrupt?: boolean) => Promise<void>;
  interruptActiveTurn: () => Promise<void>;
  respondApprovalRequest: (req: PendingServerRequest, response: unknown) => Promise<void>;

  // 右侧侧边聊天（不污染主会话）
  openSideChatWithQuote: (payload: { text: string; source?: string; turnId?: string }) => void;
  removeSideChatQuote: (id: number) => void;
  clearSideChatQuotes: () => void;
  setSideChatInheritContext: (next: boolean) => void;
  resetSideChat: (envId: string) => void;
  promoteSideChatToMain: (envId: string) => Promise<void>;
  sendSideChatMessage: (text: string) => Promise<void>;
  interruptSideChat: () => Promise<void>;

  // 额度 / Git / MCP / Skills / 文件预览 / 诊断
  refreshRateLimits: (envId: string) => Promise<void>;
  refreshGitWorkspace: (envId: string, cwd: string) => Promise<void>;
  refreshMcpAndSkills: (envId: string, cwd?: string) => Promise<void>;
  openFilePreview: (envId: string, workspaceRoot: string, targetPath: string) => Promise<void>;
  openFileInSystem: (envId: string, workspaceRoot: string, targetPath: string) => Promise<void>;
  refreshDiagnostics: () => Promise<void>;
  clearDiagnostics: () => Promise<void>;
}

// 16ms 动画帧级事件合批缓冲，防止高频流式 token 引起 React 过度渲染
let eventBuffer: AppEvent[] = [];
let flushScheduled = false;

async function notifyNative(title: string, body: string, enabled: boolean) {
  if (!enabled || !isTauriRuntime() || getCurrentWindow().label !== "main") return;
  try {
    let granted = await isPermissionGranted();
    if (!granted) {
      const permission = await requestPermission();
      granted = permission === "granted";
    }
    if (granted) {
      sendNotification({ title, body });
    }
  } catch {
    // 通知失败不影响主流程
  }
}

async function updateDockBadge(pendingCount: number) {
  if (!isTauriRuntime()) return;
  try {
    const win = getCurrentWindow();
    await win.setBadgeCount(pendingCount > 0 ? pendingCount : undefined);
  } catch {
    // 忽略不支持的平台
  }
}

function buildSandboxPolicy(mode: SandboxModeOption, cwd: string | null) {
  if (mode === "default") return undefined;
  if (mode === "danger-full-access") return { type: "dangerFullAccess" };
  if (mode === "read-only") return { type: "readOnly", networkAccess: false };
  return {
    type: "workspaceWrite",
    writableRoots: cwd ? [cwd] : [],
    networkAccess: false,
    excludeTmpdirEnvVar: false,
    excludeSlashTmp: false,
  };
}

export const useAppStore = create<AppStoreState>((set, get) => {
  const titleRequests = new Map<string, symbol>();
  const labelThread = async (envId: string, threadId: string, customLabel: string) => {
    const prev = get().threadMetaByEnv[envId]?.[threadId];
    const next: ThreadLocalMeta = {
      pinned: prev?.pinned ?? false, unreadCompleted: prev?.unreadCompleted ?? false, draft: prev?.draft ?? "",
      envId, threadId, customLabel, updatedAt: Math.floor(Date.now() / 1000),
    };
    set((s) => ({threadMetaByEnv: {
      ...s.threadMetaByEnv, [envId]: {...s.threadMetaByEnv[envId], [threadId]: next},
    }}));
    if (isTauriRuntime()) await codexService.saveThreadMeta(next);
  };
  async function summarizeFirstMessage(envId: string, threadId: string, text: string) {
    const kind = get().envProfiles.find(p => p.id === envId)?.agentKind;
    if (!isTauriRuntime() || !text.trim() || (kind !== "codex" && kind !== "agy") ||
        get().preferences.titleModels?.[kind] === false) return;
    const selected = titleModel(kind, get().envStates[envId]?.models ?? []);
    const thread = () => get().envStates[envId]?.threads.find(t => t.id === threadId);
    const key = JSON.stringify([envId,threadId]);
    if (!selected || titleRequests.has(key) || get().threadMetaByEnv[envId]?.[threadId]?.customLabel || !thread()) return;
    const request = Symbol();
    titleRequests.set(key, request);
    try {
      const title = await codexService.summarizeTitle(envId, selected.model, selected.effort, Array.from(text).slice(0,1200).join(""));
      if (title && titleRequests.get(key) === request && thread() && !thread()?.archived &&
          get().preferences.titleModels?.[kind] !== false && !get().threadMetaByEnv[envId]?.[threadId]?.customLabel) {
        await labelThread(envId, threadId, title);
      }
    } catch {
      // Keep the local first-line preview. No retries or secondary model.
    } finally {
      if (titleRequests.get(key) === request) titleRequests.delete(key);
    }
  }
  const listRequests = new Map<string, number>();
  let previewSequence=0;
  const projectChanged = (envId: string, threadId: string, cwd: string) => {
    listRequests.set(envId, (listRequests.get(envId) ?? 0) + 1);
    const cur = get().envStates[envId];
    const thread = cur?.threads.find((t) => t.id === threadId);
    if (!thread || thread.cwd === cwd) return;
    set((s) => ({ envStates: { ...s.envStates, [envId]: {
      ...cur, threads: cur.threads.map((t) => t.id === threadId ? { ...t, cwd } : t),
    } } }));
    if (cur.activeThreadId === threadId) void get().selectProject(envId, cwd);
  };
  const flushEvents = () => {
    flushScheduled = false;
    if (eventBuffer.length === 0) return;
    const batch = eventBuffer;
    eventBuffer = [];

    for (const ev of batch) {
      if (ev.kind === "notification" && ev.method === "feathercode/threadProjectChanged" &&
          typeof ev.params.cwd === "string" && typeof ev.params.threadId === "string") {
        projectChanged(ev.envId, ev.params.threadId, ev.params.cwd);
      }
    }
    const prevState = get();
    let nextEnvStates = { ...prevState.envStates };
    let shouldOpenDiff = false;
    const completedThreadsToDequeue: Array<{ envId: string; threadId: string }> = [];
    const unreadToMark: Array<{ envId: string; threadId: string }> = [];
    let approvalToast: string | null = null;
    let nextQueuedByThread = prevState.queuedMessagesByThread;
    let queueUpdated = false;

    for (const ev of batch) {
      if (ev.kind === "notification" && ev.method === "feathercode/threadQueueChanged") {
        const tid = typeof ev.params.threadId === "string" ? ev.params.threadId : "";
        if (tid) {
          const list = Array.isArray(ev.params.queue)
            ? (
                ev.params.queue as Array<{
                  id: string;
                  text: string;
                  imageCount?: number;
                  createdAt: number;
                }>
              ).map((item) => ({
                id: item.id,
                text: item.text,
                attachments: [],
                imageCount: item.imageCount ?? 0,
                createdAt: item.createdAt,
              }))
            : [];
          nextQueuedByThread = {
            ...nextQueuedByThread,
            [JSON.stringify([ev.envId, tid])]: list,
          };
          queueUpdated = true;
        }
        continue;
      }
      const current = nextEnvStates[ev.envId] ?? createEmptyEnvRuntimeState(ev.envId);
      const updated = reduceAppEvent(current, ev);
      const shouldNotify = (threadId:string) => {
        const muted = prevState.envProfiles.find(p=>p.id===ev.envId)?.options?.mutedProjects;
        const cwd = updated.threads.find(t=>t.id===threadId)?.cwd;
        return prevState.preferences.desktopNotifications && (!muted?.length || (!!cwd && !muted.includes(cwd)));
      };
      nextEnvStates = { ...nextEnvStates, [ev.envId]: updated };

      if (ev.kind === "notification") {
        if (ev.method === "turn/diff/updated" && typeof ev.params.diff === "string" && ev.params.diff.trim()) {
          if (ev.envId === prevState.activeEnvId && ev.params.threadId === updated.activeThreadId &&
              !(prevState.preferences.rightSidebarOpen && (prevState.inspectorPinned || prevState.rightPanelTab === "files"))) {
            shouldOpenDiff = true;
          }
        }
        if (ev.method === "turn/completed") {
          const tid = String(ev.params.threadId ?? "");
          if (tid) {
            completedThreadsToDequeue.push({ envId: ev.envId, threadId: tid });
            if (ev.envId !== prevState.activeEnvId || tid !== updated.activeThreadId) {
              unreadToMark.push({ envId: ev.envId, threadId: tid });
            } else {
              void notifyNative("FeatherCode · 任务已完成", "当前会话轮次已执行完毕", shouldNotify(tid));
            }
          }
        }
      } else if (ev.kind === "serverRequest") {
        approvalToast = "收到新的审批或用户输入请求，请及时确认";
        void notifyNative("FeatherCode · 等待审批", "有任务需要你的确认", shouldNotify(String(ev.params.threadId??ev.params.sessionId??"")));
      }
    }

    // 统计全部环境待审批数量用于 Dock 角标
    const totalPending = Object.values(nextEnvStates).reduce(
      (sum, st) => sum + st.pendingRequests.length,
      0
    );
    void updateDockBadge(totalPending);

    set((s) => ({
      envStates: nextEnvStates,
      ...(queueUpdated ? { queuedMessagesByThread: nextQueuedByThread } : {}),
      preferences:
        shouldOpenDiff && !s.preferences.rightSidebarOpen
          ? { ...s.preferences, rightSidebarOpen: true }
          : s.preferences,
      rightPanelTab: shouldOpenDiff ? "diff" : s.rightPanelTab,
      toastMessage: approvalToast ? { type: "info", text: approvalToast } : s.toastMessage,
    }));

    // 标记后台未读完成
    for (const item of unreadToMark) {
      const metaMap = get().threadMetaByEnv[item.envId] ?? {};
      const existing = metaMap[item.threadId];
      const nextMeta: ThreadLocalMeta = {
        envId: item.envId,
        threadId: item.threadId,
        pinned: existing?.pinned ?? false,
        unreadCompleted: true,
        draft: existing?.draft ?? "",
        customLabel: existing?.customLabel ?? null,
        updatedAt: Math.floor(Date.now() / 1000),
      };
      set((s) => ({
        threadMetaByEnv: {
          ...s.threadMetaByEnv,
          [item.envId]: { ...(s.threadMetaByEnv[item.envId] ?? {}), [item.threadId]: nextMeta },
        },
      }));
      if (isTauriRuntime()) {
        void codexService.saveThreadMeta(nextMeta);
      }
    }

    // 轮次结束后自动刷新额度；非 Tauri 单测环境由前端兜底出队，Tauri 运行时由 Rust 宿主单一权威队列自动分发（桌面/iOS 同步且防重复）
    for (const done of completedThreadsToDequeue) {
      void get().refreshRateLimits(done.envId);
      if (!isTauriRuntime()) {
        const queueKey = JSON.stringify([done.envId, done.threadId]);
        const q = get().queuedMessagesByThread[queueKey];
        if (q && q.length > 0) {
          const [first, ...rest] = q;
          set((s) => ({
            queuedMessagesByThread: { ...s.queuedMessagesByThread, [queueKey]: rest },
          }));
          void get().sendUserMessage({
            text: first.text,
            attachments: first.attachments,
            mode: "auto",
            targetEnvId: done.envId,
            targetThreadId: done.threadId,
          });
        }
      }
    }
  };

  const enqueueAppEvent = (ev: AppEvent) => {
    // 终端字节流直通 xterm.js，不触发 React/Zustand 全局重渲染
    if (ev.kind === "terminalOutput") {
      terminalBus.emitOutput(ev.sessionId, ev.data);
      return;
    }
    if (ev.kind === "terminalExited") {
      terminalBus.emitExit(ev.sessionId);
      return;
    }
    eventBuffer.push(ev);
    if (!flushScheduled) {
      flushScheduled = true;
      // 使用 16ms setTimeout 替代 requestAnimationFrame，避免 macOS WKWebView 后台窗口或切换环境时被浏览器节流暂停
      setTimeout(flushEvents, 16);
    }
  };

  return {
    initialized: false,
    preferences: DEFAULT_PREFERENCES,
    sshHosts: [],
    envProfiles: [],
    activeEnvId: null,
    envStates: {},
    projectsByEnv: {},
    hiddenProjectsByEnv: loadHiddenProjectsByEnv(),
    selectedProjectPathByEnv: {},
    draftSettingsByEnv: {},
    threadMetaByEnv: {},
    threadSettingsByKey: {},
    queuedMessagesByThread: {},
    inspectorPinned: false,
    rightPanelTab: "diff",
    sideChatThreadIdByEnv: {},
    sideChatThreadIdsByEnv: loadSideChatThreadsByEnv(),
    sideChatQuotes: [],
    sideChatInheritContext: loadSideChatInheritPref(),
    gitSnapshotByKey: {},
    mcpServersByEnv: {},
    skillsByEnv: {},
    previewFile: null,
    settingsOpen: false,
    commandPaletteOpen: false,
    searchQuery: "",
    showArchived: false,
    diagnostics: [],
    toastMessage: null,
    writerLockConflict: null,

    bootstrap: async () => {
      if (get().initialized) return;

      if (!isTauriRuntime()) {
        set({ initialized: true });
        return;
      }

      await subscribeAppEvents(enqueueAppEvent);

      // 读取本地 UI 偏好与各会话独立模型/权限配置
      let prefs = { ...DEFAULT_PREFERENCES };
      let savedThreadSettings: Record<string, ThreadRuntimeSettings> = {};
      try {
        const [rawPref, rawThreadSettings] = await Promise.all([
          codexService.getPreference("ui_preferences"),
          codexService.getPreference("thread_settings_v1"),
        ]);
        if (rawPref) {
          prefs = { ...DEFAULT_PREFERENCES, ...JSON.parse(rawPref) };
        }
        if (rawThreadSettings) {
          const parsed = JSON.parse(rawThreadSettings);
          if (parsed && typeof parsed === "object") {
            savedThreadSettings = parsed as Record<string, ThreadRuntimeSettings>;
          }
        }
      } catch {
        // 使用默认偏好
      }

      const [sshHosts, profiles, initialQueues] = await Promise.all([
        codexService.listSshHosts().catch(() => []),
        codexService.listEnvProfiles().catch(() => []),
        codexService.listQueuedMessages().catch(() => ({})),
      ]);

      const queuedMessagesByThread: Record<string, QueuedMessage[]> = {};
      for (const [k, list] of Object.entries(initialQueues)) {
        if (Array.isArray(list)) {
          queuedMessagesByThread[k] = list.map((item) => ({
            id: item.id,
            text: item.text,
            attachments: [],
            imageCount: item.imageCount ?? 0,
            createdAt: item.createdAt,
          }));
        }
      }

      const targetEnvId =
        profiles.find((p) => p.id === prefs.lastEnvId)?.id ??
        profiles[0]?.id ??
        null;

      const envStates: Record<string, EnvRuntimeState> = {};
      for (const p of profiles) {
        envStates[p.id] = createEmptyEnvRuntimeState(p.id);
      }

      set({
        initialized: true,
        preferences: prefs,
        threadSettingsByKey: savedThreadSettings,
        sshHosts,
        envProfiles: profiles,
        activeEnvId: targetEnvId,
        envStates,
        queuedMessagesByThread,
        selectedProjectPathByEnv: prefs.lastProjectPathByEnv ?? {},
      });

      if (targetEnvId) {
        await get().switchEnv(targetEnvId);
      }
    },

    updatePreferences: async (patch) => {
      const next = { ...get().preferences, ...patch };
      set({ preferences: next });
      if (isTauriRuntime()) {
        await codexService.setPreference("ui_preferences", JSON.stringify(next)).catch(() => {});
      }
    },

    setRightPanelTab: (tab, open) => {
      set((s) => ({
        rightPanelTab: tab,
        preferences:
          open !== undefined ? { ...s.preferences, rightSidebarOpen: open } : s.preferences,
      }));
    },

    setSettingsOpen: (open) => set({ settingsOpen: open }),
    setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
    setSearchQuery: (searchQuery) => set({ searchQuery }),
    setShowArchived: (showArchived) => set({ showArchived }),
    showToast: (type, text) => set({ toastMessage: { type, text } }),
    clearToast: () => set({ toastMessage: null }),
    clearWriterLockConflict: () => set({ writerLockConflict: null }),

    forkFromTurn: async (envId, threadId, turnId) => {
      const env = get().envStates[envId];
      const profile = get().envProfiles.find((p) => p.id === envId);
      if (!profile || env?.connectionState !== "connected" || env.activeThreadId !== threadId ||
          get().activeEnvId !== envId) return;
      const turns = env.turnsByThread[threadId] ?? [];
      const target = turns.find((t) => t.id === turnId);
      const isAgy = profile.agentKind !== "codex";
      if (!target || target.status !== "completed" || target.error ||
          (isAgy && (target !== turns.at(-1) || !env.capabilities?.supportsThreadFork))) return;
      const source = env.threads.find((t) => t.id === threadId);
      const settings = get().getThreadSettings(envId, threadId);
      try {
        const { thread } = await codexService.forkThread({
          envId,
          threadId,
          lastTurnId: isAgy ? undefined : turnId,
          cwd: source?.cwd || profile.defaultCwd,
          model: settings.model,
          serviceTier: settings.serviceTier,
        });
        if (!thread?.id || thread.id === threadId) throw new Error("未返回独立的新会话");
        if (!isAgy && thread.turns?.at(-1)?.id !== turnId) throw new Error("分支截止轮次不匹配");

        const branch = {
          ...thread,
          forkedFromId: threadId,
          preview: thread.preview || source?.preview || source?.name || "会话分支",
        };
        // 新会话只沿用模型选择，权限与沙箱保持新会话默认值。
        const nextSettings = {
          ...get().threadSettingsByKey,
          [`${envId}:${thread.id}`]: {
            ...settings, approvalPolicy: "default" as const, sandboxMode: "default" as const,
          },
        };
        const cur = get().envStates[envId];
        if (!cur) return;
        set((s) => ({
          threadSettingsByKey: nextSettings,
          envStates: {
            ...s.envStates,
            [envId]: {
              ...cur,
              threads: [branch, ...cur.threads.filter((t) => t.id !== thread.id)],
              turnsByThread: thread.turns
                ? { ...cur.turnsByThread, [thread.id]: thread.turns }
                : cur.turnsByThread,
            },
          },
        }));
        if (isTauriRuntime()) {
          void codexService.setPreference("thread_settings_v1", JSON.stringify(nextSettings));
        }
        // 分支请求期间用户可能已经切到另一个项目或环境。
        if (get().activeEnvId !== envId || cur.activeThreadId !== threadId) return;
        await get().selectThread(envId, thread.id);
        const current = get().envStates[envId];
        if (get().activeEnvId === envId && current?.activeThreadId === thread.id && current.turnsByThread[thread.id]) {
          get().showToast("success", "已分支到新聊天");
        }
      } catch (err) {
        get().showToast("error", `创建分支失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },

    forkLockedThreadAndSend: async () => {
      const conflict = get().writerLockConflict;
      if (!conflict) return;
      const { envId, threadId, text, attachments } = conflict;
      const envState = get().envStates[envId];
      if (!envState || envState.connectionState !== "connected") {
        get().showToast("error", "当前环境未连接，无法派生新会话");
        return;
      }
      const summary = envState.threads.find((t) => t.id === threadId);
      const settings = get().getThreadSettings(envId, threadId);
      const cwd =
        summary?.cwd ??
        get().selectedProjectPathByEnv[envId] ??
        get().envProfiles.find((p) => p.id === envId)?.defaultCwd ??
        null;

      try {
        const res = await codexService.forkThread({
          envId,
          threadId,
          cwd,
          model: settings.model,
          serviceTier: settings.serviceTier,
          approvalPolicy:
            settings.approvalPolicy === "default" ? undefined : settings.approvalPolicy,
          sandbox: settings.sandboxMode === "default" ? undefined : settings.sandboxMode,
        });
        const forked = res.thread as ThreadSummary | undefined;
        if (!forked?.id) {
          get().showToast("error", "派生新会话失败：服务端未返回新会话 ID");
          return;
        }
        const turns = (forked.turns ?? envState.turnsByThread[threadId] ?? []) as TurnRecord[];
        const nextSettingsMap = {
          ...get().threadSettingsByKey,
          [`${envId}:${forked.id}`]: settings,
        };
        set((s) => {
          const cur = s.envStates[envId] ?? createEmptyEnvRuntimeState(envId);
          const exists = cur.threads.some((t) => t.id === forked.id);
          return {
            writerLockConflict: null,
            threadSettingsByKey: nextSettingsMap,
            envStates: {
              ...s.envStates,
              [envId]: {
                ...cur,
                activeThreadId: forked.id,
                threads: exists ? cur.threads : [{ ...forked, status: { type: "idle" } }, ...cur.threads],
                turnsByThread: { ...cur.turnsByThread, [forked.id]: turns },
              },
            },
          };
        });
        if (isTauriRuntime()) {
          void codexService.setPreference("thread_settings_v1", JSON.stringify(nextSettingsMap));
        }
        get().showToast("success", "已完整继承历史并派生新会话，正在继续发送...");
        await get().sendUserMessage({ text, attachments, mode: "auto" });
      } catch (e) {
        get().showToast("error", `派生新会话失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },

    refreshEnvProfiles: async () => {
      if (!isTauriRuntime()) return;
      const [sshHosts, envProfiles] = await Promise.all([
        codexService.listSshHosts(),
        codexService.listEnvProfiles(),
      ]);
      set((s) => {
        const nextStates = { ...s.envStates };
        for (const p of envProfiles) {
          if (!nextStates[p.id]) nextStates[p.id] = createEmptyEnvRuntimeState(p.id);
        }
        return { sshHosts, envProfiles, envStates: nextStates };
      });
    },

    saveEnvProfile: async (input) => {
      const saved = await codexService.saveEnvProfile(input);
      await get().refreshEnvProfiles();
      return saved;
    },

    deleteEnvProfile: async (envId) => {
      await codexService.deleteEnvProfile(envId);
      await get().refreshEnvProfiles();
      if (get().activeEnvId === envId) {
        const next = get().envProfiles[0]?.id ?? null;
        set({ activeEnvId: next });
        if (next) await get().switchEnv(next);
      }
    },

    switchEnv: async (envId) => {
      set({ activeEnvId: envId, previewFile: null });
      void get().updatePreferences({ lastEnvId: envId });

      // 加载该环境隔离的项目列表和本地会话元数据
      if (isTauriRuntime()) {
        const [projects, metaList] = await Promise.all([
          codexService.listProjects(envId).catch(() => []),
          codexService.listThreadMeta(envId).catch(() => []),
        ]);
        const metaMap: Record<string, ThreadLocalMeta> = {};
        for (const m of metaList) {
          metaMap[m.threadId] = m;
        }
        set((s) => ({
          projectsByEnv: { ...s.projectsByEnv, [envId]: projects },
          threadMetaByEnv: { ...s.threadMetaByEnv, [envId]: metaMap },
        }));
      }

      const envState = get().envStates[envId] ?? createEmptyEnvRuntimeState(envId);
      if (envState.connectionState !== "connected" && envState.connectionState !== "connecting") {
        await get().connectEnv(envId,true);
      } else if (envState.connectionState === "connected" && envState.threads.length === 0) {
        // 已连接且本地已有会话列表时不再强行刷新，避免打断/覆盖正在后台运行中的会话状态
        await get().refreshThreads(envId);
      }
    },

    connectEnv: async (envId,reuse=false) => {
      set((s) => ({
        envStates: {
          ...s.envStates,
          [envId]: {
            ...(s.envStates[envId] ?? createEmptyEnvRuntimeState(envId)),
            connectionState: "connecting",
            connectionDetail: "正在连接 Codex App Server...",
          },
        },
      }));

      try {
        const current = reuse && isTauriRuntime() ? await codexService.getEnvSnapshot(envId) : null;
        const snap = current?.state==="connected" ? current : await codexService.connectEnv(envId);
        set((s) => {
          const cur = s.envStates[envId] ?? createEmptyEnvRuntimeState(envId);
          return {
            envStates: {
              ...s.envStates,
              [envId]: {
                ...cur,
                connectionState: "connected",
                connectionDetail: `已连接 ${snap.capabilities.codexVersion ?? "Codex App Server"}`,
                lastExitEvent: null,
                resolvedCodexPath: snap.resolvedCodexPath,
                capabilities: snap.capabilities,
                account: snap.account,
                rateLimits: snap.rateLimits,
                models: (snap.models ?? []) as CodexModel[],
                config: (snap.config?.config as Record<string, unknown> | undefined) ?? null,
              },
            },
          };
        });

        await get().refreshThreads(envId);
        // 后台非阻塞加载 MCP / Skills 与当前项目 Git 状态
        const cwd =
          get().selectedProjectPathByEnv[envId] ??
          get().envProfiles.find((p) => p.id === envId)?.defaultCwd ??
          undefined;
        void get().refreshMcpAndSkills(envId, cwd);
        if (cwd) {
          void get().refreshGitWorkspace(envId, cwd);
        }
      } catch (e) {
        const errMsg = e instanceof Error ? e.message : String(e);
        set((s) => ({
          envStates: {
            ...s.envStates,
            [envId]: {
              ...(s.envStates[envId] ?? createEmptyEnvRuntimeState(envId)),
              connectionState: "error",
              connectionDetail: errMsg,
            },
          },
        }));
      }
    },

    disconnectEnv: async (envId) => {
      await codexService.disconnectEnv(envId);
      set((s) => ({
        envStates: {
          ...s.envStates,
          [envId]: {
            ...(s.envStates[envId] ?? createEmptyEnvRuntimeState(envId)),
            connectionState: "disconnected",
            connectionDetail: "已断开连接",
            pendingRequests: [],
          },
        },
      }));
    },

    addProject: async (envId, path, name) => {
      const norm = normalizeProjectPath(path);
      // 若此前从侧栏隐藏过该项目，重新手动添加时自动恢复显示
      const curHidden = get().hiddenProjectsByEnv[envId] ?? [];
      if (curHidden.includes(norm)) {
        const nextHiddenMap = {
          ...get().hiddenProjectsByEnv,
          [envId]: curHidden.filter((p) => p !== norm),
        };
        saveHiddenProjectsByEnv(nextHiddenMap);
        set({ hiddenProjectsByEnv: nextHiddenMap });
      }
      const saved = await codexService.saveProject(envId, norm, name, false);
      const list = await codexService.listProjects(envId);
      set((s) => ({
        projectsByEnv: { ...s.projectsByEnv, [envId]: list },
      }));
      await get().selectProject(envId, saved.path);
    },

    togglePinProject: async (envId, project) => {
      await codexService.saveProject(envId, project.path, project.name, !project.pinned);
      const list = await codexService.listProjects(envId);
      set((s) => ({
        projectsByEnv: { ...s.projectsByEnv, [envId]: list },
      }));
    },

    removeProject: async (envId, path) => {
      const norm = normalizeProjectPath(path);
      try {
        await codexService.deleteProject(envId, norm);
        if (norm !== path) {
          await codexService.deleteProject(envId, path).catch(() => {});
        }
      } catch {
        // 仅由历史会话自动出现的目录可能不在 projects 表中，忽略删除报错
      }
      const curHidden = new Set(get().hiddenProjectsByEnv[envId] ?? []);
      curHidden.add(norm);
      const nextHiddenMap = {
        ...get().hiddenProjectsByEnv,
        [envId]: Array.from(curHidden),
      };
      saveHiddenProjectsByEnv(nextHiddenMap);

      const list = isTauriRuntime()
        ? await codexService.listProjects(envId).catch(() => get().projectsByEnv[envId] ?? [])
        : (get().projectsByEnv[envId] ?? []).filter((p) => normalizeProjectPath(p.path) !== norm);

      set((s) => ({
        projectsByEnv: { ...s.projectsByEnv, [envId]: list },
        hiddenProjectsByEnv: nextHiddenMap,
        selectedProjectPathByEnv:
          s.selectedProjectPathByEnv[envId] &&
          normalizeProjectPath(s.selectedProjectPathByEnv[envId]!) === norm
            ? { ...s.selectedProjectPathByEnv, [envId]: null }
            : s.selectedProjectPathByEnv,
      }));
      get().showToast("info", "已从侧栏移除该项目");
    },

    selectProject: async (envId, path) => {
      if (get().activeEnvId === envId && path !== get().selectedProjectPathByEnv[envId]) {
        previewSequence++;
        set({ previewFile: null });
      }
      set((s) => ({
        selectedProjectPathByEnv: { ...s.selectedProjectPathByEnv, [envId]: path },
      }));
      const nextMap = { ...get().preferences.lastProjectPathByEnv };
      if (path) nextMap[envId] = path;
      else delete nextMap[envId];
      void get().updatePreferences({ lastProjectPathByEnv: nextMap });
      if (path && get().envStates[envId]?.connectionState === "connected") {
        void get().refreshGitWorkspace(envId, path);
        void get().refreshMcpAndSkills(envId, path);
      }
    },

    refreshThreads: async (envId, opts) => {
      if (get().envStates[envId]?.connectionState !== "connected") return;
      const request = (listRequests.get(envId) ?? 0) + 1;
      listRequests.set(envId, request);
      const wantArchived = opts?.archived ?? get().showArchived;
      const isAgy = get().envProfiles.find((p) => p.id === envId)?.agentKind !== "codex";
      const localArchivedSet = new Set(loadLocalArchivedByEnv()[envId] ?? []);
      try {
        const res = await codexService.listThreads({
          envId,
          searchTerm: opts?.searchTerm ?? (get().searchQuery || null),
          archived: wantArchived,
          limit: 80,
        });
        if (listRequests.get(envId) !== request) return;
        const rawList = (res.data ?? []) as ThreadSummary[];
        const sideThreadSet = new Set(get().sideChatThreadIdsByEnv[envId] ?? []);
        const list = wantArchived
          ? isAgy
            ? rawList.filter((t) => localArchivedSet.has(t.id) && !sideThreadSet.has(t.id))
            : rawList.filter((t) => !sideThreadSet.has(t.id))
          : rawList.filter((t) => !localArchivedSet.has(t.id) && !sideThreadSet.has(t.id));
        // 自动将历史会话里的 cwd 收录到当前环境最近项目（跳过已被用户从侧栏移除的项目）
        const existingProjects = get().projectsByEnv[envId] ?? [];
        const existingSet = new Set(existingProjects.map((p) => normalizeProjectPath(p.path)));
        const hiddenSet = new Set(get().hiddenProjectsByEnv[envId] ?? []);
        const discoveredCwds = Array.from(
          new Set(list.map((t) => (t.cwd ? normalizeProjectPath(t.cwd) : "")).filter(Boolean))
        ).filter((cwd) => !existingSet.has(cwd) && !hiddenSet.has(cwd));
        if (discoveredCwds.length > 0 && isTauriRuntime()) {
          for (const cwd of discoveredCwds.slice(0, 8)) {
            await codexService.saveProject(envId, cwd).catch(() => {});
          }
          const updatedProjects = await codexService.listProjects(envId).catch(() => existingProjects);
          set((s) => ({ projectsByEnv: { ...s.projectsByEnv, [envId]: updatedProjects } }));
        }

        if (listRequests.get(envId) !== request) return;
        set((s) => {
          const cur = s.envStates[envId] ?? createEmptyEnvRuntimeState(envId);
          // 保留内存中正在执行任务（inProgress）的会话活跃状态，避免被服务端静态快照覆盖回 idle
          const runningIds = new Set<string>();
          for (const [tid, tList] of Object.entries(cur.turnsByThread)) {
            if (tList.some((t) => t.status === "inProgress")) runningIds.add(tid);
          }
          const incomingIds = new Set(list.map((t) => t.id));
          const preservedRunning = cur.threads.filter(
            (t) => runningIds.has(t.id) && !incomingIds.has(t.id)
          );
          const mergedThreads = [
            ...preservedRunning.map((t) => ({ ...t, status: { type: "active" as const } })),
            ...list.map((t) =>
              runningIds.has(t.id) ? { ...t, status: { type: "active" as const } } : t
            ),
          ];
          return {
            envStates: {
              ...s.envStates,
              [envId]: {
                ...cur,
                threads: mergedThreads,
              },
            },
          };
        });
      } catch (e) {
        get().showToast("error", `读取历史会话失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },

    selectThread: async (envId, threadId) => {
      const t0 = performance.now();
      set((s) => {
        const cur = s.envStates[envId] ?? createEmptyEnvRuntimeState(envId);
        return {
          envStates: {
            ...s.envStates,
            [envId]: { ...cur, activeThreadId: threadId },
          },
        };
      });

      // 清除未读完成标识
      const meta = get().threadMetaByEnv[envId]?.[threadId];
      if (meta?.unreadCompleted) {
        const updatedMeta: ThreadLocalMeta = {
          ...meta,
          unreadCompleted: false,
          updatedAt: Math.floor(Date.now() / 1000),
        };
        set((s) => ({
          threadMetaByEnv: {
            ...s.threadMetaByEnv,
            [envId]: { ...(s.threadMetaByEnv[envId] ?? {}), [threadId]: updatedMeta },
          },
        }));
        if (isTauriRuntime()) void codexService.saveThreadMeta(updatedMeta);
      }

      const envState = get().envStates[envId];
      if (!envState || envState.connectionState !== "connected") return;

      const summary = envState.threads.find((t) => t.id === threadId);
      if (summary?.cwd) void get().selectProject(envId, summary.cwd);

      // 若内存中还没有该会话的 turns，读取完整历史
      if (!envState.turnsByThread[threadId]) {
        try {
          const res = await codexService.readThread(envId, threadId, true);
          const full = res.thread as ThreadSummary | undefined;
          if (full) {
            const turns = (full.turns ?? []) as TurnRecord[];
            // 收集历史 fileChange 路径，用于区分 Agent 改动与工作区原改动
            const modPaths = new Set<string>();
            for (const turn of turns) {
              for (const item of turn.items ?? []) {
                if (item.type === "fileChange" && Array.isArray(item.changes)) {
                  for (const ch of item.changes) {
                    if (ch.path) modPaths.add(ch.path);
                  }
                }
              }
            }
            set((s) => {
              const cur = s.envStates[envId] ?? createEmptyEnvRuntimeState(envId);
              return {
                envStates: {
                  ...s.envStates,
                  [envId]: {
                    ...cur,
                    turnsByThread: { ...cur.turnsByThread, [threadId]: turns },
                    agentModifiedPathsByThread: {
                      ...cur.agentModifiedPathsByThread,
                      [threadId]: Array.from(modPaths),
                    },
                    threads: cur.threads.map((t) => (t.id === threadId ? { ...t, ...full, cwd: t.cwd || full.cwd } : t)),
                  },
                },
              };
            });
          }
        } catch (e) {
          get().showToast("error", `读取会话历史失败：${e instanceof Error ? e.message : String(e)}`);
        }
      }
      const elapsed = Math.round(performance.now() - t0);
      if (elapsed > 200) {
        console.debug(`[FeatherCode] selectThread(${threadId}) took ${elapsed}ms`);
      }
    },

    // 主动向服务端同步指定会话最新 turns 与完成态（用于切换回来时或确认最新执行进度）
    syncThreadState: async (envId, threadId) => {
      const envState = get().envStates[envId];
      if (!envState || envState.connectionState !== "connected") return;
      try {
        const res = await codexService.readThread(envId, threadId, true);
        const full = res.thread as ThreadSummary | undefined;
        if (!full) return;
        const turns = (full.turns ?? []) as TurnRecord[];
        const modPaths = new Set<string>(envState.agentModifiedPathsByThread[threadId] ?? []);
        for (const turn of turns) {
          for (const item of turn.items ?? []) {
            if (item.type === "fileChange" && Array.isArray(item.changes)) {
              for (const ch of item.changes) {
                if (ch.path) modPaths.add(ch.path);
              }
            }
          }
        }
        set((s) => {
          const cur = s.envStates[envId] ?? createEmptyEnvRuntimeState(envId);
          return {
            envStates: {
              ...s.envStates,
              [envId]: {
                ...cur,
                turnsByThread: { ...cur.turnsByThread, [threadId]: turns },
                agentModifiedPathsByThread: {
                  ...cur.agentModifiedPathsByThread,
                  [threadId]: Array.from(modPaths),
                },
                threads: cur.threads.map((t) => (t.id === threadId ? { ...t, ...full, cwd: t.cwd || full.cwd } : t)),
              },
            },
          };
        });
      } catch {
        // 同步失败时静默保留本地流式状态
      }
    },

    // 点击新建只切到草稿。直到首条消息发出才创建引擎会话，目录可以随时重选。
    beginNewThread: (envId, cwd) => {
      const cur = get().envStates[envId];
      if (cur?.connectionState !== "connected") {
        get().showToast("error", "请先连接当前环境再新建会话");
        return;
      }
      const path = cwd || cur.threads.find((t) => t.id === cur.activeThreadId)?.cwd ||
        get().selectedProjectPathByEnv[envId] ||
        get().envProfiles.find((p) => p.id === envId)?.defaultCwd || null;
      if (path !== get().selectedProjectPathByEnv[envId]) void get().selectProject(envId, path);
      set((s) => ({ envStates: { ...s.envStates, [envId]: { ...cur, activeThreadId: null } } }));
    },

    moveThreadProject: async (envId, threadId, cwd) => {
      await codexService.moveThreadProject(envId, threadId, cwd);
      projectChanged(envId, threadId, cwd);
    },

    createNewThread: async (envId, cwd) => {
      const envState = get().envStates[envId];
      if (!envState || envState.connectionState !== "connected") {
        get().showToast("error", "请先连接当前环境再新建会话");
        return null;
      }
      const profile = get().envProfiles.find((p) => p.id === envId);
      const selected = get().selectedProjectPathByEnv[envId];
      const effectiveCwd = cwd || envState.threads.find((t) => t.id === envState.activeThreadId)?.cwd ||
        selected || profile?.defaultCwd || null;
      const settings = get().getThreadSettings(envId, null);

      try {
        const res = await codexService.startThread({
          envId,
          cwd: effectiveCwd,
          model: settings.model,
          serviceTier: settings.serviceTier,
          approvalPolicy: settings.approvalPolicy === "default" ? undefined : settings.approvalPolicy,
          sandbox: settings.sandboxMode === "default" ? undefined : settings.sandboxMode,
        });
        const thread = res.thread as ThreadSummary | undefined;
        if (!thread?.id) return null;
        listRequests.set(envId, (listRequests.get(envId) ?? 0) + 1);
        const focus = get().activeEnvId === envId &&
          get().envStates[envId]?.activeThreadId === envState.activeThreadId &&
          get().selectedProjectPathByEnv[envId] === selected;
        set((s) => {
          const cur = s.envStates[envId] ?? createEmptyEnvRuntimeState(envId);
          return {
            envStates: {
              ...s.envStates,
              [envId]: {
                ...cur,
                activeThreadId: focus ? thread.id : cur.activeThreadId,
                threads: [thread, ...cur.threads.filter((t) => t.id !== thread.id)],
                turnsByThread: { ...cur.turnsByThread, [thread.id]: [] },
              },
            },
          };
        });
        if (settings.approvalPolicy !== "default" || settings.sandboxMode !== "default") {
          get().updateThreadSettings(envId, thread.id, {
            approvalPolicy: settings.approvalPolicy, sandboxMode: settings.sandboxMode,
          });
        }
        set((s) => {
          const drafts = { ...s.draftSettingsByEnv };
          delete drafts[envId];
          return { draftSettingsByEnv: drafts };
        });
        if (focus && thread.cwd && thread.cwd !== get().selectedProjectPathByEnv[envId]) {
          void get().selectProject(envId, thread.cwd);
        }
        return thread.id;
      } catch (e) {
        get().showToast("error", `新建会话失败：${e instanceof Error ? e.message : String(e)}`);
        return null;
      }
    },

    renameThread: async (envId, threadId, name) => {
      titleRequests.delete(JSON.stringify([envId,threadId]));
      if (get().envProfiles.find(p => p.id === envId)?.agentKind === "codex") {
        await codexService.renameThread(envId, threadId, name);
      }
      await labelThread(envId, threadId, name);
      set((s) => {
        const cur = s.envStates[envId];
        if (!cur) return s;
        return {
          envStates: {
            ...s.envStates,
            [envId]: {
              ...cur,
              threads: cur.threads.map((t) => (t.id === threadId ? { ...t, name } : t)),
            },
          },
        };
      });
    },

    archiveThread: async (envId, threadId, archived) => {
      let localOnly = false;
      try {
        const res = (await codexService.archiveThread(envId, threadId, archived)) as
          | { localOnly?: boolean }
          | undefined;
        localOnly = Boolean(res?.localOnly);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // 新建未发消息的空会话或不支持归档的环境自动降级为本地归档，避免点击无效
        const envState = get().envStates[envId];
        const turns = envState?.turnsByThread[threadId] ?? [];
        const isEmptyThread = turns.length === 0;
        const isAgy = get().envProfiles.find((p) => p.id === envId)?.agentKind !== "codex";
        if (isEmptyThread || isAgy || /rollout|not found|not persisted|method not found/i.test(msg)) {
          localOnly = true;
        } else {
          get().showToast("error", `${archived ? "归档" : "恢复"}会话失败：${msg}`);
          return;
        }
      }

      // 同步本地归档集合（保证本地归档的空会话/AGY 会话刷新列表不会复活，且可在已归档视图恢复）
      const map = loadLocalArchivedByEnv();
      const setIds = new Set(map[envId] ?? []);
      if (archived) {
        if (localOnly) setIds.add(threadId);
      } else {
        setIds.delete(threadId);
      }
      map[envId] = Array.from(setIds);
      saveLocalArchivedByEnv(map);

      set((s) => {
        const cur = s.envStates[envId];
        if (!cur) return s;
        return {
          envStates: {
            ...s.envStates,
            [envId]: {
              ...cur,
              threads: cur.threads.filter((t) => t.id !== threadId),
              activeThreadId: cur.activeThreadId === threadId ? null : cur.activeThreadId,
            },
          },
        };
      });
      get().showToast("info", archived ? "已归档会话" : "已取消归档");
    },

    togglePinThread: async (envId, threadId) => {
      const curMeta = get().threadMetaByEnv[envId]?.[threadId];
      const next: ThreadLocalMeta = {
        envId,
        threadId,
        pinned: !(curMeta?.pinned ?? false),
        unreadCompleted: curMeta?.unreadCompleted ?? false,
        draft: curMeta?.draft ?? "",
        customLabel: curMeta?.customLabel ?? null,
        updatedAt: Math.floor(Date.now() / 1000),
      };
      set((s) => ({
        threadMetaByEnv: {
          ...s.threadMetaByEnv,
          [envId]: { ...(s.threadMetaByEnv[envId] ?? {}), [threadId]: next },
        },
      }));
      if (isTauriRuntime()) await codexService.saveThreadMeta(next);
    },

    saveThreadDraft: async (envId, threadId, draft) => {
      const curMeta = get().threadMetaByEnv[envId]?.[threadId];
      const next: ThreadLocalMeta = {
        envId,
        threadId,
        pinned: curMeta?.pinned ?? false,
        unreadCompleted: curMeta?.unreadCompleted ?? false,
        draft,
        customLabel: curMeta?.customLabel ?? null,
        updatedAt: Math.floor(Date.now() / 1000),
      };
      set((s) => ({
        threadMetaByEnv: {
          ...s.threadMetaByEnv,
          [envId]: { ...(s.threadMetaByEnv[envId] ?? {}), [threadId]: next },
        },
      }));
      if (isTauriRuntime()) void codexService.saveThreadMeta(next);
    },

    compactActiveThread: async () => {
      const envId = get().activeEnvId;
      if (!envId) return;
      const threadId = get().envStates[envId]?.activeThreadId;
      if (!threadId) return;
      try {
        await codexService.compactThread(envId, threadId);
        get().showToast("success", "已向 Codex 发送上下文压缩指令");
      } catch (e) {
        get().showToast("error", `上下文压缩失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },

    getThreadSettings: (envId, threadId) => {
      const envState = get().envStates[envId];
      const defaultModelObj =
        envState?.models.find((m) => m.isDefault) ?? envState?.models[0] ?? null;
      const cfgModel =
        typeof envState?.config?.model === "string" ? envState.config.model : null;
      const fallback: ThreadRuntimeSettings = {
        model: cfgModel ?? defaultModelObj?.id ?? null,
        effort: defaultModelObj?.defaultReasoningEffort ?? null,
        serviceTier: null,
        approvalPolicy: "default",
        sandboxMode: "default",
      };
      const envDefault = get().threadSettingsByKey[`${envId}:__default__`];
      const saved = threadId ? get().threadSettingsByKey[`${envId}:${threadId}`] : get().draftSettingsByEnv[envId];
      if (saved) {
        return {
          ...fallback,
          ...(envDefault
            ? {
                model: envDefault.model ?? fallback.model,
                effort: envDefault.effort ?? fallback.effort,
                serviceTier: envDefault.serviceTier ?? fallback.serviceTier,
              }
            : {}),
          ...saved,
        };
      }
      if (envDefault) {
        return { ...fallback, ...envDefault, approvalPolicy: "default", sandboxMode: "default" };
      }
      return fallback;
    },

    updateThreadSettings: (envId, threadId, patch) => {
      const key = `${envId}:${threadId ?? "__default__"}`;
      const current = get().getThreadSettings(envId, threadId);
      const nextThreadSetting: ThreadRuntimeSettings = { ...current, ...patch };
      if (!threadId) {
        set((s) => ({ draftSettingsByEnv: { ...s.draftSettingsByEnv, [envId]: nextThreadSetting } }));
      }
      const nextMap: Record<string, ThreadRuntimeSettings> = {
        ...get().threadSettingsByKey,
        [key]: threadId ? nextThreadSetting : {
          ...nextThreadSetting, approvalPolicy: "default", sandboxMode: "default",
        },
      };
      // 在具体会话中调整模型/思考强度/速度档位时，同步记为该环境的默认偏好（重启进首页或新会话时保持一致；
      // 权限与沙箱模式仍按原会话独立隔离，不自动扩大为全局默认）
      if (
        threadId &&
        ("model" in patch || "effort" in patch || "serviceTier" in patch)
      ) {
        const defaultKey = `${envId}:__default__`;
        const curDefault = nextMap[defaultKey] ?? get().getThreadSettings(envId, null);
        nextMap[defaultKey] = {
          ...curDefault, approvalPolicy: "default", sandboxMode: "default",
          ...("model" in patch ? { model: patch.model ?? curDefault.model } : {}),
          ...("effort" in patch ? { effort: patch.effort ?? null } : {}),
          ...("serviceTier" in patch ? { serviceTier: patch.serviceTier ?? null } : {}),
        };
      }
      set({ threadSettingsByKey: nextMap });
      if (isTauriRuntime()) {
        void codexService.setPreference("thread_settings_v1", JSON.stringify(nextMap));
      }
    },

    sendUserMessage: async ({
      text,
      attachments = [],
      mode = "auto",
      targetEnvId,
      targetThreadId,
    }) => {
      const envId = targetEnvId ?? get().activeEnvId;
      if (!envId) return;
      const envState = get().envStates[envId];
      if (!envState || envState.connectionState !== "connected") {
        get().showToast("error", "当前环境未连接，请先连接 Agent 服务");
        return;
      }

      let threadId = targetThreadId ?? envState.activeThreadId;
      const newChat = !threadId;
      if (!threadId) {
        threadId = await get().createNewThread(envId);
        if (!threadId) return;
      }

      const freshEnv = get().envStates[envId];
      const profile = get().envProfiles.find((p) => p.id === envId);
      const isGenericAcp = profile?.agentKind === "acp";
      const turns = freshEnv?.turnsByThread[threadId] ?? [];
      const activeTurn = [...turns].reverse().find((t) => t.status === "inProgress");

      // 构建官方 UserInput 数组（禁止注入任何隐藏提示词）
      const inputItems: unknown[] = [];
      if (text.trim()) {
        inputItems.push({ type: "text", text, text_elements: [] });
      }
      for (const att of attachments) {
        if (att.type === "image" && att.dataUrl) {
          inputItems.push({ type: "image", url: att.dataUrl });
        } else if (att.type === "localImage") {
          if (att.dataUrl) {
            inputItems.push({ type: "image", url: att.dataUrl });
          } else {
            inputItems.push({ type: "localImage", path: att.path });
          }
        } else if (att.type === "skill") {
          inputItems.push({ type: "skill", name: att.name ?? att.path, path: att.path });
        } else if (att.type === "mention") {
          inputItems.push({ type: "mention", name: att.name ?? att.path, path: att.path });
        }
      }
      if (inputItems.length === 0) return;

      const summaryForQueue = freshEnv?.threads.find((t) => t.id === threadId);
      const settingsForQueue = get().getThreadSettings(envId, threadId);
      const cwdForQueue =
        summaryForQueue?.cwd ??
        get().selectedProjectPathByEnv[envId] ??
        get().envProfiles.find((p) => p.id === envId)?.defaultCwd ??
        null;
      const imageCountForQueue = attachments.filter(
        (a) => a.type === "image" || a.type === "localImage"
      ).length;

      const enqueueForThread = async (toastText: string) => {
        const qKey = JSON.stringify([envId, threadId]);
        if (isTauriRuntime()) {
          const serverQueue = await codexService.enqueueTurnMessage({
            envId,
            threadId,
            text,
            input: inputItems,
            imageCount: imageCountForQueue,
            cwd: cwdForQueue,
            model: settingsForQueue.model,
            effort: settingsForQueue.effort,
            serviceTier: settingsForQueue.serviceTier,
            approvalPolicy:
              settingsForQueue.approvalPolicy === "default"
                ? undefined
                : settingsForQueue.approvalPolicy,
            sandboxPolicy: buildSandboxPolicy(settingsForQueue.sandboxMode, cwdForQueue),
          });
          set((s) => ({
            queuedMessagesByThread: {
              ...s.queuedMessagesByThread,
              [qKey]: serverQueue.map((item) => ({
                id: item.id,
                text: item.text,
                attachments: [],
                imageCount: item.imageCount ?? 0,
                createdAt: item.createdAt,
              })),
            },
          }));
        } else {
          const qItem: QueuedMessage = {
            id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            text,
            attachments,
            imageCount: imageCountForQueue,
            createdAt: Date.now(),
          };
          set((s) => ({
            queuedMessagesByThread: {
              ...s.queuedMessagesByThread,
              [qKey]: [...(s.queuedMessagesByThread[qKey] ?? []), qItem],
            },
          }));
        }
        get().showToast("info", toastText);
      };

      // 正在执行中：Codex（turn/steer）与 AGY（原生 steered session/prompt）均支持实时追加改变执行行为；显式 queue 或通用 ACP 走统一宿主排队（桌面与 iOS 双向实时同步）
      if (activeTurn) {
        if (mode === "queue" || isGenericAcp) {
          await enqueueForThread(
            isGenericAcp && mode !== "queue"
              ? "当前自定义 ACP 暂不支持实时追加，已加入待发送队列，结束后自动发送"
              : "已加入待发送队列（桌面与手机实时同步），当前任务结束后自动发送"
          );
          return;
        }
        try {
          await codexService.steerTurn(envId, threadId, activeTurn.id, inputItems);
          get().showToast("info", "已向当前执行中的任务实时追加指令");
          return;
        } catch {
          // 可能是前端轮次状态滞后（旧轮次已结束或 turnId 变更），先向服务端同步一次最新状态再决策
          await get().syncThreadState(envId, threadId);
          const syncedTurns = get().envStates[envId]?.turnsByThread[threadId] ?? [];
          const latestActiveTurn = [...syncedTurns]
            .reverse()
            .find((t) => t.status === "inProgress");

          if (latestActiveTurn) {
            if (latestActiveTurn.id !== activeTurn.id) {
              try {
                await codexService.steerTurn(envId, threadId, latestActiveTurn.id, inputItems);
                get().showToast("info", "已向当前执行中的任务实时追加指令");
                return;
              } catch {
                // 仍无法直接 steer，回退到发送队列确保消息不丢失
              }
            }
            await enqueueForThread("当前任务阶段暂不支持实时追加，已自动加入队列，结束后将自动发送");
            return;
          }
          // 同步后确认上一轮已结束：自然落入下方 startTurn 直接发出，无需用户重发
        }
      }

      // 若历史会话当前未加载到服务端内存（status.type === "notLoaded"），先调用 thread/resume
      const summary = freshEnv?.threads.find((t) => t.id === threadId);
      const statusType =
        typeof summary?.status === "string" ? summary.status : summary?.status?.type;
      const settings = get().getThreadSettings(envId, threadId);
      const cwd =
        summary?.cwd ??
        get().selectedProjectPathByEnv[envId] ??
        get().envProfiles.find((p) => p.id === envId)?.defaultCwd ??
        null;

      try {
        set({ writerLockConflict: null });
        // 发起提问瞬间立即更新该会话 updatedAt（与空 preview），让最新提问会话与所属项目实时置顶
        const promptNowSec = Math.floor(Date.now() / 1000);
        const imageCount = attachments.filter(
          (a) => a.type === "image" || a.type === "localImage"
        ).length;
        const promptPreview =
          text.trim().replace(/\s+/g, " ").slice(0, 120) ||
          (imageCount > 0 ? `[图片${imageCount > 1 ? ` ×${imageCount}` : ""}]` : "");
        set((s) => {
          const cur = s.envStates[envId];
          if (!cur) return s;
          return {
            envStates: {
              ...s.envStates,
              [envId]: {
                ...cur,
                threads: cur.threads.map((t) =>
                  t.id === threadId
                    ? {
                        ...t,
                        updatedAt: promptNowSec,
                        preview: t.preview?.trim() ? t.preview : promptPreview,
                      }
                    : t
                ),
              },
            },
          };
        });
        if (statusType === "notLoaded") {
          try {
            await codexService.resumeThread({
              envId,
              threadId,
              cwd,
              model: settings.model,
              serviceTier: settings.serviceTier,
              approvalPolicy:
                settings.approvalPolicy === "default" ? undefined : settings.approvalPolicy,
              sandbox: settings.sandboxMode === "default" ? undefined : settings.sandboxMode,
            });
            // 立即标记为已加载，避免下一轮发送重复调用 thread/resume
            set((s) => {
              const cur = s.envStates[envId];
              if (!cur) return s;
              return {
                envStates: {
                  ...s.envStates,
                  [envId]: {
                    ...cur,
                    threads: cur.threads.map((t) =>
                      t.id === threadId ? { ...t, status: { type: "idle" } } : t
                    ),
                  },
                },
              };
            });
          } catch (resumeErr) {
            const msg = resumeErr instanceof Error ? resumeErr.message : String(resumeErr);
            if (msg.includes("already has an active writer")) {
              // 可能是本进程已加载过该会话，先尝试直接 startTurn；若仍失败则确认是外部客户端占用写锁
              try {
                await codexService.startTurn({
                  envId,
                  threadId,
                  input: inputItems,
                  cwd,
                  model: settings.model,
                  effort: settings.effort,
                  serviceTier: settings.serviceTier,
                  approvalPolicy:
                    settings.approvalPolicy === "default" ? undefined : settings.approvalPolicy,
                  sandboxPolicy: buildSandboxPolicy(settings.sandboxMode, cwd),
                });
                void get().saveThreadDraft(envId, threadId, "");
                return;
              } catch {
                set({
                  writerLockConflict: { envId, threadId, text, attachments },
                });
                get().showToast(
                  "error",
                  "该会话正被其他 Codex 客户端（如终端、其他编辑器或官方 Daemon）占用写锁，可点击下方按钮派生新会话继续"
                );
                return;
              }
            }
            throw resumeErr;
          }
        }

        await codexService.startTurn({
          envId,
          threadId,
          input: inputItems,
          cwd,
          model: settings.model,
          effort: settings.effort,
          serviceTier: settings.serviceTier,
          approvalPolicy:
            settings.approvalPolicy === "default" ? undefined : settings.approvalPolicy,
          sandboxPolicy: buildSandboxPolicy(settings.sandboxMode, cwd),
        });

        if (newChat) void summarizeFirstMessage(envId, threadId, text);
        // 清空该会话草稿
        void get().saveThreadDraft(envId, threadId, "");
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes("already has an active writer")) {
          set({
            writerLockConflict: { envId, threadId, text, attachments },
          });
          get().showToast(
            "error",
            "该会话正被其他 Codex 客户端占用写锁，可点击下方按钮派生新会话继续"
          );
          return;
        }
        get().showToast("error", `发送消息失败：${msg}`);
      }
    },

    removeQueuedMessage: (threadId, msgId) => {
      const envId = get().activeEnvId;
      if (!envId) return;
      const qKey = JSON.stringify([envId, threadId]);
      set((s) => ({
        queuedMessagesByThread: {
          ...s.queuedMessagesByThread,
          [qKey]: (s.queuedMessagesByThread[qKey] ?? []).filter((m) => m.id !== msgId),
        },
      }));
      if (isTauriRuntime()) {
        void codexService.removeQueuedMessage(envId, threadId, msgId).catch(() => {});
      }
    },

    sendQueuedMessageNow: async (threadId, msgId, interrupt = true) => {
      const envId = get().activeEnvId;
      if (!envId) return;
      if (!isTauriRuntime()) return;
      try {
        const res = await codexService.sendQueuedMessageNow(envId, threadId, msgId, interrupt);
        get().showToast(
          "info",
          res?.interrupting ? "已打断当前任务，正在立即发送该排队消息" : "已立即发送该排队消息"
        );
      } catch (e) {
        get().showToast(
          "error",
          `立即发送失败：${e instanceof Error ? e.message : String(e)}`
        );
      }
    },

    interruptActiveTurn: async () => {
      const envId = get().activeEnvId;
      if (!envId) return;
      const envState = get().envStates[envId];
      const threadId = envState?.activeThreadId;
      if (!envState || !threadId) return;
      const activeTurn = [...(envState.turnsByThread[threadId] ?? [])]
        .reverse()
        .find((t) => t.status === "inProgress");
      if (!activeTurn) return;
      try {
        await codexService.interruptTurn(envId, threadId, activeTurn.id);
        get().showToast("info", "已请求中断当前任务");
      } catch (e) {
        get().showToast("error", `中断任务失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },

    openSideChatWithQuote: (payload) => {
      set((s) => {
        const exists = s.sideChatQuotes.some((q) => q.text === payload.text);
        const nextQuotes = exists
          ? s.sideChatQuotes
          : [
              ...s.sideChatQuotes,
              {
                id: Date.now() + Math.floor(Math.random() * 1000),
                text: payload.text,
                source: payload.source,
                turnId: payload.turnId,
              },
            ];
        return {
          sideChatQuotes: nextQuotes,
          rightPanelTab: "sidechat",
          preferences: { ...s.preferences, rightSidebarOpen: true },
        };
      });
    },

    removeSideChatQuote: (id) =>
      set((s) => ({ sideChatQuotes: s.sideChatQuotes.filter((q) => q.id !== id) })),

    clearSideChatQuotes: () => set({ sideChatQuotes: [] }),

    setSideChatInheritContext: (next) => {
      saveSideChatInheritPref(next);
      set({ sideChatInheritContext: next });
    },

    resetSideChat: (envId) => {
      set((s) => ({
        sideChatThreadIdByEnv: { ...s.sideChatThreadIdByEnv, [envId]: null },
        sideChatQuotes: [],
      }));
    },

    promoteSideChatToMain: async (envId) => {
      const sideTid = get().sideChatThreadIdByEnv[envId];
      if (!sideTid) return;
      const curSideIds = get().sideChatThreadIdsByEnv[envId] ?? [];
      const nextMap = {
        ...get().sideChatThreadIdsByEnv,
        [envId]: curSideIds.filter((id) => id !== sideTid),
      };
      saveSideChatThreadsByEnv(nextMap);
      set((s) => ({
        sideChatThreadIdsByEnv: nextMap,
        sideChatThreadIdByEnv: { ...s.sideChatThreadIdByEnv, [envId]: null },
      }));
      await get().refreshThreads(envId);
      await get().selectThread(envId, sideTid);
      get().showToast("info", "已将该侧边提问转入主会话列表");
    },

    sendSideChatMessage: async (text) => {
      const envId = get().activeEnvId;
      if (!envId) return;
      const envState = get().envStates[envId];
      const profile = get().envProfiles.find((p) => p.id === envId) ?? null;
      if (!envState || envState.connectionState !== "connected") {
        get().showToast("error", "当前环境未连接，无法在侧边提问");
        return;
      }
      const quotes = get().sideChatQuotes;
      const trimmed = text.trim();
      if (!trimmed && quotes.length === 0) return;

      const mainThreadId = envState.activeThreadId;
      const mainSummary = mainThreadId
        ? envState.threads.find((t) => t.id === mainThreadId)
        : undefined;
      const cwd =
        mainSummary?.cwd ??
        get().selectedProjectPathByEnv[envId] ??
        profile?.defaultCwd ??
        null;
      const settings = get().getThreadSettings(envId, mainThreadId);

      let sideThreadId = get().sideChatThreadIdByEnv[envId] ?? null;
      const isFreshSideThread = !sideThreadId;
      let agyContextPrefix = "";

      try {
        if (!sideThreadId) {
          const wantInherit = get().sideChatInheritContext && Boolean(mainThreadId);
          const shouldForkCodex = profile?.agentKind === "codex" && wantInherit;

          if (shouldForkCodex && mainThreadId) {
            const res = await codexService.forkThread({
              envId,
              threadId: mainThreadId,
              cwd,
              model: settings.model,
              serviceTier: settings.serviceTier,
              approvalPolicy:
                settings.approvalPolicy === "default" ? undefined : settings.approvalPolicy,
              sandbox: settings.sandboxMode === "default" ? undefined : settings.sandboxMode,
            });
            const forked = res.thread as ThreadSummary | undefined;
            if (!forked?.id) {
              get().showToast("error", "继承主上下文派生侧边会话失败");
              return;
            }
            sideThreadId = forked.id;
            const forkedTurns = (forked.turns ?? envState.turnsByThread[mainThreadId] ?? []) as TurnRecord[];
            set((s) => {
              const cur = s.envStates[envId] ?? createEmptyEnvRuntimeState(envId);
              return {
                envStates: {
                  ...s.envStates,
                  [envId]: {
                    ...cur,
                    turnsByThread: { ...cur.turnsByThread, [sideThreadId!]: forkedTurns },
                  },
                },
              };
            });
          } else {
            // AGY 开启「附带所在轮次上下文」时，提取划选所在轮次的一问一答作为背景
            if (profile?.agentKind !== "codex" && wantInherit && mainThreadId) {
              const mainTurns = envState.turnsByThread[mainThreadId] ?? [];
              const targetTurnId = quotes.find((q) => q.turnId)?.turnId;
              const targetTurn =
                (targetTurnId ? mainTurns.find((t) => t.id === targetTurnId) : null) ??
                mainTurns[mainTurns.length - 1];
              if (targetTurn) {
                const userParts: string[] = [];
                const agentParts: string[] = [];
                for (const it of targetTurn.items ?? []) {
                  if (it.type === "userMessage") {
                    const ut = (it.content ?? [])
                      .filter((c) => c.type === "text" && c.text)
                      .map((c) => c.text ?? "")
                      .join("\n")
                      .trim();
                    if (ut) userParts.push(ut);
                  } else if (it.type === "agentMessage" && it.text?.trim()) {
                    agentParts.push(it.text.trim());
                  }
                }
                const uSummary = userParts.join("\n").slice(0, 1200);
                const aSummary = agentParts.join("\n\n").slice(0, 3600);
                if (uSummary || aSummary) {
                  agyContextPrefix = [
                    "【主对话所在轮次背景】",
                    uSummary ? `原问题：${uSummary}` : "",
                    aSummary ? `原答复摘要：${aSummary}` : "",
                  ]
                    .filter(Boolean)
                    .join("\n");
                }
              }
            }

            const res = await codexService.startThread({
              envId,
              cwd,
              model: settings.model,
              serviceTier: settings.serviceTier,
              approvalPolicy:
                settings.approvalPolicy === "default" ? undefined : settings.approvalPolicy,
              sandbox: settings.sandboxMode === "default" ? undefined : settings.sandboxMode,
            });
            const started = res.thread as ThreadSummary | undefined;
            if (!started?.id) {
              get().showToast("error", "创建侧边提问会话失败");
              return;
            }
            sideThreadId = started.id;
          }

          // 记入侧边临时会话集合（不刷爆左侧主会话列表，不切换主 activeThreadId）
          const prevSideIds = new Set(get().sideChatThreadIdsByEnv[envId] ?? []);
          prevSideIds.add(sideThreadId);
          const nextSideMap = {
            ...get().sideChatThreadIdsByEnv,
            [envId]: Array.from(prevSideIds),
          };
          saveSideChatThreadsByEnv(nextSideMap);
          set((s) => {
            const cur = s.envStates[envId];
            return {
              sideChatThreadIdByEnv: { ...s.sideChatThreadIdByEnv, [envId]: sideThreadId },
              sideChatThreadIdsByEnv: nextSideMap,
              envStates: cur
                ? {
                    ...s.envStates,
                    [envId]: {
                      ...cur,
                      threads: cur.threads.filter((t) => t.id !== sideThreadId),
                    },
                  }
                : s.envStates,
            };
          });
        }

        const formattedQuote =
          quotes.length === 1
            ? quotes[0].text
                .split("\n")
                .map((line) => `> ${line}`)
                .join("\n")
            : quotes
                .map((q, idx) => {
                  const quotedLines = q.text
                    .split("\n")
                    .map((line) => `> ${line}`)
                    .join("\n");
                  return `引用 ${idx + 1}${q.source ? `（${q.source}）` : ""}：\n${quotedLines}`;
                })
                .join("\n\n");

        const parts = [
          isFreshSideThread && agyContextPrefix ? agyContextPrefix : "",
          formattedQuote,
          trimmed,
        ].filter(Boolean);
        const finalText = parts.join("\n\n");

        set({ sideChatQuotes: [] });

        const latestTurns = get().envStates[envId]?.turnsByThread[sideThreadId] ?? [];
        const runningTurn = [...latestTurns].reverse().find((t) => t.status === "inProgress");
        const inputItems = [{ type: "text", text: finalText, text_elements: [] }];

        if (runningTurn) {
          if (profile?.agentKind !== "codex") {
            get().showToast("info", "AGY 侧边回答进行中，请等待当前回答完成或先点击停止");
            return;
          }
          await codexService.steerTurn(envId, sideThreadId, runningTurn.id, inputItems);
        } else {
          await codexService.startTurn({
            envId,
            threadId: sideThreadId,
            input: inputItems,
            cwd,
            model: settings.model,
            effort: settings.effort,
            serviceTier: settings.serviceTier,
            approvalPolicy:
              settings.approvalPolicy === "default" ? undefined : settings.approvalPolicy,
            sandboxPolicy: buildSandboxPolicy(settings.sandboxMode, cwd),
          });
        }
      } catch (e) {
        get().showToast(
          "error",
          `侧边提问发送失败：${e instanceof Error ? e.message : String(e)}`
        );
      }
    },

    interruptSideChat: async () => {
      const envId = get().activeEnvId;
      if (!envId) return;
      const sideTid = get().sideChatThreadIdByEnv[envId];
      if (!sideTid) return;
      const envState = get().envStates[envId];
      const activeTurn = [...(envState?.turnsByThread[sideTid] ?? [])]
        .reverse()
        .find((t) => t.status === "inProgress");
      if (!activeTurn) return;
      try {
        await codexService.interruptTurn(envId, sideTid, activeTurn.id);
      } catch (e) {
        get().showToast(
          "error",
          `中断侧边回答失败：${e instanceof Error ? e.message : String(e)}`
        );
      }
    },

    respondApprovalRequest: async (req, response) => {
      try {
        await codexService.respondApproval(req.envId, req.rawId, response);
        set((s) => {
          const cur = s.envStates[req.envId];
          if (!cur) return s;
          const nextPending = cur.pendingRequests.filter((r) => r.id !== req.id);
          void updateDockBadge(nextPending.length + Object.values(s.envStates).reduce((n,st)=>n+(st.envId===req.envId?0:st.pendingRequests.length),0));
          return {
            envStates: {
              ...s.envStates,
              [req.envId]: { ...cur, pendingRequests: nextPending },
            },
          };
        });
      } catch (e) {
        get().showToast("error", `提交审批决定失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },

    refreshRateLimits: async (envId) => {
      if (get().envStates[envId]?.connectionState !== "connected") return;
      try {
        const res = await codexService.refreshRateLimits(envId);
        set((s) => {
          const cur = s.envStates[envId];
          if (!cur) return s;
          return {
            envStates: {
              ...s.envStates,
              [envId]: { ...cur, rateLimits: res as unknown as EnvRuntimeState["rateLimits"] },
            },
          };
        });
      } catch {
        // 额度接口不支持时静默保留原状态
      }
    },

    refreshGitWorkspace: async (envId, cwd) => {
      if (get().envStates[envId]?.connectionState !== "connected" || !cwd) return;
      try {
        const snap = await codexService.gitInspectWorkspace(envId, cwd);
        set((s) => ({
          gitSnapshotByKey: { ...s.gitSnapshotByKey, [`${envId}:${cwd}`]: snap },
        }));
      } catch {
        // 非 git 目录或远程临时失败忽略
      }
    },

    refreshMcpAndSkills: async (envId, cwd) => {
      if (get().envStates[envId]?.connectionState !== "connected") return;
      const [mcpRes, skillsRes] = await Promise.all([
        codexService.listMcpServers(envId).catch(() => null),
        codexService.listSkills(envId, cwd).catch(() => null),
      ]);
      const mcps = ((mcpRes?.data ?? []) as McpServerStatusItem[]) || [];
      const skillEntries = (skillsRes?.data ?? []) as Array<{ skills?: SkillMetadataItem[] }>;
      const flatSkills: SkillMetadataItem[] = [];
      for (const entry of skillEntries) {
        if (Array.isArray(entry.skills)) flatSkills.push(...entry.skills);
      }
      set((s) => ({
        mcpServersByEnv: { ...s.mcpServersByEnv, [envId]: mcps },
        skillsByEnv: { ...s.skillsByEnv, [envId]: flatSkills },
      }));
    },

    openFilePreview: async (envId, workspaceRoot, targetPath) => {
      const seq=++previewSequence;
      const project=get().selectedProjectPathByEnv[envId];
      const envState = get().envStates[envId];
      const activeTid = envState?.activeThreadId ?? null;
      const knownPaths = activeTid
        ? collectKnownThreadPaths(
            envState?.turnsByThread[activeTid],
            envState?.agentModifiedPathsByThread[activeTid]
          )
        : [];
      const resolvedTarget = resolvePathFromKnownThreadFiles(
        targetPath,
        workspaceRoot,
        knownPaths
      );
      try {
        const file = await codexService.workspaceReadFile(
          envId,
          workspaceRoot,
          resolvedTarget,
          activeTid
        );
        if(seq!==previewSequence||get().activeEnvId!==envId||project!==get().selectedProjectPathByEnv[envId])return;
        set((s) => ({
          previewFile: file,
          rightPanelTab: "files",
          preferences: { ...s.preferences, rightSidebarOpen: true },
        }));
      } catch (e) {
        if (seq !== previewSequence || get().activeEnvId !== envId) return;
        get().showToast("error", `打开文件失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },

    openFileInSystem: async (envId, workspaceRoot, targetPath) => {
      try {
        await codexService.openFileInSystem(envId, workspaceRoot, targetPath);
        get().showToast("success", "已使用 macOS 系统默认应用打开文件");
      } catch (e) {
        get().showToast("error", `系统打开失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },

    refreshDiagnostics: async () => {
      if (!isTauriRuntime()) return;
      const list = await codexService.listDiagnostics(300).catch(() => []);
      set({ diagnostics: list });
    },

    clearDiagnostics: async () => {
      if (!isTauriRuntime()) return;
      await codexService.clearDiagnostics();
      set({ diagnostics: [] });
    },
  };
});
