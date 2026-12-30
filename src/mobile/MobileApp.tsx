import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  FileDiff,
  Gauge,
  Menu,
  Square,
  SquarePen,
} from "lucide-react";
import { deriveThreadTitle } from "@/i18n/zhCN";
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
  type MobileThreadPagination,
  type SavedGateway,
} from "./api";
import { MobileApprovalBanner } from "./MobileApprovalBanner";
import { MobileChatStream } from "./MobileChatStream";
import { MobileDrawer } from "./MobileDrawer";
import { MobileLogin } from "./MobileLogin";
import { MobileDiffSheet, MobileFilePreviewSheet, MobileStatusSheet } from "./MobileSheets";

export const MobileApp: React.FC = () => {
  const [authed, setAuthed] = useState(false);
  const [booting, setBooting] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [savedGateways, setSavedGateways] = useState<SavedGateway[]>(() => loadSavedGateways());
  const [initialPairToken, setInitialPairToken] = useState("");

  // 主题状态
  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem("fc_mobile_theme");
    if (saved === "dark") return true;
    if (saved === "light") return false;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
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
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const isComposingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const activeEnvIdRef = useRef<string | null>(null);
  const activeThreadIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeEnvIdRef.current = activeEnvId;
  }, [activeEnvId]);

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  useEffect(() => {
    threadsByEnvRef.current = threadsByEnv;
  }, [threadsByEnv]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const loadThreads = useCallback(async (envId: string) => {
    setLoadingThreads(true);
    try {
      const list = await companionApi.listThreads(envId);
      setThreadsByEnv((prev) => ({ ...prev, [envId]: list }));
    } catch {
      // ignore if disconnected
    } finally {
      setLoadingThreads(false);
    }
  }, []);

  const openThread = useCallback(
    async (
      envId: string,
      threadId: string,
      opts?: { tail?: number; silent?: boolean; forceRefresh?: boolean }
    ) => {
      const seq = ++openThreadSeqRef.current;
      const cacheKey = `${envId}:${threadId}`;
      const cached = threadCacheRef.current.get(cacheKey);
      const isSwitching = activeThreadIdRef.current !== threadId;
      const targetTail = opts?.tail ?? (cached ? cached.tailLimit : isSwitching ? 12 : threadTailLimit);

      const summary = (threadsByEnvRef.current[envId] ?? []).find((t) => t.id === threadId);
      const summaryUpdatedAt = summary?.updatedAt ?? null;
      const summaryStatus =
        typeof summary?.status === "string" ? summary.status : summary?.status?.type;
      const isSummaryActive = summaryStatus === "active";

      setActiveThreadId(threadId);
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
        const { thread, pagination } = await companionApi.readThread(envId, threadId, {
          tail: targetTail,
          compact: true,
        });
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
              cwd: thread.cwd || summary?.cwd || "",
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
        if (openThreadSeqRef.current !== seq) return;
        setActiveThread(mergedThread);
        setThreadPagination(pagination);
        setThreadTailLimit(targetTail);
      } catch (err) {
        if (openThreadSeqRef.current !== seq) return;
        if (!cached) {
          setToast(err instanceof Error ? err.message : "读取会话失败");
        }
      } finally {
        if (openThreadSeqRef.current === seq) {
          setLoadingThread(false);
          setLoadingMoreTurns(false);
        }
      }
    },
    [threadTailLimit]
  );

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
      if (ev.kind === "serverRequest") {
        const idStr = JSON.stringify(ev.requestId);
        setPendingApprovals((prev) => [
          ...prev.filter((x) => x.id !== idStr),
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
          setPendingApprovals((prev) => prev.filter((x) => x.id !== idStr));
          return;
        }

        const tid = typeof ev.params?.threadId === "string" ? ev.params.threadId : null;
        if (tid && (ev.method === "turn/started" || ev.method === "turn/completed")) {
          const nowSec = Math.floor(Date.now() / 1000);
          setThreadsByEnv((prev) => {
            const list = prev[ev.envId];
            if (!list) return prev;
            return {
              ...prev,
              [ev.envId]: list.map((t) =>
                t.id === tid
                  ? {
                      ...t,
                      updatedAt: nowSec,
                      status: ev.method === "turn/started" ? { type: "active" } : { type: "idle" },
                    }
                  : t
              ),
            };
          });
        }
        if (tid && (ev.envId !== activeEnvIdRef.current || tid !== activeThreadIdRef.current)) {
          if (ev.method === "turn/completed" || ev.method === "turn/started") {
            threadCacheRef.current.delete(`${ev.envId}:${tid}`);
          }
        }
        if (ev.envId === activeEnvIdRef.current && tid && tid === activeThreadIdRef.current) {
          if (ev.method === "item/agentMessage/delta" && typeof ev.params?.delta === "string") {
            setStreamingDelta((prev) => prev + String(ev.params.delta));
          } else if (
            ev.method === "turn/completed" ||
            ev.method === "turn/started" ||
            ev.method === "item/completed" ||
            ev.method === "turn/plan/updated"
          ) {
            if (ev.method === "turn/completed") {
              setStreamingDelta("");
            }
            // 防抖 650ms 合并高频工具完成事件，避免长会话被重复全量拉取
            if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current);
            const delay = ev.method === "turn/completed" ? 120 : 650;
            refreshTimerRef.current = window.setTimeout(() => {
              refreshTimerRef.current = null;
              if (activeEnvIdRef.current === ev.envId && activeThreadIdRef.current === tid) {
                void openThread(ev.envId, tid, { silent: true, forceRefresh: true });
              }
            }, delay);
          }
        }
      }
    },
    [loadBootstrap, openThread]
  );

  const connectWs = useCallback(() => {
    if (companionApi.isRelayMode()) {
      companionApi.setListeners(handleWsEvent, (online, hostOnline) => {
        setWsConnected(online && hostOnline !== false);
        if (online && hostOnline === false) {
          setToast("中继已连上，但你的 Mac 端暂未在线（请确认 Mac 已开启 FeatherCode 扫码远控）");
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
  }, [handleWsEvent]);

  const disconnectWs = useCallback(() => {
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
  const currentTurns = useMemo(() => activeThread?.turns ?? [], [activeThread?.turns]);
  const activeTurnId = useMemo(
    () => currentTurns.find((t) => t.status === "inProgress")?.id ?? null,
    [currentTurns]
  );

  const handleOpenFile = useCallback(
    async (targetPath: string) => {
      if (!activeEnvId || !targetPath.trim()) return;
      const root =
        activeThread?.cwd ??
        projectsByEnv[activeEnvId]?.[0]?.path ??
        activeProfile?.defaultCwd ??
        "/";
      setFileSheetOpen(true);
      setFileSheetLoading(true);
      setFileSheetError(null);
      setFileSheetData(null);
      setFileSheetRawUrl(null);
      try {
        const data = await companionApi.readFile(activeEnvId, root, targetPath);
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
    [activeEnvId, activeProfile?.defaultCwd, activeThread?.cwd, projectsByEnv]
  );

  const handleOpenDiffSheet = async (turnDiff?: string) => {
    setDiffSheetRaw(turnDiff ?? "");
    setDiffSheetOpen(true);
    const cwd = activeThread?.cwd ?? activeProfile?.defaultCwd;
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

  const handleNewThread = async (cwd?: string | null) => {
    if (!activeEnvId) return;
    const effectiveCwd =
      cwd ?? projectsByEnv[activeEnvId]?.[0]?.path ?? activeProfile?.defaultCwd ?? null;
    try {
      const created = await companionApi.startThread(activeEnvId, effectiveCwd);
      await loadThreads(activeEnvId);
      if (created?.id) {
        setActiveThreadId(created.id);
        setActiveThread(created);
        setStreamingDelta("");
      }
    } catch (err) {
      setToast(err instanceof Error ? err.message : "新建会话失败");
    }
  };

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || !activeEnvId || sending) return;
    let targetThreadId = activeThreadId;
    if (!targetThreadId) {
      // 若尚未选会话，自动创建新会话直接发
      try {
        const created = await companionApi.startThread(
          activeEnvId,
          projectsByEnv[activeEnvId]?.[0]?.path ?? activeProfile?.defaultCwd ?? null
        );
        if (!created?.id) return;
        targetThreadId = created.id;
        setActiveThreadId(created.id);
        setActiveThread(created);
        void loadThreads(activeEnvId);
      } catch (err) {
        setToast(err instanceof Error ? err.message : "创建会话失败");
        return;
      }
    }

    setSending(true);
    setDraft("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    try {
      // 发起提问立即刷新该会话的 updatedAt，使抽屉中该会话与项目立刻置顶
      const nowSec = Math.floor(Date.now() / 1000);
      const previewSnippet = text.replace(/\s+/g, " ").slice(0, 120);
      setThreadsByEnv((prev) => {
        const list = prev[activeEnvId] ?? [];
        return {
          ...prev,
          [activeEnvId]: list.map((t) =>
            t.id === targetThreadId
              ? {
                  ...t,
                  updatedAt: nowSec,
                  preview: t.preview?.trim() ? t.preview : previewSnippet,
                }
              : t
          ),
        };
      });
      await companionApi.sendTurn(activeEnvId, targetThreadId, {
        text,
        cwd: activeThread?.cwd ?? activeProfile?.defaultCwd ?? null,
        activeTurnId,
      });
      await openThread(activeEnvId, targetThreadId, { silent: true, forceRefresh: true });
    } catch (err) {
      setDraft(text);
      setToast(err instanceof Error ? err.message : "发送失败");
    } finally {
      setSending(false);
    }
  };

  const handleInterrupt = async () => {
    if (!activeEnvId || !activeThreadId || !activeTurnId) return;
    try {
      await companionApi.interruptTurn(activeEnvId, activeThreadId, activeTurnId);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "中断失败");
    }
  };

  const handleLogout = async () => {
    disconnectWs();
    await companionApi.logout();
    saveActiveGatewayId(null);
    setAuthed(false);
    setDrawerOpen(false);
    setActiveThread(null);
    setActiveThreadId(null);
    threadCacheRef.current.clear();
  };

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
  const activeThreadSummary = activeThreadId && activeEnvId
    ? (threadsByEnv[activeEnvId] ?? []).find((t) => t.id === activeThreadId) ?? null
    : null;
  const headerThreadTitle = (() => {
    if (!activeThreadId) return "FeatherCode";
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
    <div className="flex h-[100dvh] w-full max-w-[100vw] flex-col overflow-hidden bg-background text-foreground">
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

        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex min-w-0 flex-1 flex-col items-center text-center"
        >
          <span className="max-w-full truncate text-[13.5px] font-semibold text-foreground">
            {headerThreadTitle}
          </span>
          <span className="flex items-center gap-1.5 text-[11px] text-subtle">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                activeProfile?.agentKind === "agy" ? "bg-accent" : "bg-codex"
              }`}
            />
            <span className="truncate">
              {activeProfile
                ? `${activeProfile.agentKind === "agy" ? "AGY" : "Codex"} · ${activeProfile.name}`
                : "选择环境"}
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void handleOpenDiffSheet()}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-muted active:bg-surface-hover"
            aria-label="代码变更 Diff"
          >
            <FileDiff className="h-4.5 w-4.5" />
          </button>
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
          request={pendingApprovals[0]}
          profiles={profiles}
          onRespond={async (req, result) => {
            await companionApi.respondApproval(req.envId, req.rawId, result);
            setPendingApprovals((prev) => prev.filter((x) => x.id !== req.id));
          }}
        />
      )}

      {/* Toast 提示 */}
      {toast && (
        <div className="mx-4 mt-2 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
          {toast}
        </div>
      )}

      {/* 核心富排版对话阅读流 */}
      <MobileChatStream
        turns={currentTurns}
        streamingDelta={streamingDelta}
        agentKind={activeProfile?.agentKind ?? "codex"}
        threadId={activeThreadId}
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
        onOpenDrawer={() => setDrawerOpen(true)}
        onNewThread={() => void handleNewThread(null)}
        isConnected={isConnected}
      />

      {/* 底部悬浮胶囊输入框（严格适配 iOS Safe Area + IME 防误发） */}
      <div
        className="shrink-0 bg-background px-3 pt-1.5"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 10px)" }}
      >
        <div className="mx-auto max-w-2xl rounded-2xl border border-border-strong bg-surface p-2 shadow-sm">
          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            disabled={!isConnected}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={() => {
              isComposingRef.current = false;
            }}
            onChange={(e) => {
              setDraft(e.target.value);
              const el = e.target;
              el.style.height = "auto";
              el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !isComposingRef.current && e.keyCode !== 229) {
                // 桌面测试或外接键盘 Enter 发送；移动端虚拟键盘同样可用
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              !isConnected
                ? "当前环境未连接，点击左上角菜单连接…"
                : activeTurnId
                  ? "任务执行中，输入内容可直接追加指令…"
                  : "给 Agent 下达任务…"
            }
            className="w-full resize-none bg-transparent px-2 py-1 text-[15px] leading-relaxed text-foreground outline-none placeholder:text-subtle disabled:opacity-50"
          />

          <div className="mt-1 flex items-center justify-between px-1">
            <button
              type="button"
              onClick={() => setStatusSheetOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-surface-elevated/80 px-2.5 py-1 text-[11px] font-medium text-muted active:bg-surface-hover"
            >
              <Gauge className="h-3 w-3 text-accent" />
              <span>{activeProfile?.agentKind === "agy" ? "AGY" : "Codex"}</span>
              {remainingPct !== null && (
                <span className="font-mono text-foreground">5h 剩 {remainingPct}%</span>
              )}
            </button>

            <div className="flex items-center gap-1.5">
              {activeTurnId && (
                <button
                  type="button"
                  onClick={() => void handleInterrupt()}
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-danger/12 px-3 text-xs font-semibold text-danger active:opacity-80"
                >
                  <Square className="h-3 w-3 fill-current" />
                  停止
                </button>
              )}
              <button
                type="button"
                disabled={!isConnected || sending || !draft.trim()}
                onClick={() => void handleSend()}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-accent text-accent-fg transition-opacity active:opacity-85 disabled:opacity-35"
                aria-label="发送"
              >
                <ArrowUp className="h-4 w-4 stroke-[2.5]" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 左侧滑出抽屉：项目与环境会话管理 */}
      <MobileDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        profiles={profiles}
        snapshots={snapshots}
        projectsByEnv={projectsByEnv}
        activeEnvId={activeEnvId}
        threads={activeEnvId ? threadsByEnv[activeEnvId] ?? [] : []}
        activeThreadId={activeThreadId}
        loadingThreads={loadingThreads}
        isDark={isDark}
        wsConnected={wsConnected}
        onToggleTheme={() => setIsDark((v) => !v)}
        onSelectEnv={(envId) => {
          setActiveEnvId(envId);
          setActiveThreadId(null);
          setActiveThread(null);
          setStreamingDelta("");
          if (snapshots[envId]?.state === "connected") {
            void loadThreads(envId);
          }
        }}
        onConnectEnv={async (envId) => {
          try {
            const snap = await companionApi.connectEnv(envId);
            setSnapshots((prev) => ({ ...prev, [envId]: snap }));
            await loadThreads(envId);
          } catch (err) {
            setToast(err instanceof Error ? err.message : "连接环境失败");
          }
        }}
        onSelectThread={(tid) => {
          if (activeEnvId) void openThread(activeEnvId, tid);
        }}
        onNewThread={(cwd) => void handleNewThread(cwd)}
        onRefresh={() => {
          void loadBootstrap();
          if (activeEnvId) void loadThreads(activeEnvId);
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
        rawUrl={fileSheetRawUrl}
        onDownloadRaw={async () => {
          if (!activeEnvId || !fileSheetData) return;
          const root =
            activeThread?.cwd ??
            projectsByEnv[activeEnvId]?.[0]?.path ??
            activeProfile?.defaultCwd ??
            "/";
          try {
            const blobUrl = await companionApi.resolveRawFileUrl(
              activeEnvId,
              root,
              fileSheetData.path
            );
            window.open(blobUrl, "_blank", "noopener,noreferrer");
          } catch (err) {
            setToast(err instanceof Error ? err.message : "拉取原始文件失败");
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
    </div>
  );
};
