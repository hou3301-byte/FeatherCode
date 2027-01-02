import { InstantHints } from "./InstantHints";
import { SlidingPanel } from "./SlidingPanel";
import { useThreadDraft } from "@/hooks/useThreadDraft";
import { AgentIcon } from "@/components/AgentIcon";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AlertCircle,
  ChevronRight,
  Download,
  Eye,
  FileDiff,
  GitBranch,
  Maximize2,
  Minimize2,
  PanelLeft,
  PanelRight,
  RefreshCw,
  X,
} from "lucide-react";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { useAppStore } from "@/stores/useAppStore";
import { deriveThreadTitle } from "@/i18n/zhCN";
import { codexService, isTauriRuntime } from "@/services/codexService";
import { summarizeTurnFileChanges, summarizeTurnsFileChanges } from "@/features/diff/fileChangesSummary";
import { AgentRail } from "@/features/sessions/AgentRail";
import { LeftSidebar } from "@/features/sessions/LeftSidebar";
import { MessageList } from "@/features/chat/MessageList";
import { ChatComposer } from "@/features/chat/ChatComposer";
import { ApprovalBanner } from "@/features/approvals/ApprovalBanner";
import { UsagePopover } from "@/features/usage/UsagePopover";
import { InspectorShortcuts, RightInspector } from "@/features/diff/RightInspector";
import { SettingsModal } from "@/features/settings/SettingsModal";
import { CommandPalette } from "@/app/CommandPalette";
import { SelectionActionPopover, type SelectionQuotePayload } from "@/components/SelectionActionPopover";
import {
  MarkdownMediaProvider,
  type MarkdownMediaContextValue,
} from "@/components/MarkdownRenderer";
import { TaskLogTailProvider } from "@/features/tools/ToolActivityBlock";
import type { ContentWidthMode, TurnRecord } from "@/types/codex";

