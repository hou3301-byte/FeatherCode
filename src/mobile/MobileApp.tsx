import * as Popover from "@radix-ui/react-popover";
import { openUrl } from "@tauri-apps/plugin-opener";
import {usePush,releasePush} from "./usePush";
import { Overview } from "@/features/overview/Overview";
import { PermissionPicker } from "@/features/models/PermissionPicker";
import type { Board, Flow } from "@/features/overview/flows";
import type { ThreadRuntimeSettings } from "@/stores/useAppStore";
import { useLiveActivity } from "./useLiveActivity";
import { MobileModelPicker, resolveModelChoice, type ModelChoice } from "./MobileModelPicker";
import { MobileBoardView, MobileSquadView } from "./MobileBoardSheet";
import { MobileProjectPicker } from "./MobileProjectPicker";
import { reconcileThreads, upsertSummary } from "./threadList";
import { useThreadDraft } from "@/hooks/useThreadDraft";
import { NewChatGreeting, ProjectLabel } from "@/features/chat/NewChatGreeting";
import { AgentIcon } from "@/components/AgentIcon";
import {
  MarkdownMediaProvider,
  type MarkdownMediaContextValue,
} from "@/components/MarkdownRenderer";
import { TaskLogTailProvider } from "@/features/tools/ToolActivityBlock";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowUp,
  ChevronDown,
  CornerDownLeft,
  FolderPlus,
  FolderTree,
  FileDiff,
  Gauge,
  ImagePlus,
  ListOrdered,
  ListPlus,
  Maximize2,
  Menu,
  MessageSquarePlus,
  Minimize2,
  MoreHorizontal,
  Pencil,
  Quote,
  Sparkles,
  Square,
  SquarePen,
  X,
  Zap,
} from "lucide-react";
import { deriveThreadTitle } from "@/i18n/zhCN";
import { collectKnownThreadPaths, resolvePathFromKnownThreadFiles } from "@/utils/pathMatch";
import { createEmptyEnvRuntimeState, reduceAppEvent } from "@/stores/eventReducer";
import type {
  AppEvent,
  EnvConnectionSnapshot,
  EnvProfile,
  GitWorkspaceSnapshot,
  PendingServerRequest,
  ThreadSummary,
  WorkspaceProject,
} from "@/types/codex";
import {
  companionApi,
  isStandaloneMobileApp,
  loadActiveGatewayId,
  loadSavedGateways,
  parsePairingInput,
  saveActiveGatewayId,
  saveGateways,
  type MobileFilePreviewData,
  type MobileQueuedMessage,
  type MobileThreadPagination,
  type SavedGateway,
} from "./api";
import { MobileApprovalBanner } from "./MobileApprovalBanner";
import { MobileChatStream } from "./MobileChatStream";
import { MobileDrawer } from "./MobileDrawer";
import { MobileLogin } from "./MobileLogin";
import { MobileDiffSheet, MobileFilePreviewSheet, MobileStatusSheet } from "./MobileSheets";
import {
  formatQuotesForPrompt,
  MobileSideChatSheet,
  type MobileQuoteItem,
} from "./MobileSideChatSheet";

const STORAGE_MOBILE_SIDE_THREADS = "fc_mobile_side_threads_v1";
const STORAGE_MOBILE_SIDE_INHERIT = "fc_mobile_side_inherit_v1";
const STORAGE_LIVE_ACTIVITY_PRIVATE = "fc_live_activity_private_v1";

function loadMobileSideThreadIds(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(STORAGE_MOBILE_SIDE_THREADS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

function saveMobileSideThreadIds(map: Record<string, string[]>): void {
  try {
    localStorage.setItem(STORAGE_MOBILE_SIDE_THREADS, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function loadMobileSideInherit(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_MOBILE_SIDE_INHERIT);
    if (raw === "false") return false;
    return true;
  } catch {
    return true;
  }
}

function isEditableElement(node: Node | null): boolean {
  if (!node) return false;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(el.closest("[contenteditable='true']"));
}

function findSelectionZone(node: Node | null): HTMLElement | null {
  if (!node) return null;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  if (!el) return null;
  return el.closest<HTMLElement>("[data-selection-quote-zone]");
}

function findSelectionTurnId(node: Node | null): string | undefined {
  if (!node) return undefined;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  if (!el) return undefined;
  return el.closest<HTMLElement>("[data-turn-id]")?.getAttribute("data-turn-id") || undefined;
}

const LIVE_THREAD_EVENTS = new Set([
  "turn/started",
  "turn/completed",
  "turn/plan/updated",
  "turn/diff/updated",
  "item/started",
  "item/completed",
  "item/agentMessage/delta",
  "item/plan/delta",
  "item/commandExecution/outputDelta",
  "item/reasoning/summaryTextDelta",
]);

/** 复用桌面端纯函数事件归约器，将实时通知即时应用到当前展示的移动端 ThreadSummary */
function applyLiveEventToThread(
  thread: ThreadSummary | null,
  ev: AppEvent
): ThreadSummary | null {
  if (!thread || ev.kind !== "notification" || !LIVE_THREAD_EVENTS.has(ev.method)) {
    return thread;
  }
  const base = createEmptyEnvRuntimeState(ev.envId);
  base.turnsByThread = { [thread.id]: thread.turns ?? [] };
  const next = reduceAppEvent(base, ev);
  const nextTurns = next.turnsByThread[thread.id];
  if (!nextTurns || nextTurns === thread.turns) return thread;
  const hasActive = nextTurns.some((t) => t.status === "inProgress");
  return {
    ...thread,
    turns: nextTurns,
    status: { type: hasActive ? "active" : "idle" },
    updatedAt: Math.floor(Date.now() / 1000),
  };
}

export const MobileApp: React.FC = () => {
  // iOS 软键盘只收缩可视区域，100dvh 可能仍包含键盘遮挡的部分。
  const viewportRef = useRef<HTMLDivElement>(null);
  const [authed, setAuthed] = useState(false);
  const [booting, setBooting] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [savedGateways, setSavedGateways] = useState<SavedGateway[]>(() => loadSavedGateways());
  const [initialPairToken, setInitialPairToken] = useState("");

  useEffect(() => {
    const el = viewportRef.current;
    const viewport = window.visualViewport;
    if (!el || !viewport) return;
    const fitViewport = () => {
      if (viewport.scale !== 1) return;
      el.style.height = `${viewport.height}px`;
      el.style.top = `${viewport.offsetTop}px`;
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
    };
    fitViewport();
    viewport.addEventListener("resize", fitViewport);
    viewport.addEventListener("scroll", fitViewport);
    return () => {
      viewport.removeEventListener("resize", fitViewport);
      viewport.removeEventListener("scroll", fitViewport);
    };
  }, [authed, booting]);

  // 主题状态
  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem("fc_mobile_theme");
    if (saved === "dark") return true;
    if (saved === "light") return false;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--fc-bg").trim();
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute("content", bg));
    localStorage.setItem("fc_mobile_theme", isDark ? "dark" : "light");
  }, [isDark]);

  // 运行时数据
  const [profiles, setProfiles] = useState<EnvProfile[]>([]);
  const [snapshots, setSnapshots] = useState<Record<string, EnvConnectionSnapshot>>({});
  const [projectsByEnv, setProjectsByEnv] = useState<Record<string, WorkspaceProject[]>>({});
  const [pendingApprovals, setPendingApprovals] = useState<PendingServerRequest[]>([]);
  const [activeEnvId, setActiveEnvId] = useState<string | null>(null);
  const [threadsByEnv, setThreadsByEnv] = useState<Record<string, ThreadSummary[]>>({});
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [activeThread, setActiveThread] = useState<ThreadSummary | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [loadingMoreTurns, setLoadingMoreTurns] = useState(false);
  const [threadTailLimit, setThreadTailLimit] = useState(12);
  const [threadPagination, setThreadPagination] = useState<MobileThreadPagination | null>(null);
  const openThreadSeqRef = useRef(0);
  const refreshTimerRef = useRef<number | null>(null);
  /** 移动端会话 LRU 内存缓存（按 envId:threadId 严格隔离，切回已读会话 0ms 秒开） */
  const threadCacheRef = useRef<
    Map<
      string,
      {
        thread: ThreadSummary;
        pagination: MobileThreadPagination | null;
        tailLimit: number;
        summaryUpdatedAt: number | null;
        cachedAt: number;
      }
    >
  >(new Map());
  const threadsByEnvRef = useRef<Record<string, ThreadSummary[]>>({});
  const [streamingDelta, setStreamingDelta] = useState("");
  const [wsConnected, setWsConnected] = useState(false);
  const [loadingThreads, setLoadingThreads] = useState(false);

  // UI 抽屉/弹窗与输入状态
  const [projectPicker, setProjectPicker] = useState(false);
  const [canMoveThreads, setCanMoveThreads] = useState(false);
  const [canSaveProjects, setCanSaveProjects] = useState(false);
  const [canControlThreads, setCanControlThreads] = useState(false);
  const [queuedByThread, setQueuedByThread] = useState<Record<string, MobileQueuedMessage[]>>({});
  const queuedByThreadRef = useRef<Record<string, MobileQueuedMessage[]>>({});
  const [renameTarget, setRenameTarget] = useState<{
    envId: string;
    threadId: string;
    name: string;
  } | null>(null);
  const [atFiles, setAtFiles] = useState<Array<{ path: string; file_name: string }>>([]);
  const [selectedPaths, setSelectedPaths] = useState<Record<string, string>>({});
  const [choices, setChoices] = useState<Record<string, ModelChoice>>({});
  const [policies, setPolicies] = useState<
    Record<string, Pick<ThreadRuntimeSettings, "approvalPolicy" | "sandboxMode">>
  >({});
  const [pendingImages, setPendingImages] = useState<
    Array<{ id: string; name: string; dataUrl: string }>
  >([]);
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [boards, setBoards] = useState<Board[]>([]);
  const [flows, setFlows] = useState<Flow[]>([]);
  const [loadingWorkflows, setLoadingWorkflows] = useState(false);
  const listRequests = useRef(new Map<string, number>());
  const [overview,setOverview]=useState(false);
  const [outcomes,setOutcomes]=useState<Record<string,string>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [diffSheetOpen, setDiffSheetOpen] = useState(false);
  const [diffSheetRaw, setDiffSheetRaw] = useState("");
  const [gitSnapshot, setGitSnapshot] = useState<GitWorkspaceSnapshot | null>(null);
  const [loadingGit, setLoadingGit] = useState(false);
  const [statusSheetOpen, setStatusSheetOpen] = useState(false);
  const [fileSheetOpen, setFileSheetOpen] = useState(false);
  const [fileSheetLoading, setFileSheetLoading] = useState(false);
  const [fileSheetError, setFileSheetError] = useState<string | null>(null);
  const [fileSheetData, setFileSheetData] = useState<MobileFilePreviewData | null>(null);
  const [fileSheetRawUrl, setFileSheetRawUrl] = useState<string | null>(null);
  const mobileImageCacheRef = useRef<Map<string, string>>(new Map());
  const draftKey = JSON.stringify([activeEnvId, activeThreadId]);
  const [draft, setDraft, resetDrafts] = useThreadDraft<string>(draftKey, "");
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState<{ type: "info" | "error"; text: string } | null>(null);
  const showToast = useCallback((text: string, type: "info" | "error" = "error") => {
    setToast({ type, text });
  }, []);

  // 划词引用（支持连续多条）与移动端侧边追问状态
  const [pendingSelection, setPendingSelection] = useState<{
    text: string;
    source?: string;
    turnId?: string;
  } | null>(null);
  const [mainQuotes, setMainQuotes, resetQuotes] = useThreadDraft<MobileQuoteItem[]>(draftKey, []);
  const [sideSheetOpen, setSideSheetOpen] = useState(false);
  const [sideQuotes, setSideQuotes] = useState<MobileQuoteItem[]>([]);
  const [sideInheritContext, setSideInheritContext] = useState<boolean>(() =>
    loadMobileSideInherit()
  );
  const [sideThreadIdByEnv, setSideThreadIdByEnv] = useState<Record<string, string | null>>({});
  const [sideThreadIdsByEnv, setSideThreadIdsByEnv] = useState<Record<string, string[]>>(() =>
    loadMobileSideThreadIds()
  );
  const [sideThread, setSideThread] = useState<ThreadSummary | null>(null);
  const [sideStreamingDelta, setSideStreamingDelta] = useState("");
  const [sideSending, setSideSending] = useState(false);

  const [liveActivityPrivate, setLiveActivityPrivate] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_LIVE_ACTIVITY_PRIVATE) === "1";
    } catch {
      return false;
    }
  });
  const toggleLiveActivityPrivate = useCallback(() => {
    setLiveActivityPrivate((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_LIVE_ACTIVITY_PRIVATE, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const { onEvent: trackEvent, onRead: trackRead, target } = useLiveActivity(
    authed,
    booting,
    wsConnected,
    profiles,
    pendingApprovals,
    {
      threadsByEnv,
      activeEnvId,
      activeThread,
      privateMode: liveActivityPrivate,
    }
  );
  const isComposingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const activeEnvIdRef = useRef<string | null>(null);
  const activeThreadIdRef = useRef<string | null>(null);
  const sideThreadIdRef = useRef<string | null>(null);
  const sideRefreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    activeEnvIdRef.current = activeEnvId;
  }, [activeEnvId]);

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  const activeSideThreadId = activeEnvId ? (sideThreadIdByEnv[activeEnvId] ?? null) : null;
  useEffect(() => {
    sideThreadIdRef.current = activeSideThreadId;
  }, [activeSideThreadId]);

  // 监听对话阅读区划词选区：防抖 120ms 在主输入框正上方展示克制的操作条，不与系统选区菜单重叠
  useEffect(() => {
    let timer: number | null = null;
    const evaluateSelection = () => {
      if (sideSheetOpen) {
        setPendingSelection(null);
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setPendingSelection(null);
        return;
      }
      if (isEditableElement(sel.anchorNode) || isEditableElement(sel.focusNode)) {
        setPendingSelection(null);
        return;
      }
      const zoneA = findSelectionZone(sel.anchorNode);
      const zoneB = findSelectionZone(sel.focusNode);
      if (!zoneA || !zoneB) {
        setPendingSelection(null);
        return;
      }
      const rawText = sel.toString().replace(/\r\n/g, "\n").trim();
      if (rawText.length < 2) {
        setPendingSelection(null);
        return;
      }
      const text = rawText.length > 2000 ? `${rawText.slice(0, 2000)}…` : rawText;
      const source = zoneA.getAttribute("data-selection-quote-zone") || "对话内容";
      const turnId = findSelectionTurnId(sel.anchorNode) ?? findSelectionTurnId(sel.focusNode);
      setPendingSelection({ text, source, turnId });
    };

    const onSelectionChange = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(evaluateSelection, 120);
    };

    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [sideSheetOpen]);

  const clearNativeSelection = useCallback(() => {
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }
    setPendingSelection(null);
  }, []);

  const loadSideThread = useCallback(async (envId: string, threadId: string) => {
    try {
      const { thread } = await companionApi.readThread(envId, threadId, {
        tail: 20,
        compact: true,
      });
      if (activeEnvIdRef.current === envId && sideThreadIdRef.current === threadId && thread) {
        trackRead(envId, thread);
        setSideThread(thread);
      }
    } catch {
      // ignore
    }
  }, [trackRead]);

  useEffect(() => {
    threadsByEnvRef.current = threadsByEnv;
  }, [threadsByEnv]);

  useEffect(() => {
    queuedByThreadRef.current = queuedByThread;
  }, [queuedByThread]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const loadThreads = useCallback(async (envId: string) => {
    const request = (listRequests.current.get(envId) ?? 0) + 1;
    listRequests.current.set(envId, request);
    setLoadingThreads(true);
    try {
      const list = await companionApi.listThreads(envId);
      if (listRequests.current.get(envId) !== request) return;
      const now = Date.now();
      setThreadsByEnv((prev) => ({
        ...prev, [envId]: reconcileThreads(prev[envId] ?? [], list, now),
      }));
    } catch {
      // ignore if disconnected
    } finally {
      if (listRequests.current.get(envId) === request) setLoadingThreads(false);
    }
  }, []);

  useEffect(() => {
    if (drawerOpen && activeEnvId && snapshots[activeEnvId]?.state === "connected") {
      void loadThreads(activeEnvId);
    }
  }, [drawerOpen, activeEnvId, snapshots, loadThreads]);

  const recordThread = useCallback((envId: string, thread: ThreadSummary) => {
    setThreadsByEnv((prev) => ({
      ...prev, [envId]: upsertSummary(prev[envId] ?? [], thread),
    }));
  }, []);

  const projectChanged = useCallback((envId: string, threadId: string, cwd: string) => {
    listRequests.current.set(envId, (listRequests.current.get(envId) ?? 0) + 1);
    threadCacheRef.current.delete(`${envId}:${threadId}`);
    setThreadsByEnv((prev) => ({
      ...prev, [envId]: (prev[envId] ?? []).map((t) => t.id === threadId ? { ...t, cwd } : t),
    }));
    if (activeEnvIdRef.current === envId) {
      setLoadingThreads(false);
      if (activeThreadIdRef.current === threadId) {
        setActiveThread((t) => t?.id === threadId ? { ...t, cwd } : t);
        setSelectedPaths((prev) => ({ ...prev, [envId]: cwd }));
        setGitSnapshot(null);
      }
    }
  }, []);

  const openThread = useCallback(
    async (
      envId: string,
      threadId: string,
      opts?: {
        tail?: number;
        silent?: boolean;
        forceRefresh?: boolean;
        initialPage?: { thread: ThreadSummary; pagination: MobileThreadPagination };
      }
    ) => {
      const seq = ++openThreadSeqRef.current;
      const cacheKey = `${envId}:${threadId}`;
      setOutcomes(prev=>({...prev,[cacheKey]:""}));
      const previous = threadCacheRef.current.get(cacheKey);
      const isSwitching = activeThreadIdRef.current !== threadId;

      const summary = (threadsByEnvRef.current[envId] ?? []).find((t) => t.id === threadId);
      const cached = summary?.cwd && previous?.thread.cwd !== summary.cwd ? undefined : previous;
      const targetTail = opts?.tail ?? (cached ? cached.tailLimit : isSwitching ? 12 : threadTailLimit);
      const summaryUpdatedAt = summary?.updatedAt ?? null;
      const summaryStatus =
        typeof summary?.status === "string" ? summary.status : summary?.status?.type;
      const isSummaryActive = summaryStatus === "active";

      setActiveThreadId(threadId);
      const path = summary?.cwd || cached?.thread.cwd;
      if (path) setSelectedPaths((prev) => ({ ...prev, [envId]: path }));
      if (isSwitching) {
        setStreamingDelta("");
      }

      // 1. 命中缓存：立即 0ms 展示已缓存会话，避免切会话闪白等待
      if (cached && (!opts?.tail || opts.tail <= cached.tailLimit)) {
        setActiveThread(cached.thread);
        setThreadPagination(cached.pagination);
        setThreadTailLimit(cached.tailLimit);
        setLoadingThread(false);
        setLoadingMoreTurns(false);

        const cachedHasRunning = (cached.thread.turns ?? []).some(
          (t) => t.status === "inProgress"
        );
        const unchanged =
          !opts?.forceRefresh &&
          !isSummaryActive &&
          !cachedHasRunning &&
          summaryUpdatedAt !== null &&
          cached.summaryUpdatedAt === summaryUpdatedAt;
        // 历史静态会话时间戳未变且非强制刷新：0 网络请求，直接秒切
        if (unchanged) {
          return;
        }
      } else if (isSwitching) {
        setActiveThread(null);
        setThreadPagination(null);
        setThreadTailLimit(12);
      }

      const showLoading = !opts?.silent && !cached;
      if (showLoading) {
        setLoadingThread(true);
      } else if (!opts?.silent && opts?.tail && opts.tail > (cached?.tailLimit ?? threadTailLimit)) {
        setLoadingMoreTurns(true);
      }

      try {
        const readRes = opts?.initialPage
          ? { ...opts.initialPage, queuedMessages: undefined }
          : await companionApi.readThread(envId, threadId, {
              tail: targetTail,
              compact: true,
            });
        const { thread, pagination } = readRes;
        if (openThreadSeqRef.current !== seq || activeEnvIdRef.current !== envId) return;
        if (Array.isArray(readRes.queuedMessages)) {
          const qKey = JSON.stringify([envId, threadId]);
          setQueuedByThread((prev) => {
            const localOnly = (prev[qKey] ?? []).filter((m) => m.localOnly);
            return { ...prev, [qKey]: [...readRes.queuedMessages!, ...localOnly] };
          });
        }
        const latest = threadsByEnvRef.current[envId]?.find((t) => t.id === threadId);
        // 合并列表项中已有的 name / preview（部分引擎 readThread 详情体不含标题字段）
        const mergedThread: ThreadSummary | null = thread
          ? {
              ...thread,
              name:
                thread.name && thread.name !== "(untitled)"
                  ? thread.name
                  : summary?.name && summary.name !== "(untitled)"
                    ? summary.name
                    : thread.name,
              preview: thread.preview?.trim()
                ? thread.preview
                : summary?.preview?.trim()
                  ? summary.preview
                  : thread.preview,
              cwd: latest?.cwd || thread.cwd || summary?.cwd || "",
              updatedAt: thread.updatedAt || summary?.updatedAt || 0,
            }
          : null;
        if (mergedThread) {
          // 维护最近 24 个会话的 LRU 缓存
          threadCacheRef.current.delete(cacheKey);
          threadCacheRef.current.set(cacheKey, {
            thread: mergedThread,
            pagination,
            tailLimit: targetTail,
            summaryUpdatedAt: mergedThread.updatedAt ?? summaryUpdatedAt,
            cachedAt: Date.now(),
          });
          if (threadCacheRef.current.size > 24) {
            const oldestKey = threadCacheRef.current.keys().next().value;
            if (oldestKey) threadCacheRef.current.delete(oldestKey);
          }
        }
        if (mergedThread) {
          if (mergedThread.cwd) setSelectedPaths((prev) => ({ ...prev, [envId]: mergedThread.cwd }));
          recordThread(envId, mergedThread);
          if (!opts?.initialPage) trackRead(envId, mergedThread);
        }
        setActiveThread(mergedThread);
        setStreamingDelta("");
        setThreadPagination(pagination);
        setThreadTailLimit(targetTail);
      } catch (err) {
        if (openThreadSeqRef.current !== seq || activeEnvIdRef.current !== envId) return;
        if (!cached) {
          showToast(err instanceof Error ? err.message : "读取会话失败");
        }
      } finally {
        if (openThreadSeqRef.current === seq) {
          setLoadingThread(false);
          setLoadingMoreTurns(false);
        }
      }
    },
    [threadTailLimit, recordThread, showToast, trackRead]
  );

  const selectTask = (env?:string,id?:string)=>{
    if(!env || !id || snapshots[env]?.state!=="connected"){setOverview(true);return;}
    setDrawerOpen(false);setOverview(false);
    if(env!==activeEnvId){setSideThread(null);setSideStreamingDelta("");setActiveThread(null);setStreamingDelta("");clearNativeSelection();}
    activeEnvIdRef.current=env;setActiveEnvId(env);void openThread(env,id);
  };
  const push=usePush(authed&&wsConnected,selectTask,target);

  const handleLoadMoreTurns = useCallback(() => {
    if (!activeEnvId || !activeThreadId || loadingMoreTurns) return;
    const nextTail = threadTailLimit + 20;
    void openThread(activeEnvId, activeThreadId, { tail: nextTail, forceRefresh: true });
  }, [activeEnvId, activeThreadId, loadingMoreTurns, openThread, threadTailLimit]);

  const loadBootstrap = useCallback(async () => {
    const data = await companionApi.bootstrap();
    setProfiles(data.profiles);
    setSnapshots(data.snapshots);
    setProjectsByEnv(data.projectsByEnv);
    setCanMoveThreads(data.supportsThreadMove === true);
    setCanSaveProjects(data.supportsProjectManagement === true);
    setCanControlThreads(data.supportsThreadControl === true);
    if (data.queuedByThread && typeof data.queuedByThread === "object") {
      setQueuedByThread((prev) => {
        const next: Record<string, MobileQueuedMessage[]> = {};
        for (const [k, list] of Object.entries(data.queuedByThread ?? {})) {
          if (Array.isArray(list)) next[k] = list;
        }
        for (const [k, list] of Object.entries(prev)) {
          const localOnly = list.filter((m) => m.localOnly);
          if (localOnly.length > 0) {
            next[k] = [...(next[k] ?? []), ...localOnly];
          }
        }
        return next;
      });
    }
    setPendingApprovals(data.pendingApprovals);

    setActiveEnvId((prev) => {
      if (prev && data.profiles.some((p) => p.id === prev)) return prev;
      const connected = data.profiles.find((p) => data.snapshots[p.id]?.state === "connected");
      return (connected ?? data.profiles[0])?.id ?? null;
    });

    const targetEnv =
      (activeEnvIdRef.current && data.profiles.some((p) => p.id === activeEnvIdRef.current)
        ? activeEnvIdRef.current
        : (data.profiles.find((p) => data.snapshots[p.id]?.state === "connected") ?? data.profiles[0])?.id) ??
      null;

    if (targetEnv && data.snapshots[targetEnv]?.state === "connected") {
      void loadThreads(targetEnv);
    }
  }, [loadThreads]);

  const handleWsEvent = useCallback(
    (ev: AppEvent) => {
      trackEvent(ev);
      if (ev.kind === "serverRequest") {
        const idStr = JSON.stringify(ev.requestId);
        setPendingApprovals((prev) => [
          ...prev.filter((x) => x.envId !== ev.envId || x.id !== idStr),
          {
            id: idStr,
            rawId: ev.requestId,
            envId: ev.envId,
            method: ev.method,
            params: ev.params ?? {},
            receivedAt: Date.now(),
          },
        ]);
        return;
      }

      if (ev.kind === "connectionStateChanged") {
        void loadBootstrap();
        return;
      }

      if (ev.kind === "notification") {
        if (ev.method === "serverRequest/resolved") {
          const idStr = JSON.stringify(ev.params?.requestId);
          setPendingApprovals((prev) => prev.filter((x) => x.envId !== ev.envId || x.id !== idStr));
          return;
        }

        const tid = typeof ev.params?.threadId === "string" ? ev.params.threadId : null;
        if (tid && ev.method === "feathercode/threadQueueChanged") {
          const serverQueue = Array.isArray(ev.params?.queue)
            ? (ev.params.queue as MobileQueuedMessage[])
            : [];
          const qKey = JSON.stringify([ev.envId, tid]);
          setQueuedByThread((prev) => {
            const localOnly = (prev[qKey] ?? []).filter((m) => m.localOnly);
            return { ...prev, [qKey]: [...serverQueue, ...localOnly] };
          });
          return;
        }
        if (tid && ev.method === "thread/name/updated" && typeof ev.params?.threadName === "string") {
          const nextName = ev.params.threadName;
          setThreadsByEnv((prev) => ({
            ...prev,
            [ev.envId]: (prev[ev.envId] ?? []).map((t) =>
              t.id === tid ? { ...t, name: nextName } : t
            ),
          }));
          if (activeEnvIdRef.current === ev.envId && activeThreadIdRef.current === tid) {
            setActiveThread((prev) => (prev && prev.id === tid ? { ...prev, name: nextName } : prev));
          }
          return;
        }
        if (tid && ev.method === "feathercode/threadProjectChanged" && typeof ev.params.cwd === "string") {
          projectChanged(ev.envId, tid, ev.params.cwd);
          return;
        }
        if (ev.method === "thread/started") {
          const thread = ev.params?.thread as ThreadSummary | undefined;
          if (thread?.id) recordThread(ev.envId, { ...thread, updatedAt: Date.now() });
        }
        if (tid && ev.method === "thread/archived") {
          setThreadsByEnv((prev) => ({
            ...prev, [ev.envId]: (prev[ev.envId] ?? []).filter((t) => t.id !== tid),
          }));
        }
        if (tid && (ev.method === "turn/started" || ev.method === "turn/completed")) {
          const updatedAt = Date.now();
          const result=(ev.params.turn as {status?:string})?.status;
          setOutcomes(prev=>({...prev,[ev.envId+":"+tid]:ev.method==="turn/started"?"":result==="failed"?"failed":ev.envId!==activeEnvIdRef.current||tid!==activeThreadIdRef.current?"unread":""}));
          setThreadsByEnv((prev) => {
            const list = prev[ev.envId] ?? [];
            const current = list.find((t) => t.id === tid);
            if (!current) return prev;
            return {
              ...prev,
              [ev.envId]: upsertSummary(list, {
                ...current, updatedAt,
                status: { type: ev.method === "turn/started" ? "active" : "idle" },
              }),
            };
          });
          if (ev.method === "turn/completed" || !threadsByEnvRef.current[ev.envId]?.some((t) => t.id === tid)) {
            void loadThreads(ev.envId);
          }
          // 兼容旧版 Mac 宿主：若本地有降级排队消息，本轮一结束立即自动出队发送
          if (ev.method === "turn/completed") {
            const qKey = JSON.stringify([ev.envId, tid]);
            const curQueue = queuedByThreadRef.current[qKey] ?? [];
            const firstLocal = curQueue.find((m) => m.localOnly);
            if (firstLocal) {
              setQueuedByThread((prev) => ({
                ...prev,
                [qKey]: (prev[qKey] ?? []).filter((m) => m.id !== firstLocal.id),
              }));
              void companionApi
                .sendTurn(ev.envId, tid, {
                  text: firstLocal.text,
                  cwd: firstLocal.localCwd,
                  images: firstLocal.localImages,
                  model: firstLocal.localModel,
                  effort: firstLocal.localEffort,
                  approvalPolicy: firstLocal.localApprovalPolicy,
                  sandboxMode: firstLocal.localSandboxMode,
                  mode: "auto",
                })
                .then(() => {
                  if (activeEnvIdRef.current === ev.envId && activeThreadIdRef.current === tid) {
                    void openThread(ev.envId, tid, { silent: true, forceRefresh: true });
                  }
                })
                .catch((err) => {
                  showToast(err instanceof Error ? err.message : "排队消息自动发送失败");
                });
            }
          }
        }
        if (tid && (ev.envId !== activeEnvIdRef.current || tid !== activeThreadIdRef.current)) {
          if (
            ev.method === "turn/completed" ||
            ev.method === "turn/started" ||
            ev.method === "item/completed"
          ) {
            threadCacheRef.current.delete(`${ev.envId}:${tid}`);
          }
        }
        if (ev.envId === activeEnvIdRef.current && tid && tid === activeThreadIdRef.current) {
          // 实时事件即时归约到 activeThread，步骤、思考、工具、实时追加消息与回答毫秒级响应且彻底杜绝双份重影
          if (LIVE_THREAD_EVENTS.has(ev.method)) {
            let applied = false;
            setActiveThread((prev) => {
              if (!prev || prev.id !== tid) return prev;
              const next = applyLiveEventToThread(prev, ev);
              if (next && next !== prev) {
                applied = true;
                const cacheKey = `${ev.envId}:${tid}`;
                const cached = threadCacheRef.current.get(cacheKey);
                if (cached) {
                  threadCacheRef.current.set(cacheKey, {
                    ...cached,
                    thread: next,
                    summaryUpdatedAt: next.updatedAt ?? cached.summaryUpdatedAt,
                    cachedAt: Date.now(),
                  });
                }
              }
              return next;
            });
            if (
              ev.method === "item/agentMessage/delta" &&
              typeof ev.params?.delta === "string" &&
              !ev.params?.turnId &&
              !applied
            ) {
              setStreamingDelta((prev) => prev + String(ev.params.delta));
            }
          }
          if (
            ev.method === "turn/completed" ||
            ev.method === "turn/started" ||
            ev.method === "turn/diff/updated"
          ) {
            if (ev.method === "turn/completed") {
              setStreamingDelta("");
            }
            // 关键节点同步服务端权威快照，避免高频工具事件反复全量拉取造成界面抖动
            if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current);
            const delay = ev.method === "turn/completed" ? 150 : 900;
            refreshTimerRef.current = window.setTimeout(() => {
              refreshTimerRef.current = null;
              if (activeEnvIdRef.current === ev.envId && activeThreadIdRef.current === tid) {
                void openThread(ev.envId, tid, { silent: true, forceRefresh: true });
              }
            }, delay);
          }
        }
        // 同步处理移动端「侧边追问」会话的实时流式输出与刷新，不干扰主对话
        if (ev.envId === activeEnvIdRef.current && tid && tid === sideThreadIdRef.current) {
          if (LIVE_THREAD_EVENTS.has(ev.method)) {
            let applied = false;
            setSideThread((prev) => {
              if (!prev || prev.id !== tid) return prev;
              const next = applyLiveEventToThread(prev, ev);
              if (next && next !== prev) applied = true;
              return next;
            });
            if (
              ev.method === "item/agentMessage/delta" &&
              typeof ev.params?.delta === "string" &&
              !ev.params?.turnId &&
              !applied
            ) {
              setSideStreamingDelta((prev) => prev + String(ev.params.delta));
            }
          }
          if (ev.method === "turn/completed" || ev.method === "turn/started") {
            if (ev.method === "turn/completed") {
              setSideStreamingDelta("");
            }
            if (sideRefreshTimerRef.current) window.clearTimeout(sideRefreshTimerRef.current);
            const delay = ev.method === "turn/completed" ? 150 : 750;
            sideRefreshTimerRef.current = window.setTimeout(() => {
              sideRefreshTimerRef.current = null;
              if (activeEnvIdRef.current === ev.envId && sideThreadIdRef.current === tid) {
                void loadSideThread(ev.envId, tid);
              }
            }, delay);
          }
        }
      }
    },
    [loadBootstrap, loadSideThread, openThread, loadThreads, recordThread, showToast, trackEvent, projectChanged]
  );

  const connectWs = useCallback(() => {
    if (companionApi.isRelayMode()) {
      companionApi.setListeners(handleWsEvent, (online, hostOnline) => {
        setWsConnected(online && hostOnline !== false);
        if (online && hostOnline === false) {
          showToast("中继已连上，但你的 Mac 端暂未在线（请确认 Mac 已开启 FeatherCode 扫码远控）");
        }
      });
      void companionApi.ensureRelayConnected().catch(() => {});
      return;
    }
    if (wsRef.current && wsRef.current.readyState <= 1) return;
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    const ws = companionApi.openDirectWebSocket(handleWsEvent, (online) => {
      setWsConnected(online);
      if (!online) {
        wsRef.current = null;
        reconnectTimerRef.current = window.setTimeout(() => {
          connectWs();
        }, 2500);
      }
    });
    wsRef.current = ws;
  }, [handleWsEvent, showToast]);

  const disconnectWs = useCallback(() => {
    for (const timer of [refreshTimerRef, sideRefreshTimerRef]) {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
    }
    companionApi.disconnectRelay();
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    setWsConnected(false);
  }, []);

  const performLogin = useCallback(
    async (params: {
      mode: "direct" | "relay";
      baseUrl: string;
      token?: string;
      roomId?: string;
      e2eeKey?: string;
      name: string;
      cfAccessClientId?: string;
      cfAccessClientSecret?: string;
    }) => {
      setConnecting(true);
      setLoginError(null);
      try {
        if (params.mode === "relay") {
          const relayGw: SavedGateway = {
            id: `relay-${params.roomId?.slice(0, 12) ?? Date.now()}`,
            mode: "relay",
            name: params.name || "Mac 工作台",
            baseUrl: params.baseUrl,
            accessToken: "",
            relayRoomId: params.roomId,
            relayE2eeKey: params.e2eeKey,
          };
          companionApi.setGateway(relayGw);
          companionApi.setListeners(handleWsEvent, (online, hostOnline) => {
            setWsConnected(online && hostOnline !== false);
          });
          await companionApi.ensureRelayConnected();
          await loadBootstrap();
          setSavedGateways((prev) => {
            const next = [relayGw, ...prev.filter((g) => g.relayRoomId !== relayGw.relayRoomId)];
            saveGateways(next);
            return next;
          });
          saveActiveGatewayId(relayGw.id);
          setAuthed(true);
          setWsConnected(true);
          return;
        }

        const tempGw: SavedGateway = {
          id: `gw-${Date.now()}`,
          mode: "direct",
          name: params.name,
          baseUrl: params.baseUrl,
          accessToken: params.token ?? "",
          cfAccessClientId: params.cfAccessClientId,
          cfAccessClientSecret: params.cfAccessClientSecret,
        };
        companionApi.setGateway(tempGw);
        const loginRes = await companionApi.login(params.token ?? "");
        const finalGw: SavedGateway = { ...tempGw, sessionToken: loginRes.sessionToken };
        companionApi.setGateway(finalGw);

        if (params.baseUrl) {
          setSavedGateways((prev) => {
            const next = [finalGw, ...prev.filter((g) => g.baseUrl !== finalGw.baseUrl)];
            saveGateways(next);
            return next;
          });
          saveActiveGatewayId(finalGw.id);
        }

        await loadBootstrap();
        setAuthed(true);
        connectWs();
      } catch (err) {
        setLoginError(err instanceof Error ? err.message : "连接失败");
        setAuthed(false);
      } finally {
        setConnecting(false);
      }
    },
    [connectWs, handleWsEvent, loadBootstrap]
  );

  // 初始化检测 URL `#room=&key=` E2EE 扫码配对、`?pair=` 直连配对或已保存会话
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 1. 优先识别 URL `#` 中的 E2EE 扫码配对参数，读取后立刻清除地址栏锚点防历史残留
      const hashParsed = parsePairingInput(window.location.href);
      if (hashParsed?.mode === "relay") {
        window.history.replaceState({}, "", window.location.pathname);
        if (!cancelled) {
          setBooting(false);
          await performLogin({
            mode: "relay",
            baseUrl: hashParsed.baseUrl,
            roomId: hashParsed.roomId,
            e2eeKey: hashParsed.e2eeKey,
            name: hashParsed.name,
          });
        }
        return;
      }

      const search = new URLSearchParams(window.location.search);
      const pair = search.get("pair")?.trim();
      if (pair) {
        window.history.replaceState({}, "", window.location.pathname);
        setInitialPairToken(pair);
      }

      // 2. 尝试恢复已绑定的 E2EE 中继工作台或独立 App 工作台
      const saved = loadSavedGateways();
      const activeId = loadActiveGatewayId();
      const active = saved.find((g) => g.id === activeId) ?? saved[0];
      if (active && (active.mode === "relay" || isStandaloneMobileApp())) {
        companionApi.setGateway(active);
        companionApi.setListeners(handleWsEvent, (online, hostOnline) => {
          setWsConnected(online && hostOnline !== false);
        });
        try {
          if (active.mode === "relay") {
            await companionApi.ensureRelayConnected();
          }
          await loadBootstrap();
          if (!cancelled) {
            setAuthed(true);
            connectWs();
          }
          setBooting(false);
          return;
        } catch {
          // 恢复失败回落登录页
        }
      }

      // 3. 同源 Web 直连模式检查 Cookie 登录态
      if (!isStandaloneMobileApp()) {
        companionApi.setGateway(null);
        const ok = await companionApi.checkMe();
        if (ok && !cancelled) {
          try {
            await loadBootstrap();
            setAuthed(true);
            connectWs();
            setBooting(false);
            return;
          } catch {
            // ignore
          }
        }
        if (pair && !cancelled) {
          setBooting(false);
          await performLogin({
            mode: "direct",
            baseUrl: "",
            token: pair,
            name: window.location.hostname,
          });
          return;
        }
      }

      if (!cancelled) setBooting(false);
    })();

    return () => {
      cancelled = true;
      disconnectWs();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 手机切后台回来立刻无感恢复 WebSocket 与最新内容
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && authed) {
        connectWs();
        void loadBootstrap();
        if (activeEnvIdRef.current && activeThreadIdRef.current) {
          void openThread(activeEnvIdRef.current, activeThreadIdRef.current);
        }
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [authed, connectWs, loadBootstrap, openThread]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeEnvId) ?? null,
    [profiles, activeEnvId]
  );
  const activeSnap = activeEnvId ? snapshots[activeEnvId] : undefined;
  const isConnected = activeSnap?.state === "connected";
  const activeThreadSummary = activeThreadId && activeEnvId
    ? (threadsByEnv[activeEnvId] ?? []).find((t) => t.id === activeThreadId) ?? null
    : null;
  const projectPath = activeThreadSummary?.cwd || activeThread?.cwd ||
    (activeEnvId && (selectedPaths[activeEnvId] || projectsByEnv[activeEnvId]?.[0]?.path)) ||
    activeProfile?.defaultCwd || null;
  const selection = resolveModelChoice(activeSnap, activeThread ?? activeThreadSummary, choices[draftKey]);
  // 未指定时让 AGY 沿用会话当前模型，避免把列表第一项强制写回旧会话。
  const modelId = activeProfile?.agentKind === "agy" && !choices[draftKey]?.model
    ? undefined : selection.model?.id;
  const effort = selection.effort;
  const currentTurns = useMemo(() => activeThread?.turns ?? [], [activeThread?.turns]);
  const activeTurnId = useMemo(
    () => currentTurns.find((t) => t.status === "inProgress")?.id ?? null,
    [currentTurns]
  );
  const activeSummaryRunning =
    activeThreadSummary?.status === "active" ||
    (typeof activeThreadSummary?.status === "object" && activeThreadSummary?.status?.type === "active");
  const activeThreadRunning =
    activeThread?.status === "active" ||
    (typeof activeThread?.status === "object" && activeThread?.status?.type === "active");
  const isRunning = Boolean(activeTurnId) || activeSummaryRunning || activeThreadRunning || Boolean(streamingDelta);
  const queueOnly = isRunning && activeProfile?.agentKind === "acp";
  const currentQueuedMessages = useMemo(
    () => (activeEnvId && activeThreadId ? queuedByThread[JSON.stringify([activeEnvId, activeThreadId])] ?? [] : []),
    [activeEnvId, activeThreadId, queuedByThread]
  );
  const sideQueuedCount =
    activeEnvId && activeSideThreadId
      ? (queuedByThread[JSON.stringify([activeEnvId, activeSideThreadId])] ?? []).length
      : 0;

  // `@` 工作区文件模糊搜索
  const atMatch = useMemo(() => {
    const m = /(?:^|\s)@([^\s@]{1,40})$/.exec(draft);
    return m ? m[1] : null;
  }, [draft]);

  useEffect(() => {
    if (!atMatch || !activeEnvId || !projectPath || !isConnected || !canControlThreads) {
      setAtFiles([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void companionApi
        .fuzzySearchFiles(activeEnvId, projectPath, atMatch)
        .then((list) => {
          if (!cancelled) setAtFiles(list.slice(0, 6));
        })
        .catch(() => {
          if (!cancelled) setAtFiles([]);
        });
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [atMatch, activeEnvId, projectPath, isConnected, canControlThreads]);

  const slashCommands = (() => {
    if (!draft.startsWith("/") || draft.includes("\n") || draft.includes(" ")) return [];
    const q = draft.slice(1).toLowerCase();
    const list: Array<{ cmd: string; desc: string; run: () => void }> = [
      { cmd: "/new", desc: "开启新会话", run: () => handleNewThread(null) },
      { cmd: "/diff", desc: "查看当前代码变更 Diff", run: () => void handleOpenDiffSheet() },
      ...(projectPath
        ? [{ cmd: "/files", desc: "浏览项目文件", run: () => void handleOpenFile(projectPath) }]
        : []),
      { cmd: "/status", desc: "查看环境与额度", run: () => setStatusSheetOpen(true) },
    ];
    if (activeEnvId && activeThreadId && activeProfile?.agentKind === "codex" && canControlThreads) {
      list.splice(1, 0, {
        cmd: "/compact",
        desc: "压缩当前会话上下文",
        run: () => void handleCompactThread(),
      });
    }
    return list.filter((item) => item.cmd.slice(1).includes(q));
  })();

  const handleOpenFile = useCallback(
    async (targetPath: string) => {
      if (!activeEnvId || !targetPath.trim()) return;
      const root = projectPath || "/";
      const knownPaths = collectKnownThreadPaths(activeThread?.turns);
      const resolvedTarget = resolvePathFromKnownThreadFiles(targetPath, root, knownPaths);
      setFileSheetOpen(true);
      setFileSheetLoading(true);
      setFileSheetError(null);
      setFileSheetData(null);
      setFileSheetRawUrl(null);
      try {
        const data = await companionApi.readFile(
          activeEnvId,
          root,
          resolvedTarget,
          activeThreadId
        );
        setFileSheetData(data);
        if (!companionApi.isRelayMode()) {
          const url = await companionApi.resolveRawFileUrl(activeEnvId, root, data.path);
          setFileSheetRawUrl(url);
        }
      } catch (err) {
        setFileSheetError(err instanceof Error ? err.message : "读取文件失败");
      } finally {
        setFileSheetLoading(false);
      }
    },
    [activeEnvId, projectPath, activeThread, activeThreadId]
  );

  const handleOpenDiffSheet = async (turnDiff?: string) => {
    setDiffSheetRaw(turnDiff ?? "");
    setDiffSheetOpen(true);
    const cwd = projectPath;
    if (!activeEnvId || !cwd) return;
    setLoadingGit(true);
    try {
      const snap = await companionApi.inspectGit(activeEnvId, cwd);
      setGitSnapshot(snap);
    } catch {
      // ignore
    } finally {
      setLoadingGit(false);
    }
  };

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [draftKey, draft]);

  const handleNewThread = useCallback(
    (cwd?: string | null) => {
      if (!activeEnvId) return;
      const path = cwd || projectPath;
      if (path) setSelectedPaths((prev) => ({ ...prev, [activeEnvId]: path }));
      openThreadSeqRef.current++;
      clearNativeSelection();
      setActiveThreadId(null);
      setActiveThread(null);
      setStreamingDelta("");
      setThreadPagination(null);
      setLoadingThread(false);
      setLoadingMoreTurns(false);
      setProjectPicker(false);
    },
    [activeEnvId, clearNativeSelection, projectPath]
  );

  const handleForkTurn = useCallback(async (turnId: string) => {
    if (!activeEnvId || !activeThreadId || !activeProfile || !isConnected) return;
    const isAgy = activeProfile.agentKind !== "codex";
    const target = activeThread?.turns?.find((turn) => turn.id === turnId);
    if (target?.status !== "completed" || target.error ||
        (isAgy && (target !== activeThread?.turns?.at(-1) || streamingDelta))) return;
    try {
      const fork = await companionApi.forkThread(
        activeEnvId, activeThreadId, projectPath,
        isAgy ? undefined : turnId
      );
      if (!fork?.id || fork.id === activeThreadId) throw new Error("未返回独立的新会话");
      if (!isAgy && fork.turns?.at(-1)?.id !== turnId) {
        throw new Error("无法确认分支截止轮次，请更新 Mac 端后重试");
      }
      if (activeEnvIdRef.current !== activeEnvId) return;
      const branch = {
        ...fork,
        forkedFromId: activeThreadId,
        preview: fork.preview || activeThread?.preview || activeThread?.name || "会话分支",
      };
      recordThread(activeEnvId, { ...branch, updatedAt: Date.now() });
      if (activeThreadIdRef.current !== activeThreadId) return;
      clearNativeSelection();
      await openThread(activeEnvId, branch.id, {
        forceRefresh: true,
        initialPage: fork.mobilePagination ? { thread: branch, pagination: fork.mobilePagination } : undefined,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "分支到新聊天失败");
    }
  }, [activeEnvId, activeThreadId, activeThread, activeProfile, isConnected, streamingDelta,
    clearNativeSelection, openThread, recordThread, projectPath, showToast]);

  const loadWorkflows = useCallback(async () => {
    setLoadingWorkflows(true);
    try {
      const data = await companionApi.getWorkflows();
      setBoards(Array.isArray(data.boards) ? (data.boards as Board[]) : []);
      setFlows(Array.isArray(data.list) ? (data.list as Flow[]) : []);
    } catch {
      // 兼容旧版 Mac 伴侣网关（尚无 /api/workflows）
    } finally {
      setLoadingWorkflows(false);
    }
  }, []);

  const saveWorkflows = useCallback(async (nextBoards: Board[], nextFlows: Flow[]) => {
    setBoards(nextBoards);
    setFlows(nextFlows);
    await companionApi.saveWorkflows({ boards: nextBoards, list: nextFlows });
  }, []);

  const handlePickImages = useCallback((files: FileList | File[] | null) => {
    if (!files || !files.length) return;
    const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (!list.length) return;
    for (const file of list.slice(0, 8)) {
      if (file.size > 10 * 1024 * 1024) {
        showToast(`图片 ${file.name} 超过 10MB 限制`);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === "string" ? reader.result : "";
        if (!dataUrl.startsWith("data:image/")) return;
        setPendingImages((prev) =>
          prev.length >= 8
            ? prev
            : [...prev, { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: file.name || "图片", dataUrl }]
        );
      };
      reader.readAsDataURL(file);
    }
  }, [showToast]);

  const handleLaunchBoardCard = useCallback(
    async (card: Flow) => {
      const step = card.steps[0];
      if (!step) throw new Error("该卡片缺少执行步骤");
      const envId = step.env;
      const cwd = step.cwd || projectPath;
      const promptText = step.literal
        ? step.prompt
        : step.prompt.replace(/\{\{输入\}\}/g, card.input || card.title);
      const started = await companionApi.startThread(envId, cwd, step.model || undefined);
      if (!started?.id) throw new Error("无法为卡片创建执行会话");
      const policy = step.write
        ? { approvalPolicy: "on-request", sandboxMode: "workspace-write" }
        : { approvalPolicy: "on-request", sandboxMode: "read-only" };
      await companionApi.sendTurn(envId, started.id, {
        text: promptText,
        cwd,
        model: step.model || undefined,
        ...policy,
        isNewChat: true,
      });
      const updated = flows.map((f) =>
        f.id === card.id
          ? {
              ...f,
              state: "active" as const,
              time: Date.now(),
              results: {
                ...f.results,
                0: { state: "running" as const, thread: started.id, start: Date.now() },
              },
            }
          : f
      );
      await saveWorkflows(boards, updated);
      void loadThreads(envId);
    },
    [boards, flows, loadThreads, projectPath, saveWorkflows]
  );

  const handleLaunchSquad = useCallback(
    async (name: string, goal: string, mode: "relay" | "parallel") => {
      if (!activeEnvId || !projectPath) throw new Error("请先连接环境并选择项目目录");
      const boardId = `${activeEnvId}:${projectPath.replace(/\/+$/, "") || "/"}`;
      const steps =
        mode === "relay"
          ? [
              { name: "执行实现", env: activeEnvId, cwd: projectPath, model: "", prompt: "{{输入}}", write: true },
              { name: "代码审查", env: activeEnvId, cwd: projectPath, model: "", prompt: "请审查上一步的结果并指出风险：\n\n{{1}}", write: false },
            ]
          : [
              { name: "方案 A", env: activeEnvId, cwd: projectPath, model: "", prompt: "{{输入}}", write: false },
              { name: "方案 B", env: activeEnvId, cwd: projectPath, model: "", prompt: "{{输入}}", write: false, parallel: true },
              { name: "综合汇总", env: activeEnvId, cwd: projectPath, model: "", prompt: "请综合对比前两份方案给出最终建议：\n\n方案 A：\n{{1}}\n\n方案 B：\n{{2}}", write: false },
            ];
      const newCard: Flow = {
        id: crypto.randomUUID(),
        boardId,
        title: `${name} · ${goal.slice(0, 18)}`,
        input: goal,
        state: "draft",
        time: Date.now(),
        results: {},
        steps,
      };
      const nextBoards = boards.some((b) => b.id === boardId)
        ? boards
        : [{ id: boardId, name: projectPath.split("/").pop() || "项目看板", env: activeEnvId, cwd: projectPath }, ...boards];
      const nextFlows = [newCard, ...flows];
      await saveWorkflows(nextBoards, nextFlows);
      await handleLaunchBoardCard(newCard);
    },
    [activeEnvId, boards, flows, handleLaunchBoardCard, projectPath, saveWorkflows]
  );

  const handleSend = async (mode: "auto" | "steer" | "queue" = "auto") => {
    const trimmedDraft = draft.trim();
    if ((!trimmedDraft && mainQuotes.length === 0 && pendingImages.length === 0) || !activeEnvId || !isConnected || loadingThread || sending) return;
    const text = formatQuotesForPrompt(mainQuotes, trimmedDraft);
    const snapshotQuotes = mainQuotes;
    const snapshotImages = pendingImages;
    const envId = activeEnvId;
    const seq = openThreadSeqRef.current;
    const isFirstChat = !activeThreadId;
    const activePolicy = policies[draftKey] ?? { approvalPolicy: "default", sandboxMode: "default" };
    const effectiveMode: "auto" | "steer" | "queue" =
      mode === "queue" || (isRunning && activeProfile?.agentKind === "acp") ? "queue" : mode;
    let target = activeThread ?? activeThreadSummary;
    setSending(true);
    setDraft("");
    setMainQuotes([]);
    setPendingImages([]);
    setComposerExpanded(false);
    setAtFiles([]);
    try {
      if (!activeThreadId) {
        target = await companionApi.startThread(envId, projectPath, modelId);
        if (!target?.id) throw new Error("未返回新会话 ID");
      }
      const threadId = activeThreadId ?? target?.id;
      if (!threadId) throw new Error("未找到当前会话");
      const cwd = activeThreadId ? projectPath : target?.cwd || projectPath;
      const sendRes = await companionApi.sendTurn(envId, threadId, {
        text,
        cwd,
        activeTurnId,
        mode: effectiveMode,
        images: snapshotImages.length > 0 ? snapshotImages.map((img) => img.dataUrl) : undefined,
        isNewChat: isFirstChat,
        ...(isRunning && effectiveMode !== "queue"
          ? {}
          : {
              model: modelId,
              effort,
              approvalPolicy: activePolicy.approvalPolicy,
              sandboxMode: activePolicy.sandboxMode,
            }),
      });
      if (sendRes?.queued) {
        const qKey = JSON.stringify([envId, threadId]);
        if (Array.isArray(sendRes.queue)) {
          setQueuedByThread((prev) => ({ ...prev, [qKey]: sendRes.queue! }));
        }
        showToast(
          sendRes.reason === "steer_fallback"
            ? "当前任务阶段暂不支持实时追加，已自动加入队列，结束后将自动发送"
            : sendRes.reason === "agy_running"
              ? "当前任务执行中，已加入待发送队列，完成后将自动发送"
              : "已加入待发送队列，当前任务结束后自动发送",
          "info"
        );
        return;
      }
      if (sendRes?.steered) {
        showToast("已向当前执行中的任务追加指令", "info");
      }
      if (target) {
        const preview =
          (trimmedDraft || text).replace(/\s+/g, " ").slice(0, 120) ||
          (snapshotImages.length > 0 ? `[图片 ×${snapshotImages.length}]` : "");
        recordThread(envId, {
          ...target, cwd: cwd || "", updatedAt: Date.now(),
          name: target.name === "(untitled)" ? null : target.name,
          preview: target.preview?.trim() || preview,
        });
      }
      if (!activeThreadId) {
        const nextKey = JSON.stringify([envId, threadId]);
        setChoices((prev) => ({ ...prev, [nextKey]: { model: modelId, effort } }));
        setPolicies((prev) => ({ ...prev, [nextKey]: activePolicy }));
      }
      void loadThreads(envId);
      if (activeEnvIdRef.current === envId && activeThreadIdRef.current === activeThreadId &&
          (activeThreadId || openThreadSeqRef.current === seq)) {
        await openThread(envId, threadId, { silent: !!activeThreadId, forceRefresh: true });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "发送失败";
      // 兼容旧版 Mac 宿主：若仍返回「正在运行」错误，自动降级至本地待发送队列，绝不丢失消息
      const looksRunningErr =
        activeThreadId &&
        (msg.includes("仍在运行") ||
          msg.includes("正在执行") ||
          msg.toLowerCase().includes("already running") ||
          msg.toLowerCase().includes("in progress"));
      if (looksRunningErr) {
        const qKey = JSON.stringify([envId, activeThreadId]);
        const localItem: MobileQueuedMessage = {
          id: `lq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          text,
          imageCount: snapshotImages.length,
          createdAt: Date.now(),
          localOnly: true,
          localImages: snapshotImages.length > 0 ? snapshotImages.map((img) => img.dataUrl) : undefined,
          localCwd: projectPath,
          localModel: modelId,
          localEffort: effort,
          localApprovalPolicy: activePolicy.approvalPolicy,
          localSandboxMode: activePolicy.sandboxMode,
        };
        setQueuedByThread((prev) => ({
          ...prev,
          [qKey]: [...(prev[qKey] ?? []), localItem],
        }));
        showToast("当前任务执行中，已加入待发送队列，完成后自动发送", "info");
      } else {
        setDraft(trimmedDraft);
        setMainQuotes(snapshotQuotes);
        setPendingImages(snapshotImages);
        showToast(msg);
      }
    } finally {
      setSending(false);
    }
  };

  const handleRemoveQueued = useCallback(
    async (item: MobileQueuedMessage) => {
      if (!activeEnvId || !activeThreadId) return;
      const qKey = JSON.stringify([activeEnvId, activeThreadId]);
      if (item.localOnly) {
        setQueuedByThread((prev) => ({
          ...prev,
          [qKey]: (prev[qKey] ?? []).filter((m) => m.id !== item.id),
        }));
        return;
      }
      try {
        const res = await companionApi.removeQueuedTurn(activeEnvId, activeThreadId, item.id);
        setQueuedByThread((prev) => {
          const localOnly = (prev[qKey] ?? []).filter((m) => m.localOnly);
          return { ...prev, [qKey]: [...(res.queue ?? []), ...localOnly] };
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : "移除排队消息失败");
      }
    },
    [activeEnvId, activeThreadId, showToast]
  );

  const handleEditQueued = useCallback(
    async (item: MobileQueuedMessage) => {
      await handleRemoveQueued(item);
      setDraft((prev) => (prev.trim() ? `${item.text}\n${prev}` : item.text));
      textareaRef.current?.focus();
    },
    [handleRemoveQueued, setDraft]
  );

  const handleSendQueuedNow = useCallback(
    async (item: MobileQueuedMessage) => {
      if (!activeEnvId || !activeThreadId) return;
      const qKey = JSON.stringify([activeEnvId, activeThreadId]);
      if (item.localOnly) {
        if (isRunning) {
          await companionApi.interruptTurn(activeEnvId, activeThreadId, activeTurnId);
          showToast("正在中断当前轮次，结束后将立即发送", "info");
          return;
        }
        setQueuedByThread((prev) => ({
          ...prev,
          [qKey]: (prev[qKey] ?? []).filter((m) => m.id !== item.id),
        }));
        await companionApi.sendTurn(activeEnvId, activeThreadId, {
          text: item.text,
          cwd: item.localCwd,
          images: item.localImages,
          model: item.localModel,
          effort: item.localEffort,
          approvalPolicy: item.localApprovalPolicy,
          sandboxMode: item.localSandboxMode,
          mode: "auto",
        });
        await openThread(activeEnvId, activeThreadId, { silent: true, forceRefresh: true });
        return;
      }
      try {
        const res = await companionApi.sendQueuedTurnNow(
          activeEnvId,
          activeThreadId,
          item.id,
          isRunning
        );
        setQueuedByThread((prev) => {
          const localOnly = (prev[qKey] ?? []).filter((m) => m.localOnly);
          return { ...prev, [qKey]: [...(res.queue ?? []), ...localOnly] };
        });
        showToast(
          res.interrupting ? "已打断当前任务，正在立即发送该消息" : "已立即发送",
          "info"
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : "立即发送失败");
      }
    },
    [activeEnvId, activeThreadId, activeTurnId, isRunning, openThread, showToast]
  );

  const handleCompactThread = useCallback(async () => {
    if (!activeEnvId || !activeThreadId) return;
    try {
      await companionApi.compactThread(activeEnvId, activeThreadId);
      showToast("已发起上下文压缩", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "压缩上下文失败");
    }
  }, [activeEnvId, activeThreadId, showToast]);

  const handleConfirmRename = useCallback(async () => {
    if (!renameTarget) return;
    const trimmed = renameTarget.name.trim();
    if (!trimmed) return;
    try {
      await companionApi.renameThread(renameTarget.envId, renameTarget.threadId, trimmed);
      setThreadsByEnv((prev) => ({
        ...prev,
        [renameTarget.envId]: (prev[renameTarget.envId] ?? []).map((t) =>
          t.id === renameTarget.threadId ? { ...t, name: trimmed } : t
        ),
      }));
      if (activeEnvId === renameTarget.envId && activeThreadId === renameTarget.threadId) {
        setActiveThread((prev) => (prev ? { ...prev, name: trimmed } : prev));
      }
      setRenameTarget(null);
      showToast("已重命名会话", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "重命名失败");
    }
  }, [activeEnvId, activeThreadId, renameTarget, showToast]);

  const handleArchiveThread = useCallback(
    async (envId: string, thread: ThreadSummary) => {
      const label = deriveThreadTitle(thread.name, thread.preview);
      if (!window.confirm(`确定归档会话「${label}」吗？`)) return;
      try {
        await companionApi.archiveThread(envId, thread.id, true);
        setThreadsByEnv((prev) => ({
          ...prev,
          [envId]: (prev[envId] ?? []).filter((t) => t.id !== thread.id),
        }));
        threadCacheRef.current.delete(`${envId}:${thread.id}`);
        if (activeEnvId === envId && activeThreadId === thread.id) {
          handleNewThread(null);
        }
        showToast("已归档会话", "info");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "归档会话失败");
      }
    },
    [activeEnvId, activeThreadId, handleNewThread, showToast]
  );

  const handleDisconnectEnv = useCallback(
    async (envId: string) => {
      try {
        await companionApi.disconnectEnv(envId);
        await loadBootstrap();
        showToast("已断开环境连接", "info");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "断开连接失败");
      }
    },
    [loadBootstrap, showToast]
  );

  const handleAddSelectionToMain = useCallback(() => {
    if (!pendingSelection) return;
    const item = pendingSelection;
    setMainQuotes((prev) =>
      prev.some((q) => q.text === item.text)
        ? prev
        : [
            ...prev,
            {
              id: Date.now() + Math.floor(Math.random() * 1000),
              text: item.text,
              source: item.source,
              turnId: item.turnId,
            },
          ]
    );
    clearNativeSelection();
    textareaRef.current?.focus();
  }, [clearNativeSelection, pendingSelection, setMainQuotes]);

  const handleAskSelectionInSideChat = useCallback(() => {
    if (!pendingSelection) return;
    const item = pendingSelection;
    setSideQuotes((prev) =>
      prev.some((q) => q.text === item.text)
        ? prev
        : [
            ...prev,
            {
              id: Date.now() + Math.floor(Math.random() * 1000),
              text: item.text,
              source: item.source,
              turnId: item.turnId,
            },
          ]
    );
    clearNativeSelection();
    setSideSheetOpen(true);
  }, [clearNativeSelection, pendingSelection]);

  const handleQuoteTurn = useCallback((turnId: string, answerText: string) => {
    const cleaned = answerText.replace(/\r\n/g, "\n").trim();
    const snippet = cleaned.length > 600 ? `${cleaned.slice(0, 600)}…` : cleaned;
    if (!snippet) return;
    setMainQuotes((prev) =>
      prev.some((q) => q.turnId === turnId && q.text === snippet)
        ? prev
        : [
            ...prev,
            {
              id: Date.now() + Math.floor(Math.random() * 1000),
              text: snippet,
              source: "整段回复",
              turnId,
            },
          ]
    );
    textareaRef.current?.focus();
  }, [setMainQuotes]);

  const handleSideAskTurn = useCallback((turnId: string, answerText: string) => {
    const cleaned = answerText.replace(/\r\n/g, "\n").trim();
    const snippet = cleaned.length > 600 ? `${cleaned.slice(0, 600)}…` : cleaned;
    if (snippet) {
      setSideQuotes((prev) =>
        prev.some((q) => q.turnId === turnId && q.text === snippet)
          ? prev
          : [
              ...prev,
              {
                id: Date.now() + Math.floor(Math.random() * 1000),
                text: snippet,
                source: "整段回复",
                turnId,
              },
            ]
      );
    }
    setSideSheetOpen(true);
  }, []);

  const handleSetSideInheritContext = useCallback((next: boolean) => {
    setSideInheritContext(next);
    try {
      localStorage.setItem(STORAGE_MOBILE_SIDE_INHERIT, next ? "true" : "false");
    } catch {
      // ignore
    }
  }, []);

  const handleNewSideChat = useCallback(() => {
    if (!activeEnvId) return;
    setSideThreadIdByEnv((prev) => ({ ...prev, [activeEnvId]: null }));
    setSideThread(null);
    setSideStreamingDelta("");
    setSideQuotes([]);
  }, [activeEnvId]);

  const handleSendSideMessage = useCallback(
    async (userText: string, mode: "auto" | "steer" | "queue" = "auto") => {
      if (!activeEnvId || sideSending) return;
      const trimmed = userText.trim();
      const quotesSnapshot = sideQuotes;
      if (!trimmed && quotesSnapshot.length === 0) return;

      const cwd = projectPath;
      const isCodex = activeProfile?.agentKind === "codex";

      setSideSending(true);
      try {
        let targetSideTid = sideThreadIdByEnv[activeEnvId] ?? null;
        let isFresh = false;
        let agyContextPrefix = "";

        if (!targetSideTid) {
          isFresh = true;
          if (isCodex && sideInheritContext && activeThreadId) {
            const forked = await companionApi.forkThread(activeEnvId, activeThreadId, cwd);
            if (!forked?.id) {
              throw new Error("继承主对话上下文派生分支失败");
            }
            targetSideTid = forked.id;
            setSideThread({
              ...forked,
              turns: forked.turns ?? activeThread?.turns ?? [],
            });
          } else {
            // AGY 开启「附带所在轮次上下文」时，纯本地提取所在轮次一问一答作为背景（零额外模型调用）
            if (!isCodex && sideInheritContext && activeThread?.turns?.length) {
              const targetTurnId = quotesSnapshot.find((q) => q.turnId)?.turnId;
              const targetTurn =
                (targetTurnId
                  ? activeThread.turns.find((t) => t.id === targetTurnId)
                  : null) ?? activeThread.turns[activeThread.turns.length - 1];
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
            const created = await companionApi.startThread(activeEnvId, cwd, modelId);
            if (!created?.id) {
              throw new Error("创建侧边追问会话失败");
            }
            targetSideTid = created.id;
            setSideThread(created);
          }

          // 登记到隐藏临时侧边集合，避免刷屏左侧抽屉主会话列表
          sideThreadIdRef.current = targetSideTid;
          setSideThreadIdByEnv((prev) => ({ ...prev, [activeEnvId]: targetSideTid }));
          setSideThreadIdsByEnv((prev) => {
            const set = new Set(prev[activeEnvId] ?? []);
            set.add(targetSideTid!);
            const next = { ...prev, [activeEnvId]: Array.from(set) };
            saveMobileSideThreadIds(next);
            return next;
          });
        }

        const finalText = formatQuotesForPrompt(
          quotesSnapshot,
          trimmed,
          isFresh ? agyContextPrefix : undefined
        );
        setSideQuotes([]);

        const runningSideTurnId =
          (sideThread?.turns ?? []).find((t) => t.status === "inProgress")?.id ?? null;

        const sideRes = await companionApi.sendTurn(activeEnvId, targetSideTid, {
          text: finalText,
          cwd,
          activeTurnId: runningSideTurnId,
          mode: runningSideTurnId && activeProfile?.agentKind === "acp" ? "queue" : mode,
          ...(runningSideTurnId ? {} : { model: modelId, effort }),
        });
        if (sideRes?.queued) {
          if (Array.isArray(sideRes.queue)) {
            const qKey = JSON.stringify([activeEnvId, targetSideTid]);
            setQueuedByThread((prev) => ({ ...prev, [qKey]: sideRes.queue! }));
          }
          showToast("侧边追问已加入待发送队列，当前轮次结束后自动发送", "info");
        } else {
          await loadSideThread(activeEnvId, targetSideTid);
        }
      } catch (err) {
        setSideQuotes(quotesSnapshot);
        showToast(err instanceof Error ? err.message : "侧边追问发送失败");
        throw err;
      } finally {
        setSideSending(false);
      }
    },
    [
      activeEnvId,
      activeProfile?.agentKind,
      projectPath,
      modelId,
      effort,
      activeThread?.turns,
      activeThreadId,
      loadSideThread,
      showToast,
      sideInheritContext,
      sideQuotes,
      sideSending,
      sideThread?.turns,
      sideThreadIdByEnv,
    ]
  );

  const handleInterruptSideChat = useCallback(async () => {
    if (!activeEnvId || !activeSideThreadId) return;
    const runningTurn = [...(sideThread?.turns ?? [])]
      .reverse()
      .find((t) => t.status === "inProgress");
    try {
      await companionApi.interruptTurn(activeEnvId, activeSideThreadId, runningTurn?.id ?? null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "中断侧边回答失败");
    }
  }, [activeEnvId, activeSideThreadId, showToast, sideThread?.turns]);

  const handlePromoteSideChatToMain = useCallback(async () => {
    if (!activeEnvId || !activeSideThreadId) return;
    const promotedId = activeSideThreadId;
    setSideThreadIdsByEnv((prev) => {
      const next = {
        ...prev,
        [activeEnvId]: (prev[activeEnvId] ?? []).filter((id) => id !== promotedId),
      };
      saveMobileSideThreadIds(next);
      return next;
    });
    setSideThreadIdByEnv((prev) => ({ ...prev, [activeEnvId]: null }));
    setSideThread(null);
    setSideStreamingDelta("");
    setSideSheetOpen(false);
    await loadThreads(activeEnvId);
    await openThread(activeEnvId, promotedId, { forceRefresh: true });
  }, [activeEnvId, activeSideThreadId, loadThreads, openThread]);

  const handleInterrupt = async () => {
    if (!activeEnvId || !activeThreadId || !isRunning) return;
    try {
      await companionApi.interruptTurn(activeEnvId, activeThreadId, activeTurnId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "中断失败");
    }
  };

  const handleLogout = async () => {
    disconnectWs();
    await releasePush();
    await companionApi.logout();
    saveActiveGatewayId(null);
    setAuthed(false);
    setDrawerOpen(false);
    openThreadSeqRef.current++;
    setActiveEnvId(null);
    setActiveThread(null);
    setActiveThreadId(null);
    threadCacheRef.current.clear();
    listRequests.current.clear();
    setThreadsByEnv({});
    setSelectedPaths({});
    setChoices({});
    setProjectPicker(false);
    resetDrafts();
    resetQuotes();
  };

  const mobileTailTaskLog = useCallback(
    (logPath: string) => {
      if (!activeEnvId) return Promise.resolve(null);
      return companionApi.tailTaskLog(activeEnvId, logPath);
    },
    [activeEnvId]
  );

  const mobileInspectSubagent = useCallback(
    (params: {
      subagentId?: string | null;
      logPath?: string | null;
      subagentIndex?: number;
      roleHint?: string | null;
    }) => {
      if (!activeEnvId) return Promise.resolve(null);
      return companionApi.inspectSubagent(activeEnvId, {
        ...params,
        parentThreadId: activeThreadId,
      });
    },
    [activeEnvId, activeThreadId]
  );

  const mobileMarkdownMedia = useMemo<MarkdownMediaContextValue>(
    () => ({
      allowExternalImages: true,
      openExternalUrl: (url: string) => {
        const trimmed = url.trim();
        if (!trimmed) return;
        if (isStandaloneMobileApp()) {
          void openUrl(trimmed).catch(() => {
            window.open(trimmed, "_blank", "noopener,noreferrer");
          });
        } else {
          window.open(trimmed, "_blank", "noopener,noreferrer");
        }
      },
      resolveLocalImage:
        activeEnvId && isConnected
          ? async (target: string) => {
              const root = projectPath || "/";
              const full =
                target.startsWith("/") || target.startsWith("~/")
                  ? target
                  : `${root.replace(/\/$/, "")}/${target}`;
              const cacheKey = `${activeEnvId}:${full}`;
              const cached = mobileImageCacheRef.current.get(cacheKey);
              if (cached) return cached;
              try {
                const res = await companionApi.readFile(activeEnvId, root, full);
                if (res.fileKind === "image" && res.dataBase64) {
                  const dataUrl = `data:${res.mimeType || "image/png"};base64,${res.dataBase64}`;
                  mobileImageCacheRef.current.set(cacheKey, dataUrl);
                  if (mobileImageCacheRef.current.size > 40) {
                    const oldest = mobileImageCacheRef.current.keys().next().value;
                    if (oldest) mobileImageCacheRef.current.delete(oldest);
                  }
                  return dataUrl;
                }
              } catch {
                // ignore
              }
              return null;
            }
          : undefined,
    }),
    [activeEnvId, isConnected, projectPath]
  );

  if (booting) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-background text-xs text-muted">
        正在连接 FeatherCode…
      </div>
    );
  }

  if (!authed) {
    return (
      <MobileLogin
        savedGateways={savedGateways}
        initialToken={initialPairToken}
        error={loginError}
        connecting={connecting}
        onLogin={performLogin}
        onSelectSaved={async (gw) => {
          await performLogin({
            mode: gw.mode,
            baseUrl: gw.baseUrl,
            token: gw.accessToken,
            roomId: gw.relayRoomId,
            e2eeKey: gw.relayE2eeKey,
            name: gw.name,
            cfAccessClientId: gw.cfAccessClientId,
            cfAccessClientSecret: gw.cfAccessClientSecret,
          });
        }}
        onDeleteSaved={(id) => {
          setSavedGateways((prev) => {
            const next = prev.filter((g) => g.id !== id);
            saveGateways(next);
            return next;
          });
        }}
      />
    );
  }

  const rlPrimary = activeSnap?.rateLimits?.rateLimits?.primary;
  const remainingPct = rlPrimary
    ? Math.max(0, Math.min(100, Math.round(100 - rlPrimary.usedPercent)))
    : null;

  // 顶栏标题多级回退：详情 name -> 列表 name -> 详情 preview -> 列表 preview -> 首条用户提问文本
  const isNewChat = !activeThreadId ||
    (!loadingThread && currentTurns.length === 0 && !streamingDelta && !threadPagination?.hasMore);
  const headerThreadTitle = (() => {
    if (isNewChat) return "新会话";
    let firstUserText = "";
    for (const turn of activeThread?.turns ?? []) {
      for (const it of turn.items ?? []) {
        if (it.type !== "userMessage") continue;
        const txt = (it.content ?? [])
          .filter((c) => c.type === "text" && c.text)
          .map((c) => c.text ?? "")
          .join(" ")
          .trim();
        if (txt) {
          firstUserText = txt;
          break;
        }
        if (it.text?.trim()) {
          firstUserText = it.text.trim();
          break;
        }
      }
      if (firstUserText) break;
    }
    const bestName =
      (activeThread?.name && activeThread.name !== "(untitled)" ? activeThread.name : null) ??
      (activeThreadSummary?.name && activeThreadSummary.name !== "(untitled)"
        ? activeThreadSummary.name
        : null);
    const bestPreview =
      activeThread?.preview?.trim() ||
      activeThreadSummary?.preview?.trim() ||
      firstUserText;
    return deriveThreadTitle(bestName, bestPreview);
  })();

  return (
    <MarkdownMediaProvider value={mobileMarkdownMedia}>
    <TaskLogTailProvider tailTaskLog={mobileTailTaskLog} inspectSubagent={mobileInspectSubagent}>
    <div ref={viewportRef} className={`relative flex h-[100dvh] w-full max-w-[100vw] flex-col bg-background text-foreground ${isNewChat ? "overflow-y-auto" : "overflow-hidden"}`}>
      {/* 极简原生感顶栏 */}
      <header
        className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-background/95 px-3 py-2 backdrop-blur-md"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 8px)" }}
      >
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-muted active:bg-surface-hover"
          aria-label="打开项目与会话菜单"
        >
          <Menu className="h-5 w-5" />
          <span
            className={`absolute top-2 right-2 h-2 w-2 rounded-full ring-2 ring-background ${
              wsConnected ? "bg-success" : "bg-warning"
            }`}
          />
        </button>

        <Overview open={overview} onChange={setOverview}
          extra={(push.available || isStandaloneMobileApp()) ? (
            <div className="flex flex-wrap items-center gap-2 py-2 text-xs">
              {push.available && (
                <button disabled={push.busy} className="fc-action" onClick={() => void push.toggle()}>
                  {push.busy ? "正在调节…" : push.enabled ? "关闭 iOS 状态推送" : "开启 iOS 状态推送"}
                </button>
              )}
              {isStandaloneMobileApp() && (
                <button
                  type="button"
                  className="fc-action"
                  onClick={toggleLiveActivityPrivate}
                  title="开启后锁屏任务卡仅展示引擎与进度，隐藏项目名和任务标题"
                >
                  {liveActivityPrivate ? "锁屏详情：已隐藏" : "锁屏详情：解锁可见"}
                </button>
              )}
              {push.error && <p className="w-full text-danger">{push.error}</p>}
            </div>
          ) : undefined}
          board={
            <MobileBoardView
              profiles={profiles}
              snapshots={snapshots}
              projectsByEnv={projectsByEnv}
              activeEnvId={activeEnvId}
              activeCwd={projectPath}
              boards={boards}
              flows={flows}
              loading={loadingWorkflows}
              onSaveFlows={saveWorkflows}
              onLaunchCard={handleLaunchBoardCard}
              onOpenThread={(envId, tid) => selectTask(envId, tid)}
            />
          }
          squad={
            <MobileSquadView
              profiles={profiles}
              snapshots={snapshots}
              activeEnvId={activeEnvId}
              activeCwd={projectPath}
              flows={flows}
              onLaunchSquad={handleLaunchSquad}
              onOpenThread={(envId, tid) => selectTask(envId, tid)}
            />
          }
          sources={profiles.map(profile=>({profile,state:snapshots[profile.id]?.state??"disconnected",
            threads:(threadsByEnv[profile.id]??[]).map(t=>outcomes[profile.id+":"+t.id]==="failed"?{...t,status:"failed"}:t),
            requests:pendingApprovals.filter(r=>r.envId===profile.id),limits:snapshots[profile.id]?.rateLimits,
            unread:(id:string)=>outcomes[profile.id+":"+id]==="unread"
          }))}
          onOpen={()=>{for(const p of profiles)if(snapshots[p.id]?.state==="connected")void loadThreads(p.id);void loadWorkflows();}}
          onRefresh={async()=>{
            await Promise.all([
              ...profiles.filter(p=>snapshots[p.id]?.state==="connected").map(async p=>{
                await Promise.all([loadThreads(p.id),companionApi.refreshRateLimits(p.id).catch(()=>null)]);
              }),
              loadWorkflows(),
            ]);await loadBootstrap();
          }}
          onRespond={async(req,result)=>{
            await companionApi.respondApproval(req.envId,req.rawId,result);
            setPendingApprovals(prev=>prev.filter(x=>x.envId!==req.envId||x.id!==req.id));
          }}
          onSelect={selectTask}/>
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex min-w-0 flex-1 flex-col items-center text-center"
        >
          <span className="max-w-full truncate text-[13.5px] font-semibold text-foreground">
            {(activeThread?.forkedFromId || activeThreadSummary?.forkedFromId) && "分支 · "}{headerThreadTitle}
          </span>
          <span className="flex items-center gap-1.5 text-[11px] text-subtle">
            {activeProfile && (
              <AgentIcon
                kind={activeProfile.agentKind}
                className={`size-3.5 shrink-0 ${activeProfile.agentKind === "agy" ? "text-accent" : "text-codex"}`}
              />
            )}
            <span className="truncate">
              {activeProfile
                ? `${activeProfile.agentKind === "acp" ? "ACP" : activeProfile.agentKind === "agy" ? "AGY" : "Codex"} · ${activeProfile.name}`
                : "选择环境"}
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          <Popover.Root open={toolsMenuOpen} onOpenChange={setToolsMenuOpen}>
            <Popover.Trigger asChild>
              <button
                type="button"
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl text-muted active:bg-surface-hover"
                aria-label="工作区工具"
              >
                <MoreHorizontal className="h-5 w-5" />
                {(activeSideThreadId || sideQuotes.length > 0 || (remainingPct !== null && remainingPct <= 15)) && (
                  <span className="absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-accent" />
                )}
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                side="bottom"
                align="end"
                sideOffset={6}
                collisionPadding={12}
                className="fc-popover-card z-50 w-52 rounded-2xl border border-border bg-surface p-1.5 text-[13px] text-foreground shadow-xl outline-none"
              >
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setSideSheetOpen(true);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left active:bg-surface-hover hover:bg-surface-hover"
                >
                  <span className="flex items-center gap-2">
                    <MessageSquarePlus className="size-4 text-muted" />
                    <span>侧边追问</span>
                  </span>
                  {(activeSideThreadId || sideQuotes.length > 0) && (
                    <span className="rounded-full bg-accent-subtle px-1.5 py-0.5 text-[10.5px] font-medium text-accent">
                      {sideQuotes.length > 0 ? `${sideQuotes.length} 引用` : "进行中"}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  disabled={!isConnected || !projectPath}
                  onClick={() => {
                    setToolsMenuOpen(false);
                    if (projectPath) void handleOpenFile(projectPath);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left active:bg-surface-hover hover:bg-surface-hover disabled:opacity-40"
                >
                  <FolderTree className="size-4 text-muted" />
                  <span>项目文件</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    void handleOpenDiffSheet();
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left active:bg-surface-hover hover:bg-surface-hover"
                >
                  <FileDiff className="size-4 text-muted" />
                  <span>代码变更 Diff</span>
                </button>
                <div className="my-1 h-px bg-border/80" />
                {activeEnvId && activeThreadId && isConnected && canControlThreads && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        setRenameTarget({
                          envId: activeEnvId,
                          threadId: activeThreadId,
                          name: headerThreadTitle,
                        });
                      }}
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left active:bg-surface-hover hover:bg-surface-hover"
                    >
                      <Pencil className="size-4 text-muted" />
                      <span>重命名会话</span>
                    </button>
                    {activeProfile?.agentKind === "codex" && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => {
                          setToolsMenuOpen(false);
                          void handleCompactThread();
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left active:bg-surface-hover hover:bg-surface-hover disabled:opacity-40"
                      >
                        <Sparkles className="size-4 text-muted" />
                        <span>压缩上下文</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        const target = activeThread ?? activeThreadSummary;
                        if (target) void handleArchiveThread(activeEnvId, target);
                      }}
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-danger active:bg-danger/10 hover:bg-danger/10"
                    >
                      <Archive className="size-4" />
                      <span>归档会话</span>
                    </button>
                    <div className="my-1 h-px bg-border/80" />
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setStatusSheetOpen(true);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left active:bg-surface-hover hover:bg-surface-hover"
                >
                  <span className="flex items-center gap-2">
                    <Gauge className="size-4 text-muted" />
                    <span>环境与额度</span>
                  </span>
                  {remainingPct !== null && (
                    <span className={`font-mono text-[11.5px] ${remainingPct <= 15 ? "text-warning" : "text-subtle"}`}>
                      {remainingPct}%
                    </span>
                  )}
                </button>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <button
            type="button"
            disabled={!isConnected}
            onClick={() => void handleNewThread(null)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-muted active:bg-surface-hover disabled:opacity-40"
            aria-label="新建会话"
          >
            <SquarePen className="h-4.5 w-4.5" />
          </button>
        </div>
      </header>

      {/* 全局置顶权限审批卡片 */}
      {pendingApprovals.length > 0 && (
        <MobileApprovalBanner
          key={JSON.stringify([pendingApprovals[0].envId,pendingApprovals[0].id])}
          request={pendingApprovals[0]}
          profiles={profiles}
          onRespond={async (req, result) => {
            await companionApi.respondApproval(req.envId, req.rawId, result);
            setPendingApprovals((prev) => prev.filter((x) => x.envId !== req.envId || x.id !== req.id));
          }}
        />
      )}

      {/* Toast 提示 */}
      {toast && (
        <div
          className={`mx-4 mt-2 rounded-xl border px-3 py-2 text-xs ${
            toast.type === "info"
              ? "border-accent/25 bg-accent-subtle/80 text-foreground"
              : "border-danger/30 bg-danger/10 text-danger"
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* 核心富排版对话阅读流 */}
      {!isNewChat && (
        <MobileChatStream
          turns={currentTurns}
          streamingDelta={streamingDelta}
          agentKind={activeProfile?.agentKind ?? "codex"}
          threadId={activeThreadId}
          cwd={projectPath}
          loadingThread={loadingThread}
          loadingMoreTurns={loadingMoreTurns}
          hasMoreTurns={Boolean(threadPagination?.hasMore)}
          hiddenTurnCount={
            threadPagination
              ? Math.max(0, threadPagination.totalTurns - threadPagination.returnedTurns)
              : 0
          }
          onLoadMoreTurns={handleLoadMoreTurns}
          onOpenDiffSheet={(raw) => void handleOpenDiffSheet(raw)}
          onOpenFile={(p) => void handleOpenFile(p)}
          onQuoteTurn={handleQuoteTurn}
          onSideAskTurn={handleSideAskTurn}
          onForkTurn={
            isConnected && !sending && activeSnap?.capabilities?.supportsThreadFork
              ? handleForkTurn
              : undefined
          }
        />
      )}

      {/* 同一个输入框从欢迎页过渡到会话底部，保留输入法状态 */}
      <div
        className={`shrink-0 bg-background pt-1.5 ${isNewChat ? "my-auto px-4" : "px-3"}`}
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 10px)" }}
      >
        {isNewChat && <NewChatGreeting />}
        {/* 划词停靠操作条：固定于主输入框正上方，避免与 iOS 系统原生选区菜单遮挡重叠 */}
        {pendingSelection && (
          <div className="mx-auto mb-2 max-w-2xl rounded-2xl border border-border-strong bg-surface px-3 py-2 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[12px] text-muted">
                <Quote className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span className="truncate text-foreground/90">
                  {pendingSelection.text.replace(/\s+/g, " ")}
                </span>
              </div>
              <button
                type="button"
                onPointerDown={(e) => e.preventDefault()}
                onClick={clearNativeSelection}
                className="shrink-0 rounded-lg p-1 text-subtle active:bg-surface-hover active:text-foreground"
                aria-label="取消选中"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                onPointerDown={(e) => e.preventDefault()}
                onClick={handleAddSelectionToMain}
                className="flex-1 rounded-xl border border-border-strong bg-background px-3 py-1.5 text-center text-[12.5px] font-medium text-foreground active:bg-surface-hover"
              >
                添加到对话
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.preventDefault()}
                onClick={handleAskSelectionInSideChat}
                className="flex-1 rounded-xl bg-accent px-3 py-1.5 text-center text-[12.5px] font-medium text-accent-fg active:opacity-85"
              >
                侧边追问
              </button>
            </div>
          </div>
        )}

        {/* 宿主/本地待发送队列列表（与 Mac 桌面端完全一致，锁屏/切后台也会自动执行） */}
        {currentQueuedMessages.length > 0 && (
          <div className="mx-auto mb-2 max-w-2xl rounded-2xl border border-border/85 bg-surface-elevated/80 px-2.5 py-2 shadow-2xs">
            <div className="mb-1.5 flex items-center justify-between gap-2 px-1 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                <ListOrdered className="size-3.5 text-accent" />
                待发送 · {currentQueuedMessages.length} 条
              </span>
              <span className="text-[10.5px] text-subtle">本轮结束后自动发送</span>
            </div>
            <div className="max-h-32 space-y-1.5 overflow-y-auto">
              {currentQueuedMessages.map((q) => (
                <div
                  key={q.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-surface px-2.5 py-1.5 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate text-foreground">
                    {q.text || `[图片 ×${q.imageCount || 1}]`}
                    {q.text && q.imageCount > 0 ? ` · [图×${q.imageCount}]` : ""}
                  </span>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => void handleSendQueuedNow(q)}
                      aria-label={isRunning ? "打断当前并立即发送" : "立即发送"}
                      title={isRunning ? "打断当前并立即发送" : "立即发送"}
                      className="rounded-lg p-1 text-accent active:bg-accent-subtle hover:bg-accent-subtle"
                    >
                      <Zap className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleEditQueued(q)}
                      aria-label="编辑排队消息"
                      title="放回输入框编辑"
                      className="rounded-lg p-1 text-muted active:bg-surface-hover hover:text-foreground"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRemoveQueued(q)}
                      aria-label="移除排队消息"
                      title="移除排队消息"
                      className="rounded-lg p-1 text-subtle active:bg-danger/10 active:text-danger hover:text-danger"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* `/` 斜杠命令与 `@` 文件引用快捷候选条 */}
        {slashCommands.length > 0 && (
          <div className="mx-auto mb-2 max-w-2xl rounded-2xl border border-border bg-surface p-1.5 shadow-lg">
            {slashCommands.map((item) => (
              <button
                key={item.cmd}
                type="button"
                onClick={() => {
                  setDraft("");
                  item.run();
                }}
                className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs active:bg-surface-hover hover:bg-surface-hover"
              >
                <span className="font-mono font-semibold text-foreground">{item.cmd}</span>
                <span className="truncate text-subtle">{item.desc}</span>
              </button>
            ))}
          </div>
        )}

        {atFiles.length > 0 && slashCommands.length === 0 && (
          <div className="mx-auto mb-2 max-w-2xl rounded-2xl border border-border bg-surface p-1.5 shadow-lg">
            <div className="px-2 py-1 text-[10.5px] font-medium text-subtle">引用工作区文件</div>
            {atFiles.map((f) => {
              const rel =
                projectPath && f.path.startsWith(`${projectPath.replace(/\/+$/, "")}/`)
                  ? f.path.slice(projectPath.replace(/\/+$/, "").length + 1)
                  : f.path;
              return (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => {
                    setDraft((prev) => prev.replace(/@[^\s@]{1,40}$/, `@${rel} `));
                    setAtFiles([]);
                    textareaRef.current?.focus();
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs active:bg-surface-hover hover:bg-surface-hover"
                >
                  <span className="truncate font-mono text-foreground">{rel}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="fc-composer-card mx-auto max-w-2xl rounded-[20px] border border-border-strong/75 bg-surface p-2">
          {/* 图片附件缩略图条 */}
          {pendingImages.length > 0 && (
            <div className="mb-1.5 flex flex-wrap gap-2 px-1 pt-0.5">
              {pendingImages.map((img) => (
                <div
                  key={img.id}
                  className="relative h-14 w-14 overflow-hidden rounded-xl border border-border bg-background"
                >
                  <img src={img.dataUrl} alt={img.name} className="h-full w-full object-cover" />
                  <button
                    type="button"
                    aria-label={`移除图片 ${img.name}`}
                    onClick={() =>
                      setPendingImages((prev) => prev.filter((item) => item.id !== img.id))
                    }
                    className="absolute top-0.5 right-0.5 grid size-5 place-items-center rounded-full bg-black/65 text-white"
                  >
                    <X className="size-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* 主输入框多条引用芯片 */}
          {mainQuotes.length > 0 && (
            <div className="mb-1.5 space-y-1.5 px-1 pt-0.5">
              {mainQuotes.length > 1 && (
                <div className="flex items-center justify-between text-[11px] text-subtle">
                  <span>已引用 {mainQuotes.length} 处片段（可继续划选添加）</span>
                  <button
                    type="button"
                    onClick={() => setMainQuotes([])}
                    className="font-medium text-muted active:text-danger"
                  >
                    清空全部
                  </button>
                </div>
              )}
              <div className="max-h-32 space-y-1.5 overflow-y-auto">
                {mainQuotes.map((q, idx) => (
                  <div
                    key={q.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-accent/25 bg-accent-subtle/50 px-2.5 py-1.5 text-[12px]"
                  >
                    <div className="min-w-0 flex-1 border-l-2 border-accent pl-2">
                      <div className="text-[10.5px] font-medium text-accent">
                        {mainQuotes.length > 1 ? `引用 ${idx + 1}` : "引用片段"}
                        {q.source ? ` · ${q.source}` : ""}
                      </div>
                      <div className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-foreground/85">
                        {q.text}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setMainQuotes((prev) => prev.filter((item) => item.id !== q.id))
                      }
                      className="shrink-0 rounded-md p-1 text-subtle active:bg-surface-hover active:text-foreground"
                      aria-label="移除该引用"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              handlePickImages(e.target.files);
              e.target.value = "";
            }}
          />

          <div className="relative">
            <textarea
              ref={textareaRef}
              rows={1}
              value={draft}
              disabled={!isConnected}
              onPaste={(e) => {
                const imgs = Array.from(e.clipboardData?.items ?? [])
                  .filter((it) => it.type.startsWith("image/"))
                  .map((it) => it.getAsFile())
                  .filter((f): f is File => f !== null);
                if (imgs.length > 0) {
                  e.preventDefault();
                  handlePickImages(imgs);
                }
              }}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
              }}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !isComposingRef.current && e.keyCode !== 229) {
                  // 桌面测试或外接键盘 Enter 发送；移动端虚拟键盘同样可用
                  e.preventDefault();
                  void handleSend(queueOnly ? "queue" : "auto");
                }
              }}
              placeholder={
                !isConnected
                  ? "当前环境未连接，点击左上角菜单连接…"
                  : mainQuotes.length > 0
                    ? "针对上述引用继续提问…"
                    : isRunning
                      ? queueOnly
                        ? "输入下一条消息，完成后自动发送"
                        : "追加指令，或排队等待本轮完成"
                      : isNewChat ? "有什么可以帮你？" : "给 Agent 下达任务，@ 引用文件…"
              }
              className={`w-full resize-none bg-transparent py-1 pr-8 pl-2 text-[16px] leading-relaxed text-foreground outline-none placeholder:text-subtle disabled:opacity-50 ${isNewChat ? "min-h-12" : ""}`}
            />
            {isConnected && (draft.length > 48 || draft.includes("\n")) && (
              <button
                type="button"
                onClick={() => setComposerExpanded(true)}
                aria-label="展开长文编辑"
                className="absolute top-1 right-1 rounded-lg p-1.5 text-subtle active:bg-surface-hover active:text-foreground"
              >
                <Maximize2 className="size-3.5" />
              </button>
            )}
          </div>

          <div className="mt-1.5 flex items-center justify-between gap-1.5 px-0.5">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {isConnected && (
                <button
                  type="button"
                  disabled={loadingThread || sending}
                  onClick={() => imageInputRef.current?.click()}
                  aria-label="添加图片附件"
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-border/75 bg-background/80 text-muted active:bg-surface-hover active:text-foreground disabled:opacity-45"
                >
                  <ImagePlus className="size-4" />
                </button>
              )}
              {isConnected && activeProfile?.agentKind !== "acp" && (
                <PermissionPicker
                  compact
                  agy={activeProfile?.agentKind === "agy"}
                  running={isRunning}
                  settings={
                    policies[draftKey] ?? { approvalPolicy: "default", sandboxMode: "default" }
                  }
                  config={
                    (activeSnap?.config?.config as Record<string, unknown> | undefined) ?? null
                  }
                  onChange={(policy) =>
                    setPolicies((prev) => ({ ...prev, [draftKey]: policy }))
                  }
                />
              )}
              {isConnected && (
                <MobileModelPicker
                  selection={selection}
                  disabled={loadingThread || sending || isRunning}
                  onChange={(choice) => setChoices((prev) => ({ ...prev, [draftKey]: choice }))}
                />
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {isRunning && !queueOnly && Boolean(draft.trim() || mainQuotes.length > 0 || pendingImages.length > 0) && (
                <button
                  type="button"
                  disabled={!isConnected || loadingThread || sending}
                  onClick={() => void handleSend("queue")}
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-border/80 bg-background/90 text-muted active:bg-surface-hover active:text-foreground disabled:opacity-40"
                  aria-label="排队等待本轮完成"
                  title="当前任务结束后自动发送"
                >
                  <ListPlus className="size-4" />
                </button>
              )}
              {isRunning && (
                <button
                  type="button"
                  onClick={() => void handleInterrupt()}
                  aria-label="停止当前任务"
                  className={`inline-flex h-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full bg-danger/12 text-xs font-semibold text-danger active:opacity-80 ${
                    draft.trim() || mainQuotes.length > 0 || pendingImages.length > 0
                      ? "w-8"
                      : "px-2.5"
                  }`}
                >
                  <Square className="h-3 w-3 fill-current" />
                  {!(draft.trim() || mainQuotes.length > 0 || pendingImages.length > 0) && (
                    <span>停止</span>
                  )}
                </button>
              )}
              {(!isRunning || Boolean(draft.trim() || mainQuotes.length > 0 || pendingImages.length > 0)) && (
                <button
                  type="button"
                  disabled={
                    !isConnected ||
                    loadingThread ||
                    sending ||
                    (!draft.trim() && mainQuotes.length === 0 && pendingImages.length === 0)
                  }
                  onClick={() => void handleSend(queueOnly ? "queue" : "auto")}
                  className={`fc-send inline-flex h-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full bg-accent text-xs font-semibold text-accent-fg transition-all active:scale-95 disabled:opacity-35 ${
                    isRunning ? "px-2.5" : "w-8"
                  }`}
                  aria-label={isRunning ? (queueOnly ? "排队" : "追加") : "发送"}
                >
                  {isRunning ? (
                    queueOnly ? (
                      <>
                        <ListPlus className="size-3.5" />
                        <span>排队</span>
                      </>
                    ) : (
                      <>
                        <CornerDownLeft className="size-3.5" />
                        <span>追加</span>
                      </>
                    )
                  ) : (
                    <ArrowUp className="h-4 w-4 stroke-[2.5]" />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 移动端长文展开编辑 Sheet */}
        {composerExpanded && (
          <div className="fixed inset-0 z-50 flex flex-col justify-end">
            <div
              className="fc-scrim-in fixed inset-0 bg-black/45 backdrop-blur-[2px]"
              onClick={() => setComposerExpanded(false)}
              aria-hidden="true"
            />
            <div
              className="fc-sheet-up relative z-10 flex h-[78dvh] flex-col rounded-t-3xl border-t border-border bg-background p-4 shadow-2xl"
              style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 14px)" }}
            >
              <div className="mx-auto mb-3 h-1 w-9 shrink-0 rounded-full bg-border-strong/80" />
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold text-foreground">长文编辑</span>
                <button
                  type="button"
                  onClick={() => setComposerExpanded(false)}
                  aria-label="收起长文编辑"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted active:bg-surface-hover"
                >
                  <Minimize2 className="size-3.5" />
                  收起
                </button>
              </div>
              <textarea
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    setComposerExpanded(false);
                  } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void handleSend(queueOnly ? "queue" : "auto");
                  }
                }}
                placeholder="输入详细任务说明…"
                className="min-h-0 flex-1 resize-none rounded-2xl border border-border bg-surface p-3 text-[15px] leading-relaxed text-foreground outline-none focus:border-accent"
              />
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="text-xs text-subtle">{draft.length} 字</span>
                <div className="flex items-center gap-2">
                  {isRunning && !queueOnly && (
                    <button
                      type="button"
                      disabled={
                        !isConnected ||
                        loadingThread ||
                        sending ||
                        (!draft.trim() && mainQuotes.length === 0 && pendingImages.length === 0)
                      }
                      onClick={() => void handleSend("queue")}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground disabled:opacity-40"
                    >
                      <ListPlus className="size-3.5" />
                      排队
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={
                      !isConnected ||
                      loadingThread ||
                      sending ||
                      (!draft.trim() && mainQuotes.length === 0 && pendingImages.length === 0)
                    }
                    onClick={() => void handleSend(queueOnly ? "queue" : "auto")}
                    className="inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-xs font-semibold text-accent-fg disabled:opacity-40"
                  >
                    {isRunning ? (
                      queueOnly ? (
                        <>
                          <ListPlus className="size-3.5" />
                          排队
                        </>
                      ) : (
                        <>
                          <CornerDownLeft className="size-3.5" />
                          追加
                        </>
                      )
                    ) : (
                      <>
                        <ArrowUp className="size-3.5" />
                        发送
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
        {isNewChat && (
          <div className="mx-auto mt-2 flex max-w-2xl items-center px-2 pb-8 text-[13px] text-muted">
            {!isConnected ? "从左上角菜单连接工作环境" : (
              <button
                type="button" aria-label="选择项目或目录" disabled={sending}
                className="inline-flex min-h-10 min-w-0 items-center gap-1 rounded-lg px-1.5 active:bg-surface-hover"
                onClick={() => setProjectPicker(true)}
              >
                {projectPath ? <ProjectLabel cwd={projectPath} showPath /> : <><FolderPlus className="size-4" />选择项目</>}
                <ChevronDown className="size-3.5 shrink-0" />
              </button>
            )}
          </div>
        )}
      </div>

      {projectPicker && activeEnvId && activeProfile && isConnected && (
        <MobileProjectPicker
          key={activeEnvId}
          envId={activeEnvId}
          envName={activeProfile.name}
          projects={projectsByEnv[activeEnvId] ?? []}
          recent={(threadsByEnv[activeEnvId] ?? []).map((t) => t.cwd)}
          cwd={projectPath}
          canSave={canSaveProjects}
          onClose={() => setProjectPicker(false)}
          onChoose={(path, project) => {
            if (activeEnvIdRef.current !== activeEnvId) return;
            if (project) setProjectsByEnv((prev) => ({
              ...prev,
              [activeEnvId]: [project, ...(prev[activeEnvId] ?? []).filter((p) => p.path !== path)],
            }));
            handleNewThread(path);
          }}
        />
      )}

      {/* 左侧滑出抽屉：项目与环境会话管理 */}
      <MobileDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        profiles={profiles}
        snapshots={snapshots}
        projectsByEnv={projectsByEnv}
        activeEnvId={activeEnvId}
        threads={
          activeEnvId
            ? (threadsByEnv[activeEnvId] ?? []).filter(
                (t) => !(sideThreadIdsByEnv[activeEnvId] ?? []).includes(t.id)
              )
            : []
        }
        activeThreadId={activeThreadId}
        loadingThreads={loadingThreads}
        isDark={isDark}
        wsConnected={wsConnected}
        onToggleTheme={() => setIsDark((v) => !v)}
        onSelectEnv={(envId) => {
          openThreadSeqRef.current++;
          setLoadingThread(false);
          setLoadingMoreTurns(false);
          setActiveEnvId(envId);
          setActiveThreadId(null);
          setActiveThread(null);
          setStreamingDelta("");
          setSideThread(null);
          setSideStreamingDelta("");
          clearNativeSelection();
          const nextSideId = sideThreadIdByEnv[envId] ?? null;
          if (snapshots[envId]?.state === "connected") {
            void loadThreads(envId);
            if (nextSideId) {
              void loadSideThread(envId, nextSideId);
            }
          }
        }}
        onConnectEnv={async (envId) => {
          try {
            const snap = await companionApi.connectEnv(envId);
            setSnapshots((prev) => ({ ...prev, [envId]: snap }));
            await loadThreads(envId);
          } catch (err) {
            showToast(err instanceof Error ? err.message : "连接环境失败");
          }
        }}
        onDisconnectEnv={(envId) => void handleDisconnectEnv(envId)}
        onMoveThread={canMoveThreads && activeEnvId && isConnected ? async (tid, path) => {
          await companionApi.moveThreadProject(activeEnvId, tid, path);
          projectChanged(activeEnvId, tid, path);
        } : undefined}
        onRenameThread={
          canControlThreads && activeEnvId && isConnected
            ? (t) =>
                setRenameTarget({
                  envId: activeEnvId,
                  threadId: t.id,
                  name: deriveThreadTitle(t.name, t.preview),
                })
            : undefined
        }
        onArchiveThread={
          canControlThreads && activeEnvId && isConnected
            ? (t) => void handleArchiveThread(activeEnvId, t)
            : undefined
        }
        onSelectThread={(tid) => {
          if (activeEnvId) void openThread(activeEnvId, tid);
        }}
        onNewThread={handleNewThread}
        onChooseProject={() => setProjectPicker(true)}
        onRefresh={() => {
          void loadBootstrap();
        }}
        onLogout={() => void handleLogout()}
      />

      {/* 底部 Diff 审查 Sheet */}
      <MobileDiffSheet
        open={diffSheetOpen}
        onClose={() => setDiffSheetOpen(false)}
        diffText={diffSheetRaw}
        gitSnapshot={gitSnapshot}
        loading={loadingGit}
        onRefresh={() => void handleOpenDiffSheet(diffSheetRaw)}
      />

      {/* 底部文件预览 Sheet（支持代码、Markdown、目录浏览、图片、PDF/Office 原生查看，E2EE 模式下本地解密） */}
      <MobileFilePreviewSheet
        open={fileSheetOpen}
        loading={fileSheetLoading}
        error={fileSheetError}
        file={fileSheetData}
        replyTurns={currentTurns}
        cwd={projectPath}
        rawUrl={fileSheetRawUrl}
        onDownloadRaw={async () => {
          if (!activeEnvId || !fileSheetData) return;
          const root = projectPath || "/";
          try {
            const blobUrl = await companionApi.resolveRawFileUrl(
              activeEnvId,
              root,
              fileSheetData.path
            );
            window.open(blobUrl, "_blank", "noopener,noreferrer");
          } catch (err) {
            showToast(err instanceof Error ? err.message : "拉取原始文件失败");
          }
        }}
        onClose={() => setFileSheetOpen(false)}
        onOpenPath={(p) => void handleOpenFile(p)}
      />

      {/* 底部额度与环境状态 Sheet */}
      <MobileStatusSheet
        open={statusSheetOpen}
        onClose={() => setStatusSheetOpen(false)}
        snapshot={activeSnap}
        envName={activeProfile?.name ?? "未选择"}
        onRefreshUsage={async () => {
          if (!activeEnvId) return;
          try {
            await companionApi.refreshRateLimits(activeEnvId);
            await loadBootstrap();
          } catch {
            // ignore
          }
        }}
      />

      {/* 移动端会话重命名弹窗 */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fc-scrim-in fixed inset-0 bg-black/45 backdrop-blur-[2px]"
            onClick={() => setRenameTarget(null)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-sm rounded-2xl border border-border bg-surface p-4 shadow-2xl">
            <h3 className="text-sm font-semibold text-foreground">重命名会话</h3>
            <input
              autoFocus
              type="text"
              maxLength={120}
              value={renameTarget.name}
              onChange={(e) =>
                setRenameTarget((prev) => (prev ? { ...prev, name: e.target.value } : null))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  void handleConfirmRename();
                } else if (e.key === "Escape") {
                  setRenameTarget(null);
                }
              }}
              placeholder="输入新的会话标题…"
              className="mt-3 h-10 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-accent"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="rounded-xl px-3.5 py-1.5 text-xs font-medium text-muted active:bg-surface-hover"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!renameTarget.name.trim()}
                onClick={() => void handleConfirmRename()}
                className="rounded-xl bg-accent px-4 py-1.5 text-xs font-semibold text-accent-fg disabled:opacity-40"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 移动端底部「侧边追问」抽屉（支持 Codex fork 继承主上下文 / AGY 附带所在轮次上下文 / 多条引用） */}
      <MobileSideChatSheet
        open={sideSheetOpen}
        onClose={() => setSideSheetOpen(false)}
        agentKind={activeProfile?.agentKind ?? "codex"}
        connected={isConnected}
        mainThreadId={activeThreadId}
        sideThreadId={activeSideThreadId}
        turns={sideThread?.turns ?? []}
        streamingDelta={sideStreamingDelta}
        quotes={sideQuotes}
        inheritContext={sideInheritContext}
        sending={sideSending}
        queuedCount={sideQueuedCount}
        onInheritContextChange={handleSetSideInheritContext}
        onRemoveQuote={(id) => setSideQuotes((prev) => prev.filter((item) => item.id !== id))}
        onClearAllQuotes={() => setSideQuotes([])}
        onSend={handleSendSideMessage}
        onInterrupt={handleInterruptSideChat}
        onNewSideChat={handleNewSideChat}
        onPromoteToMain={() => void handlePromoteSideChatToMain()}
        onOpenFile={(p) => {
          setSideSheetOpen(false);
          void handleOpenFile(p);
        }}
      />
    </div>
    </TaskLogTailProvider>
    </MarkdownMediaProvider>
  );
};