function buildThreadMarkdownExport(title: string, cwd: string, turns: TurnRecord[]): string {
  const lines: string[] = [
    `# ${title}`,
    "",
    `- 工作目录：\`${cwd}\``,
    `- 导出时间：${new Date().toLocaleString("zh-CN")}`,
    "",
    "---",
    "",
  ];
  for (const turn of turns) {
    for (const item of turn.items ?? []) {
      if (item.type === "userMessage") {
        const text = (item.content ?? [])
          .filter((c) => c.type === "text" && c.text)
          .map((c) => c.text)
          .join("\n");
        lines.push("## 用户", "", text, "");
      } else if (item.type === "agentMessage" && item.text) {
        lines.push("## Codex", "", item.text, "");
      } else if (item.type === "commandExecution" && item.command) {
        lines.push(`> 执行命令：\`${item.command}\``, "");
      } else if (item.type === "fileChange" && item.changes?.length) {
        lines.push(
          `> 修改文件：${item.changes.map((c) => `\`${c.path}\``).join("、")}`,
          ""
        );
      }
    }
  }
  return lines.join("\n");
}

export const App: React.FC = () => {
  const store = useAppStore();
  const {
    preferences,
    sshHosts,
    envProfiles,
    activeEnvId,
    envStates,
    projectsByEnv,
    selectedProjectPathByEnv,
    threadMetaByEnv,
    queuedMessagesByThread,
    rightPanelTab,
    gitSnapshotByKey,
    mcpServersByEnv,
    skillsByEnv,
    previewFile,
    settingsOpen,
    commandPaletteOpen,
    searchQuery,
    showArchived,
    diagnostics,
    toastMessage,
    writerLockConflict,
  } = store;

  // 初始化应用
  useEffect(() => {
    void store.bootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 主题与字号同步到根节点
  useEffect(() => {
    const root = document.documentElement;
    const applyTheme = () => {
      const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      const isDark =
        preferences.theme === "dark" || (preferences.theme === "system" && prefersDark);
      root.classList.toggle("dark", isDark);
    };
    applyTheme();
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", applyTheme);
    root.style.setProperty("--fc-font-size", `${preferences.fontSize}px`);
    root.style.setProperty("--fc-font-mono", preferences.codeFontFamily);
    return () => mq.removeEventListener("change", applyTheme);
  }, [preferences.theme, preferences.fontSize, preferences.codeFontFamily]);

  // Toast 自动消失
  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => store.clearToast(), 4000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toastMessage]);

  const activeProfile = envProfiles.find((p) => p.id === activeEnvId) ?? null;
  const runtime = activeEnvId ? envStates[activeEnvId] : null;
  const labels = activeEnvId ? threadMetaByEnv[activeEnvId] : null;
  const activeEnvState = useMemo(() => {
    if (!runtime || !labels) return runtime;
    const threads = runtime.threads.map(t => {
      const name = labels[t.id]?.customLabel;
      return name ? {...t, name} : t;
    });
    return {...runtime, threads};
  }, [runtime, labels]);
  const activeThreadId = activeEnvState?.activeThreadId ?? null;
  const activeThreadSummary =
    activeEnvState?.threads.find((t) => t.id === activeThreadId) ?? null;
  const activeTurns = useMemo(
    () => (activeThreadId ? (activeEnvState?.turnsByThread[activeThreadId] ?? []) : []),
    [activeEnvState?.turnsByThread, activeThreadId]
  );

  const isNewChat = activeEnvState?.connectionState === "connected" && activeTurns.length === 0;
  const effectiveCwd =
    activeThreadSummary?.cwd ??
    (activeEnvId ? selectedProjectPathByEnv[activeEnvId] : null) ??
    activeProfile?.defaultCwd ??
    null;

  const gitSnapshot =
    activeEnvId && effectiveCwd
      ? (gitSnapshotByKey[`${activeEnvId}:${effectiveCwd}`] ?? null)
      : null;

  const [reviewDiffOverride, setReviewDiffOverride] = useState<{
    diffText: string;
    label: string | null;
  } | null>(null);
  const [preferredDiffFilePath, setPreferredDiffFilePath] = useState<string | null>(null);
  const [sessionFilesDockOpen, setSessionFilesDockOpen] = useState(false);
  const imageCacheRef = useRef<Map<string, string>>(new Map());
  const draftKey = JSON.stringify([activeEnvId, activeThreadId]);
  const [mainQuotedSnippets, setMainQuotedSnippets] = useThreadDraft<
    Array<{ id: number; text: string; source?: string; turnId?: string }>
  >(draftKey, []);
  const contentWidth: ContentWidthMode = preferences.contentWidth ?? "comfortable";

  useEffect(() => {
    setReviewDiffOverride(null);
    setPreferredDiffFilePath(null);
    setSessionFilesDockOpen(false);
  }, [activeEnvId, activeThreadId]);

  const cycleContentWidth = () => {
    const order: ContentWidthMode[] = ["comfortable", "wide", "full"];
    const next = order[(order.indexOf(contentWidth) + 1) % order.length];
    void store.updatePreferences({ contentWidth: next });
  };

  const contentWidthLabel =
    contentWidth === "full" ? "全宽" : contentWidth === "wide" ? "宽屏" : "舒适";

  const isRunning = activeTurns.some((t) => t.status === "inProgress");

  // 额度自动刷新：窗口重新聚焦、或重置时间（resetsAt）到达时自动拉取最新额度，避免过了重置窗口仍显示旧缓存
  const lastAutoRateRefreshRef = useRef<Record<string, number>>({});
  const rateLimitsPayload = activeEnvState?.rateLimits ?? null;
  const supportsActiveRateLimits =
    activeEnvState?.connectionState === "connected" &&
    (activeEnvState?.capabilities?.supportsRateLimits ?? true);
  useEffect(() => {
    if (!activeEnvId || !supportsActiveRateLimits) return;
    const primaryReset = rateLimitsPayload?.rateLimits?.primary?.resetsAt ?? null;
    const secondaryReset = rateLimitsPayload?.rateLimits?.secondary?.resetsAt ?? null;
    const resetCandidates = [primaryReset, secondaryReset].filter(
      (ts): ts is number => typeof ts === "number" && Number.isFinite(ts) && ts > 0
    );

    const hasOverdueReset = () => {
      const nowSec = Math.floor(Date.now() / 1000);
      return resetCandidates.some((ts) => nowSec >= ts);
    };

    const maybeAutoRefresh = (minIntervalMs: number) => {
      const now = Date.now();
      const prev = lastAutoRateRefreshRef.current[activeEnvId] ?? 0;
      if (now - prev < minIntervalMs) return;
      lastAutoRateRefreshRef.current[activeEnvId] = now;
      void store.refreshRateLimits(activeEnvId);
    };

    // 若当前无快照或任一窗口已过重置时间，立即尝试刷新一次
    if (!rateLimitsPayload?.rateLimits || hasOverdueReset()) {
      maybeAutoRefresh(60_000);
    }

    // 针对最近的未来重置时间设置一次性定时器（到点后 +3s 自动拉取）
    const nowSec = Math.floor(Date.now() / 1000);
    const futureResets = resetCandidates.filter((ts) => ts > nowSec);
    let resetTimer: number | null = null;
    if (futureResets.length > 0) {
      const earliest = Math.min(...futureResets);
      const delayMs = Math.min(Math.max(1_000, (earliest - nowSec + 3) * 1000), 2_147_000_000);
      resetTimer = window.setTimeout(() => {
        maybeAutoRefresh(10_000);
      }, delayMs);
    } else if (hasOverdueReset()) {
      // 已过重置时间但服务端暂未更新数值时，60s 后再重试一次
      resetTimer = window.setTimeout(() => {
        maybeAutoRefresh(60_000);
      }, 60_000);
    }

    const onWindowActive = () => {
      if (document.visibilityState === "hidden") return;
      if (!rateLimitsPayload?.rateLimits || hasOverdueReset()) {
        maybeAutoRefresh(10_000);
      } else {
        maybeAutoRefresh(5 * 60_000);
      }
    };
    window.addEventListener("focus", onWindowActive);
    document.addEventListener("visibilitychange", onWindowActive);
    return () => {
      if (resetTimer !== null) window.clearTimeout(resetTimer);
      window.removeEventListener("focus", onWindowActive);
      document.removeEventListener("visibilitychange", onWindowActive);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeEnvId,
    supportsActiveRateLimits,
    rateLimitsPayload?.rateLimits?.primary?.resetsAt,
    rateLimitsPayload?.rateLimits?.secondary?.resetsAt,
    rateLimitsPayload?.rateLimits?.primary?.usedPercent,
    rateLimitsPayload?.rateLimits?.secondary?.usedPercent,
  ]);

  // 严格区分「真正最后一轮（本轮修改）」与「本会话全部轮次汇总」，彻底避免把早期轮次误标为“Agent 本轮修改”
  const latestTurnSummary = useMemo(() => {
    const last = activeTurns[activeTurns.length - 1];
    if (!last) return null;
    return summarizeTurnFileChanges(last, effectiveCwd, activeThreadId);
  }, [activeTurns, effectiveCwd, activeThreadId]);

  const sessionFileSummary = useMemo(
    () => summarizeTurnsFileChanges(activeTurns, effectiveCwd, activeThreadId),
    [activeTurns, effectiveCwd, activeThreadId]
  );

  const latestTurnDiff = latestTurnSummary?.diffText ?? "";
  const sessionTurnDiff = sessionFileSummary?.diffText ?? "";

  const composerWidthClass =
    contentWidth === "full"
      ? "max-w-none"
      : contentWidth === "wide"
        ? "max-w-5xl"
        : "max-w-3xl";

  const openReplyFile = useCallback((target: string) => {
    if (!activeEnvId) return;
    const isAbsOrHome = target.startsWith("/") || target.startsWith("~/");
    if (!isAbsOrHome && !effectiveCwd) return;
    const full = isAbsOrHome ? target : `${effectiveCwd!.replace(/\/$/, "")}/${target}`;
    void useAppStore.getState().openFilePreview(activeEnvId, effectiveCwd ?? "", full);
  }, [activeEnvId, effectiveCwd]);

  const markdownMediaValue = useMemo<MarkdownMediaContextValue>(
    () => ({
      allowExternalImages: true,
      openExternalUrl: (url: string) => {
        const trimmed = url.trim();
        if (!trimmed) return;
        if (isTauriRuntime()) {
          void openUrl(trimmed).catch(() => {
            window.open(trimmed, "_blank", "noopener,noreferrer");
          });
        } else {
          window.open(trimmed, "_blank", "noopener,noreferrer");
        }
      },
      resolveLocalImage:
        activeEnvId && isTauriRuntime()
          ? async (target: string) => {
              const isAbsOrHome = target.startsWith("/") || target.startsWith("~/");
              if (!isAbsOrHome && !effectiveCwd) return null;
              const full = isAbsOrHome
                ? target
                : `${effectiveCwd!.replace(/\/$/, "")}/${target}`;
              const cacheKey = `${activeEnvId}:${full}`;
              const cached = imageCacheRef.current.get(cacheKey);
              if (cached) return cached;
              try {
                const res = await codexService.workspaceReadFile(activeEnvId, effectiveCwd ?? "", full);
                if (res.fileKind === "image" && res.dataBase64) {
                  const dataUrl = `data:${res.mimeType || "image/png"};base64,${res.dataBase64}`;
                  imageCacheRef.current.set(cacheKey, dataUrl);
                  if (imageCacheRef.current.size > 60) {
                    const oldest = imageCacheRef.current.keys().next().value;
                    if (oldest) imageCacheRef.current.delete(oldest);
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
    [activeEnvId, effectiveCwd]
  );

  const activePendingRequests = useMemo(() => {
    const all = activeEnvState?.pendingRequests ?? [];
    if (!activeThreadId) return all;
    return all.filter((r) => !r.threadId || r.threadId === activeThreadId);
  }, [activeEnvState?.pendingRequests, activeThreadId]);

  const threadSettings = activeEnvId
    ? store.getThreadSettings(activeEnvId, activeThreadId)
    : {
        model: null,
        effort: null,
        serviceTier: null,
        approvalPolicy: "default" as const,
        sandboxMode: "default" as const,
      };

  const handleExportThread = useCallback(async () => {
    if (!activeThreadSummary || activeTurns.length === 0) {
      store.showToast("info", "当前会话暂无可导出的对话内容");
      return;
    }
    const title = deriveThreadTitle(activeThreadSummary.name, activeThreadSummary.preview);
    const md = buildThreadMarkdownExport(title, activeThreadSummary.cwd, activeTurns);
    if (!isTauriRuntime()) return;
    const target = await saveDialog({
      defaultPath: `${title.replace(/[/\\:*?"<>|]/g, "_")}.md`,
      filters: [{ name: "Markdown", extensions: ["md"] }],
    });
    if (typeof target === "string" && target) {
      await codexService.exportMarkdownFile(target, md);
      store.showToast("success", "会话已导出为 Markdown 文件");
    }
  }, [activeThreadSummary, activeTurns, store]);

  const handleOpenNewWindow = useCallback(() => {
    if (!isTauriRuntime()) return;
    const label = `window-${Date.now()}`;
    new WebviewWindow(label, {
      url: "index.html",
      title: "FeatherCode",
      width: 1280,
      height: 820,
      titleBarStyle: "overlay",
      hiddenTitle: true,
    });
  }, []);

  const [fillWindow, setFillWindow] = useState(false);
  const filled = preferences.rightSidebarOpen && fillWindow;
  useEffect(() => {
    if (!preferences.rightSidebarOpen) setFillWindow(false);
  }, [preferences.rightSidebarOpen]);

  // 全局快捷键：⌘1~⌘9 切换 Agent 环境、⌘K 命令面板、⌘N 新会话、⌘, 设置、⌘B 左侧栏、⇧⌘D Diff 面板、⇧⌘N 新窗口
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.isComposing || e.keyCode === 229 || e.defaultPrevented || document.querySelector("[data-lightbox]")) return;
      if (filled && e.key === "Escape" && !document.querySelector('[role="dialog"], [role="menu"]') &&
        !(e.target instanceof Element && e.target.closest('textarea, input, [contenteditable]'))) {
        e.preventDefault();
        setFillWindow(false);
        return;
      }
      if (!mod) return;
      if (document.querySelector(".studio") && !(e.key === "," && settingsOpen)) return;
      if (!e.shiftKey && !e.altKey && e.key >= "1" && e.key <= "9") {
        const idx = Number(e.key) - 1;
        const target = envProfiles[idx];
        if (target) {
          e.preventDefault();
          void store.switchEnv(target.id);
        }
        return;
      }
      if (e.altKey && e.code === "KeyF" && !e.shiftKey) {
        e.preventDefault();
        if (!preferences.rightSidebarOpen) void store.updatePreferences({ rightSidebarOpen: true });
        setFillWindow(!filled);
        return;
      }
      const k = e.key.toLowerCase();
      if (k === "k") {
        e.preventDefault();
        store.setCommandPaletteOpen(!store.commandPaletteOpen);
      } else if (k === ",") {
        e.preventDefault();
        store.setSettingsOpen(!store.settingsOpen);
      } else if (k === "b") {
        e.preventDefault();
        void store.updatePreferences({ leftSidebarOpen: !store.preferences.leftSidebarOpen });
      } else if (k === "d" && e.shiftKey) {
        e.preventDefault();
        void store.updatePreferences({ rightSidebarOpen: !store.preferences.rightSidebarOpen });
      } else if (k === "n" && e.shiftKey) {
        e.preventDefault();
        handleOpenNewWindow();
      } else if (k === "n" && !e.shiftKey) {
        e.preventDefault();
        if (activeEnvId) void store.beginNewThread(activeEnvId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeEnvId, envProfiles, handleOpenNewWindow, settingsOpen, store, filled, preferences.rightSidebarOpen]);

  // 左右侧栏拖拽调整宽度
  const dragState = useRef<{ side: "left" | "right"; startX: number; startW: number } | null>(null);
  const startResize = (side: "left" | "right", e: React.MouseEvent) => {
    e.preventDefault();
    document.body.classList.add("fc-resizing");
    dragState.current = {
      side,
      startX: e.clientX,
      startW: e.currentTarget.parentElement!.getBoundingClientRect().width,
    };
    const onMove = (ev: MouseEvent) => {
      if (!dragState.current) return;
      const dx = ev.clientX - dragState.current.startX;
      if (dragState.current.side === "left") {
        const nextW = Math.max(210, Math.min(400, dragState.current.startW + dx));
        void store.updatePreferences({ leftSidebarWidth: nextW });
      } else {
        const nextW = Math.max(320, Math.min(720, dragState.current.startW - dx));
        void store.updatePreferences({ rightSidebarWidth: nextW });
      }
    };
    const onUp = () => {
      dragState.current = null;
      document.body.classList.remove("fc-resizing");
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const [newChatDraft, setNewChatDraft] = useThreadDraft<string>(JSON.stringify([activeEnvId, null]), "");
  const currentDraft =
    activeEnvId && activeThreadId
      ? (threadMetaByEnv[activeEnvId]?.[activeThreadId]?.draft ?? "")
      : newChatDraft;

  const addQuote = (payload: SelectionQuotePayload) => {
    setMainQuotedSnippets((prev) => prev.some((q) => q.text === payload.text)
      ? prev
      : [...prev, { ...payload, id: Date.now() + Math.floor(Math.random() * 1000) }]);
  };

  const threadTitle = activeThreadSummary
    ? (activeThreadSummary.forkedFromId ? "分支 · " : "") + deriveThreadTitle(activeThreadSummary.name, activeThreadSummary.preview)
    : "新会话";

  const tailTaskLog = useCallback(
    (logPath: string) => {
      if (!activeEnvId) return Promise.resolve(null);
      return codexService.tailTaskLog(activeEnvId, logPath);
    },
    [activeEnvId]
  );

  const inspectSubagent = useCallback(
    (params: {
      subagentId?: string | null;
      logPath?: string | null;
      subagentIndex?: number;
      roleHint?: string | null;
    }) => {
      if (!activeEnvId) return Promise.resolve(null);
      return codexService.inspectSubagent(activeEnvId, {
        ...params,
        parentThreadId: activeThreadId,
      });
    },
    [activeEnvId, activeThreadId]
  );

  return (
    <MarkdownMediaProvider value={markdownMediaValue}>
    <TaskLogTailProvider tailTaskLog={tailTaskLog} inspectSubagent={inspectSubagent}>
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground">
      <InstantHints />
      <div className="contents" inert={filled}>
      {/* 最左侧极细 Agent 轨道栏（常驻可见，1-click / ⌘1~⌘9 瞬切） */}
      <AgentRail
        profiles={envProfiles}
        activeEnvId={activeEnvId}
        allEnvStates={envStates}
        threadMetaByEnv={threadMetaByEnv}
        onSwitchEnv={(id) => void store.switchEnv(id)}
        onOpenSettings={() => store.setSettingsOpen(true)}
        onOpenCommandPalette={() => store.setCommandPaletteOpen(true)}
      />

      {/* 左侧项目与会话栏 */}
      <SlidingPanel open={preferences.leftSidebarOpen} side="left"
        width={`max(210px, min(${preferences.leftSidebarWidth}px, 30vw))`}>
          <LeftSidebar
            profiles={envProfiles}
            activeEnvId={activeEnvId}
            envState={activeEnvState}
            allEnvStates={envStates}
            projects={activeEnvId ? (projectsByEnv[activeEnvId] ?? []) : []}
            hiddenProjectPaths={activeEnvId ? (store.hiddenProjectsByEnv[activeEnvId] ?? []) : []}
            hiddenThreadIds={activeEnvId ? (store.sideChatThreadIdsByEnv[activeEnvId] ?? []) : []}
            selectedProjectPath={activeEnvId ? (selectedProjectPathByEnv[activeEnvId] ?? null) : null}
            threadMeta={activeEnvId ? (threadMetaByEnv[activeEnvId] ?? {}) : {}}
            searchQuery={searchQuery}
            showArchived={showArchived}
            onSwitchEnv={(id) => void store.switchEnv(id)}
            onReconnect={() => activeEnvId && void store.connectEnv(activeEnvId)}
            onAddProject={(p) =>
              activeEnvId ? store.addProject(activeEnvId, p) : Promise.resolve()
            }
            onTogglePinProject={(proj) =>
              activeEnvId ? store.togglePinProject(activeEnvId, proj) : Promise.resolve()
            }
            onRemoveProject={(p) =>
              activeEnvId ? store.removeProject(activeEnvId, p) : Promise.resolve()
            }
            onSelectProject={(p) => activeEnvId && void store.selectProject(activeEnvId, p)}
            onSearchChange={(q) => store.setSearchQuery(q)}
            onToggleArchived={() => {
              const next = !showArchived;
              store.setShowArchived(next);
              if (activeEnvId) void store.refreshThreads(activeEnvId, { archived: next });
            }}
            onRefreshThreads={() => activeEnvId && void store.refreshThreads(activeEnvId)}
            onNewThread={(cwd) => activeEnvId && void store.beginNewThread(activeEnvId, cwd)}
            onSelectThread={(tid) => activeEnvId && void store.selectThread(activeEnvId, tid)}
            onMoveThread={(id, path) => store.moveThreadProject(activeEnvId!, id, path)}
            onRenameThread={(tid, name) =>
              activeEnvId ? store.renameThread(activeEnvId, tid, name) : Promise.resolve()
            }
            onArchiveThread={(tid, arch) =>
              activeEnvId ? store.archiveThread(activeEnvId, tid, arch) : Promise.resolve()
            }
            onTogglePinThread={(tid) =>
              activeEnvId ? store.togglePinThread(activeEnvId, tid) : Promise.resolve()
            }
            onOpenSettings={() => store.setSettingsOpen(true)}
          />
          <div
            onMouseDown={(e) => startResize("left", e)}
            className="absolute top-0 right-0 h-full w-1 cursor-col-resize hover:bg-accent/40"
          />
      </SlidingPanel>

      {/* 中间主工作区 */}
      <main className={`flex min-h-0 min-w-0 flex-1 flex-col bg-background ${isNewChat ? "overflow-y-auto" : "overflow-hidden"}`}>
        {/* 顶部标题栏 */}
        <header
          data-tauri-drag-region
          className={`@container flex h-12 shrink-0 items-center justify-between gap-2 bg-background/90 pr-4 ${
            preferences.leftSidebarOpen ? "pl-3.5" : "pl-6"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() =>
                void store.updatePreferences({ leftSidebarOpen: !preferences.leftSidebarOpen })
              }
              className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
              title="切换左侧项目栏 (⌘B)"
            >
              <PanelLeft className="h-4 w-4" />
            </button>

            {/* 项目栏收起时在标题栏保留当前环境入口 */}
            {!preferences.leftSidebarOpen && activeProfile && (
              <button
                type="button"
                onClick={() => store.setSettingsOpen(true)}
                title={`${activeProfile.agentKind === "acp" ? "ACP" : activeProfile.agentKind === "agy" ? "AGY" : "Codex"} · ${activeProfile.name}（点击管理环境）`}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-tight transition-opacity hover:opacity-85 ${
                  activeProfile.agentKind === "agy"
                    ? "bg-accent-subtle text-accent"
                    : "bg-codex-subtle text-codex"
                }`}
              >
                <AgentIcon kind={activeProfile.agentKind} className="size-4 shrink-0" />
                <span>{activeProfile.agentKind === "acp" ? "ACP" : activeProfile.agentKind === "agy" ? "AGY" : "Codex"}</span>
                <span className="opacity-55">·</span>
                <span className="max-w-[110px] truncate font-mono text-[10.5px] font-medium">
                  {activeProfile.kind === "local"
                    ? "Mac"
                    : activeProfile.sshHost || activeProfile.name}
                </span>
              </button>
            )}

            {!isNewChat && effectiveCwd && (
              <span title={effectiveCwd} className="hidden max-w-[150px] shrink-0 truncate text-[13px] text-subtle @[620px]:inline">
                {effectiveCwd.split("/").filter(Boolean).pop()} <span className="ml-1 text-border-strong">/</span>
              </span>
            )}
            {!isNewChat && <h1 className="truncate text-[13.5px] font-medium text-foreground" title={threadTitle}>{threadTitle}</h1>}
            {gitSnapshot?.isGitRepo && gitSnapshot.branch && (
              <button
                type="button"
                onClick={() => store.setRightPanelTab("git", true)}
                className="hidden min-w-0 max-w-40 items-center gap-1 rounded-lg px-1.5 py-1 text-[12px] text-muted transition-colors hover:bg-surface-hover hover:text-foreground @[620px]:inline-flex"
              >
                <GitBranch className="h-3 w-3" />
                <span className="truncate" title={gitSnapshot.branch}>{gitSnapshot.branch}</span>
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-0.5 @[580px]:gap-1.5">
            <button
              type="button"
              onClick={cycleContentWidth}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
              title={`当前阅读宽度：${contentWidthLabel}（点击切换 舒适 / 宽屏 / 全宽）`}
            >
              {contentWidth === "full" ? (
                <Minimize2 className="h-3 w-3" />
              ) : (
                <Maximize2 className="h-3 w-3" />
              )}
              <span className="hidden @[580px]:inline">{contentWidthLabel}</span>
            </button>
            <UsagePopover
              account={activeEnvState?.account ?? null}
              rateLimits={activeEnvState?.rateLimits ?? null}
              tokenUsage={
                activeThreadId ? (activeEnvState?.tokenUsageByThread[activeThreadId] ?? null) : null
              }
              supportsRateLimits={activeEnvState?.capabilities?.supportsRateLimits ?? true}
              onRefresh={() =>
                activeEnvId ? store.refreshRateLimits(activeEnvId) : Promise.resolve()
              }
              onCompact={activeThreadId ? () => void store.compactActiveThread() : undefined}
            />
            {activeThreadId && (
              <button
                type="button"
                onClick={() => void handleExportThread()}
                className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                title="导出当前会话为 Markdown"
              >
                <Download className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                void store.updatePreferences({ rightSidebarOpen: !preferences.rightSidebarOpen })
              }
              className={`rounded-lg p-1.5 transition-colors ${
                preferences.rightSidebarOpen
                  ? "bg-surface-elevated text-foreground"
                  : "text-muted hover:bg-surface-hover hover:text-foreground"
              }`}
              title="切换右侧审查面板 (⇧⌘D)"
            >
              <PanelRight className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* 断线告警条（当会话已有历史但 SSH/进程断开时明确提示） */}
        {activeEnvState &&
          activeEnvState.connectionState !== "connected" &&
          activeEnvState.connectionState !== "connecting" &&
          activeTurns.length > 0 && (
            <div className="flex items-center justify-between gap-2 border-b border-danger/30 bg-danger/10 px-4 py-1.5 text-xs text-danger">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {activeEnvState.lastExitEvent?.detail ||
                    activeEnvState.connectionDetail ||
                    "连接已断开"}
                  {activeEnvState.lastExitEvent?.taskMayContinueRemotely
                    ? "（Daemon 代理模式：远程任务可能仍在后台运行）"
                    : "（直连模式：连接断开后当前轮次已中止）"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => activeEnvId && void store.connectEnv(activeEnvId)}
                className="inline-flex shrink-0 items-center gap-1 rounded bg-danger px-2 py-0.5 text-[11px] font-medium text-white hover:opacity-90"
              >
                <RefreshCw className="h-3 w-3" />
                重连
              </button>
            </div>
          )}

        {/* 消息流主区（按 envId+threadId 隔离 key，切 Agent/会话时彻底重置虚拟列表高度缓存，避免旧高度遮挡实时执行过程） */}
        <MessageList
          key={`${activeEnvId ?? "none"}:${activeThreadId ?? "new"}`}
          viewKey={`${activeEnvId ?? "none"}:${activeThreadId ?? "new"}`}
          profile={activeProfile}
          connectionState={activeEnvState?.connectionState ?? "disconnected"}
          connectionDetail={activeEnvState?.connectionDetail ?? null}
          lastExitEvent={activeEnvState?.lastExitEvent ?? null}
          turns={activeTurns}
          waitingForInput={activePendingRequests.length > 0}
          activePlan={activeThreadId ? (activeEnvState?.planByThread[activeThreadId] ?? null) : null}
          compactedAt={
            activeThreadId ? (activeEnvState?.compactedNoticeByThread[activeThreadId] ?? null) : null
          }
          cwd={effectiveCwd}
          threadId={activeThreadId}
          contentWidth={contentWidth}
          onReconnect={() => activeEnvId && void store.connectEnv(activeEnvId)}
          onOpenSettings={() => store.setSettingsOpen(true)}
          onOpenDiff={(diffText, opts) => {
            if (diffText !== undefined) {
              setReviewDiffOverride({ diffText, label: opts?.label ?? "所选轮次变更" });
            } else {
              setReviewDiffOverride(null);
            }
            setPreferredDiffFilePath(opts?.filePath ?? null);
            store.setRightPanelTab("diff", true);
          }}
          onOpenFile={openReplyFile}
          onQuoteTurn={(turnId, text, side) => {
            const quote = { turnId, text, source: "对话回复" };
            if (side) store.openSideChatWithQuote(quote);
            else addQuote(quote);
          }}
          onForkTurn={
            activeEnvId && activeThreadId && activeEnvState?.connectionState === "connected" &&
            (activeProfile?.agentKind === "codex" || activeEnvState.capabilities?.supportsThreadFork)
              ? (turnId) => store.forkFromTurn(activeEnvId, activeThreadId, turnId)
              : undefined
          }
          onSyncThread={
            activeEnvId && activeThreadId
              ? () => void store.syncThreadState(activeEnvId, activeThreadId)
              : undefined
          }
        />

        {/* 审批与用户输入请求条 */}
        <ApprovalBanner
          layoutClass={`mx-auto mb-2 max-h-[36vh] w-[calc(100%-3.5rem)] overflow-y-auto ${composerWidthClass}`}
          requests={activePendingRequests}
          onRespond={(req, resp) => store.respondApprovalRequest(req, resp)}
        />

        {/* 会话写锁冲突（被其他客户端或终端进程占用）一键派生继续条 */}
        {writerLockConflict &&
          writerLockConflict.envId === activeEnvId &&
          writerLockConflict.threadId === activeThreadId && (
            <div className="mx-auto mb-2 flex w-full max-w-3xl items-center justify-between gap-3 rounded-2xl border border-warning/40 bg-warning/10 px-4 py-2.5 text-xs">
              <div className="flex min-w-0 items-center gap-2 text-foreground">
                <AlertCircle className="h-4 w-4 shrink-0 text-warning" />
                <span className="leading-relaxed">
                  当前历史会话正被其他 Codex 进程（如终端 CLI、其他编辑器客户端或后台 Daemon）占用写锁。可关闭对方会话，或直接继承全部历史派生新会话继续执行。
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void store.forkLockedThreadAndSend()}
                  className="rounded-xl bg-accent px-3 py-1.5 font-medium text-accent-fg transition-colors hover:bg-accent-hover"
                >
                  派生新会话继续
                </button>
                <button
                  type="button"
                  onClick={() => store.clearWriterLockConflict()}
                  className="rounded-lg p-1 text-subtle hover:bg-surface-hover hover:text-foreground"
                  title="忽略提示"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

        {/* AGY 风格会话底部变更文件停靠提示条：即便最新轮未改文件，也能在回答底部一眼查看并直跳任意文件 Diff */}
        {!isNewChat && sessionFileSummary && sessionFileSummary.files.length > 0 && (
          <div className="shrink-0 px-7 pt-1">
            <div
              data-session-files-dock="true"
              className={`mx-auto w-full ${composerWidthClass} overflow-hidden rounded-xl border border-border/80 bg-surface-elevated/55`}
            >
              {sessionFilesDockOpen && (
                <div className="max-h-48 overflow-y-auto border-b border-border/70 bg-surface/75 px-1.5 py-1">
                  {sessionFileSummary.files.map((f) => {
                    const dirPart = f.displayPath.includes("/")
                      ? f.displayPath.slice(0, f.displayPath.lastIndexOf("/"))
                      : "";
                    const statusBadge =
                      f.status === "added"
                        ? { text: "新增", cls: "bg-success/12 text-success" }
                        : f.status === "deleted"
                          ? { text: "删除", cls: "bg-danger/12 text-danger" }
                          : { text: "修改", cls: "bg-accent-subtle text-accent" };
                    return (
                      <div
                        key={f.displayPath}
                        className="group flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs transition-colors hover:bg-surface-hover/80"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setReviewDiffOverride(null);
                            setPreferredDiffFilePath(f.path);
                            store.setRightPanelTab("diff", true);
                          }}
                          title={`点击审查 ${f.displayPath}`}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.2 text-[10px] font-medium ${statusBadge.cls}`}
                          >
                            {statusBadge.text}
                          </span>
                          <FileTypeIcon path={f.path} className="h-3.5 w-3.5 shrink-0" />
                          <span className="shrink-0 font-medium text-foreground group-hover:text-accent">
                            {f.fileName}
                          </span>
                          {dirPart && (
                            <span className="hidden min-w-0 truncate font-mono text-[10.5px] text-subtle sm:inline">
                              {dirPart}
                            </span>
                          )}
                        </button>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                          {f.added > 0 && <span className="text-success">+{f.added}</span>}
                          {f.removed > 0 && <span className="text-danger">-{f.removed}</span>}
                          <button
                            type="button"
                            onClick={() => {
                              if (!activeEnvId || !effectiveCwd) return;
                              const full = f.path.startsWith("/")
                                ? f.path
                                : `${effectiveCwd.replace(/\/$/, "")}/${f.path}`;
                              void store.openFilePreview(activeEnvId, effectiveCwd, full);
                            }}
                            title={`查看原文件：${f.path}`}
                            className="rounded p-0.5 text-subtle opacity-0 transition-opacity hover:bg-surface hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                            aria-label={`查看原文件 ${f.fileName}`}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSessionFilesDockOpen((v) => !v)}
                  aria-expanded={sessionFilesDockOpen}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left transition-colors hover:text-foreground"
                >
                  <FileDiff className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <span className="shrink-0 font-medium text-foreground">
                    本会话已修改 {sessionFileSummary.files.length} 个文件
                  </span>
                  {sessionFileSummary.totalAdded > 0 && (
                    <span className="shrink-0 font-mono text-[11.5px] font-medium tabular-nums text-success">
                      +{sessionFileSummary.totalAdded}
                    </span>
                  )}
                  {sessionFileSummary.totalRemoved > 0 && (
                    <span className="shrink-0 font-mono text-[11.5px] font-medium tabular-nums text-danger">
                      -{sessionFileSummary.totalRemoved}
                    </span>
                  )}
                  {!sessionFilesDockOpen && (
                    <span className="hidden min-w-0 truncate font-mono text-[11px] text-subtle md:inline">
                      {sessionFileSummary.files
                        .slice(0, 3)
                        .map((f) => f.fileName)
                        .join(" · ")}
                      {sessionFileSummary.files.length > 3 ? " 等" : ""}
                    </span>
                  )}
                  <ChevronRight
                    className={`h-3.5 w-3.5 shrink-0 text-subtle motion-safe:transition-transform ${
                      sessionFilesDockOpen ? "-rotate-90" : ""
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReviewDiffOverride(null);
                    setPreferredDiffFilePath(null);
                    store.setRightPanelTab("diff", true);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-0.5 text-[11.5px] font-medium text-foreground shadow-2xs transition-colors hover:border-border-strong hover:bg-surface-hover active:scale-[0.98]"
                >
                  <span>审查</span>
                </button>
              </div>
            </div>
          </div>
        )}

        <ChatComposer
          centered={isNewChat}
          projectPaths={activeEnvId ? (store.projectsByEnv[activeEnvId] ?? [])
            .map((p) => p.path).filter((p) => !store.hiddenProjectsByEnv[activeEnvId]?.includes(p)) : []}
          onChooseProject={(path) => {
            if (!activeEnvId) return;
            if (activeThreadId) setNewChatDraft(currentDraft);
            store.beginNewThread(activeEnvId, path);
          }}
          draftKey={draftKey}
          envId={activeEnvId}
          profile={activeProfile}
          cwd={effectiveCwd}
          disabled={activeEnvState?.connectionState !== "connected"}
          isRunning={isRunning}
          draft={currentDraft}
          contentWidth={contentWidth}
          models={activeEnvState?.models ?? []}
          config={activeEnvState?.config}
          settings={threadSettings}
          tokenUsage={
            activeThreadId ? (activeEnvState?.tokenUsageByThread[activeThreadId] ?? null) : null
          }
          queuedMessages={activeThreadId ? (queuedMessagesByThread[JSON.stringify([activeEnvId,activeThreadId])] ?? []) : []}
          quotedSnippets={mainQuotedSnippets}
          onRemoveQuoted={(id) =>
            setMainQuotedSnippets((prev) => prev.filter((item) => item.id !== id))
          }
          onClearAllQuoted={() => setMainQuotedSnippets([])}
          onDraftChange={(val) => {
            if (activeEnvId && activeThreadId) {
              void store.saveThreadDraft(activeEnvId, activeThreadId, val);
            } else {
              setNewChatDraft(val);
            }
          }}
          onSettingsChange={(patch) => {
            if (activeEnvId) store.updateThreadSettings(activeEnvId, activeThreadId, patch);
          }}
          onSend={(payload) => store.sendUserMessage(payload)}
          onInterrupt={() => store.interruptActiveTurn()}
          onRemoveQueued={(msgId) =>
            activeThreadId && store.removeQueuedMessage(activeThreadId, msgId)
          }
          onSendQueuedNow={(msgId) =>
            activeThreadId && void store.sendQueuedMessageNow(activeThreadId, msgId, isRunning)
          }
          onNotify={(type, msg) => store.showToast(type, msg)}
          onSlashAction={(action) => {
            if (action === "compact") void store.compactActiveThread();
            else if (action === "newThread" && activeEnvId) void store.beginNewThread(activeEnvId);
            else if (action === "openDiff") store.setRightPanelTab("diff", true);
            else if (action === "openMcp") store.setRightPanelTab("mcp", true);
            else if (action === "openContext") store.setRightPanelTab("context", true);
            else if (action === "exportThread") void handleExportThread();
          }}
        />
      </main>

      <SlidingPanel side="right" width="50px" open={!preferences.rightSidebarOpen && activeEnvState?.connectionState === "connected"}>
        <InspectorShortcuts onOpen={(tab) => store.setRightPanelTab(tab, true)} />
      </SlidingPanel>

      </div>
      {/* 右侧可折叠审查面板（默认收起） */}
      <SlidingPanel open={preferences.rightSidebarOpen} side="right" filled={filled}
        width={`max(320px, min(${preferences.rightSidebarWidth}px, 48vw, calc(100vw - 410px - ${preferences.leftSidebarOpen ? `max(210px, min(${preferences.leftSidebarWidth}px, 30vw))` : "0px"})))`}>
          <div
            hidden={filled}
            onMouseDown={(e) => startResize("right", e)}
            className="absolute top-0 left-0 z-10 h-full w-1 cursor-col-resize hover:bg-accent/40"
          />
          <RightInspector
            envId={activeEnvId}
            profile={activeProfile}
            cwd={effectiveCwd}
            connected={activeEnvState?.connectionState === "connected"}
            replyTurns={activeTurns}
            pinned={store.inspectorPinned}
            onPin={() => useAppStore.setState({inspectorPinned: !store.inspectorPinned})}
            filled={filled}
            onFill={() => setFillWindow(!filled)}
            activeTab={rightPanelTab}
            onTabChange={(tab) => store.setRightPanelTab(tab, true)}
            onClose={() => void store.updatePreferences({ rightSidebarOpen: false })}
            mainThreadId={activeThreadId}
            sideThreadId={activeEnvId ? (store.sideChatThreadIdByEnv[activeEnvId] ?? null) : null}
            sideTurns={(() => {
              const sTid = activeEnvId ? store.sideChatThreadIdByEnv[activeEnvId] : null;
              return sTid ? (activeEnvState?.turnsByThread[sTid] ?? []) : [];
            })()}
            sideQuotes={store.sideChatQuotes}
            sideInheritContext={store.sideChatInheritContext}
            onSideInheritContextChange={(next) => store.setSideChatInheritContext(next)}
            onRemoveSideQuote={(id) => store.removeSideChatQuote(id)}
            onClearAllSideQuotes={() => store.clearSideChatQuotes()}
            onSendSideMessage={(text) => store.sendSideChatMessage(text)}
            onInterruptSideChat={() => store.interruptSideChat()}
            onNewSideChat={() => activeEnvId && store.resetSideChat(activeEnvId)}
            onPromoteSideChat={() => activeEnvId && void store.promoteSideChatToMain(activeEnvId)}
            turnDiffText={reviewDiffOverride ? reviewDiffOverride.diffText : latestTurnDiff}
            sessionDiffText={reviewDiffOverride ? "" : sessionTurnDiff}
            preferredDiffFilePath={preferredDiffFilePath}
            scopedDiffLabel={reviewDiffOverride?.label ?? null}
            onClearScopedDiff={() => {
              setReviewDiffOverride(null);
              setPreferredDiffFilePath(null);
            }}
            sessionModifiedPaths={
              activeThreadId
                ? (activeEnvState?.agentModifiedPathsByThread[activeThreadId] ?? [])
                : []
            }
            gitSnapshot={gitSnapshot}
            onRefreshGit={() =>
              activeEnvId && effectiveCwd && void store.refreshGitWorkspace(activeEnvId, effectiveCwd)
            }
            fileRevision={activeEnvState?.fileRevision}
            previewFile={previewFile}
            onOpenFile={(targetPath) =>
              activeEnvId && effectiveCwd
                ? store.openFilePreview(activeEnvId, effectiveCwd, targetPath)
                : Promise.resolve()
            }
            onOpenFileInSystem={(targetPath) =>
              activeEnvId && effectiveCwd
                ? store.openFileInSystem(activeEnvId, effectiveCwd, targetPath)
                : Promise.resolve()
            }
            onRevealInFinder={async (targetPath) => {
              if (!activeEnvId) return;
              try {
                await codexService.revealInFinder(activeEnvId, effectiveCwd ?? "", targetPath);
              } catch (err) {
                store.showToast("error", err instanceof Error ? err.message : String(err));
              }
            }}
            onNotify={(type, msg) => store.showToast(type, msg)}
            account={activeEnvState?.account ?? null}
            rateLimits={activeEnvState?.rateLimits ?? null}
            tokenUsage={
              activeThreadId ? (activeEnvState?.tokenUsageByThread[activeThreadId] ?? null) : null
            }
            config={activeEnvState?.config ?? null}
            onRefreshRateLimits={() => activeEnvId && void store.refreshRateLimits(activeEnvId)}
            mcpServers={activeEnvId ? (mcpServersByEnv[activeEnvId] ?? []) : []}
            skills={activeEnvId ? (skillsByEnv[activeEnvId] ?? []) : []}
            onRefreshMcpAndSkills={() =>
              activeEnvId && void store.refreshMcpAndSkills(activeEnvId, effectiveCwd ?? undefined)
            }
          />
      </SlidingPanel>

      {/* 全局划词悬浮条（添加到对话 / 在侧边聊天中提问，支持连续多条引用） */}
      <SelectionActionPopover
        onAddToChat={addQuote}
        onAskInSideChat={(payload) => {
          store.openSideChatWithQuote(payload);
        }}
      />

      {/* 全局设置弹窗 */}
      <SettingsModal
        open={settingsOpen}
        onOpenChange={(v) => store.setSettingsOpen(v)}
        profiles={envProfiles}
        sshHosts={sshHosts}
        preferences={preferences}
        diagnostics={diagnostics}
        onSaveProfile={(input) => store.saveEnvProfile(input)}
        onDeleteProfile={(id) => store.deleteEnvProfile(id)}
        onConnectProfile={(id) => store.switchEnv(id)}
        onUpdatePreferences={(patch) => store.updatePreferences(patch)}
        onRefreshDiagnostics={() => store.refreshDiagnostics()}
        onClearDiagnostics={() => store.clearDiagnostics()}
      />

      {/* 全局命令面板 ⌘K */}
      <CommandPalette
        open={commandPaletteOpen}
        onOpenChange={(v) => store.setCommandPaletteOpen(v)}
        profiles={envProfiles}
        threads={activeEnvState?.threads ?? []}
        onNewThread={() => activeEnvId && void store.beginNewThread(activeEnvId)}
        onSelectThread={(id) => activeEnvId && void store.selectThread(activeEnvId, id)}
        onSwitchEnv={(id) => void store.switchEnv(id)}
        onOpenRightTab={(tab) => store.setRightPanelTab(tab, true)}
        onCompact={() => void store.compactActiveThread()}
        onExportThread={() => void handleExportThread()}
        onOpenSettings={() => store.setSettingsOpen(true)}
        onNewWindow={handleOpenNewWindow}
      />

      {/* 轻量底部 Toast */}
      {toastMessage && (
        <div
          className={`fc-popover-card fixed right-5 bottom-5 z-50 flex items-center gap-2 rounded-full border px-4 py-2 text-xs ${
            toastMessage.type === "error"
              ? "border-danger/35 bg-surface text-danger"
              : toastMessage.type === "success"
                ? "border-success/35 bg-surface text-success"
                : "border-border bg-surface text-foreground"
          }`}
        >
          <span>{toastMessage.text}</span>
          <button
            type="button"
            onClick={() => store.clearToast()}
            className="text-subtle hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
    </TaskLogTailProvider>
    </MarkdownMediaProvider>
  );
};
