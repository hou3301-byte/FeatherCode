import { MoveThreadButton } from "@/features/sessions/MoveThreadButton";
import { AgentIcon } from "@/components/AgentIcon";
import React, { useEffect, useMemo, useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Edit3,
  SquarePen,
  Folder,
  FolderOpen,
  GitFork,
  FolderPlus,
  Loader2,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Star,
  Trash2,
} from "lucide-react";
import { deriveThreadTitle, formatRelativeTime } from "@/i18n/zhCN";
import { isTauriRuntime } from "@/services/codexService";
import type { EnvRuntimeState } from "@/stores/eventReducer";
import type { EnvProfile, ThreadLocalMeta, ThreadSummary, WorkspaceProject } from "@/types/codex";

interface LeftSidebarProps {
  profiles: EnvProfile[];
  activeEnvId: string | null;
  envState: EnvRuntimeState | null;
  allEnvStates: Record<string, EnvRuntimeState>;
  projects: WorkspaceProject[];
  hiddenProjectPaths?: string[];
  hiddenThreadIds?: string[];
  selectedProjectPath: string | null;
  threadMeta: Record<string, ThreadLocalMeta>;
  searchQuery: string;
  showArchived: boolean;
  onSwitchEnv: (envId: string) => void;
  onReconnect: () => void;
  onAddProject: (path: string) => Promise<void>;
  onTogglePinProject: (project: WorkspaceProject) => Promise<void>;
  onRemoveProject: (path: string) => Promise<void>;
  onSelectProject: (path: string | null) => void;
  onSearchChange: (q: string) => void;
  onToggleArchived: () => void;
  onRefreshThreads: () => void;
  onNewThread: (cwd?: string | null) => void;
  onMoveThread?: (threadId: string, cwd: string) => Promise<void>;
  onSelectThread: (threadId: string) => void;
  onRenameThread: (threadId: string, name: string) => Promise<void>;
  onArchiveThread: (threadId: string, archived: boolean) => Promise<void>;
  onTogglePinThread: (threadId: string) => Promise<void>;
  onOpenSettings: () => void;
}

const COLLAPSE_STORAGE_KEY = "feathercode:collapsed-projects:v1";

function loadCollapsedMap(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(COLLAPSE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  profiles,
  activeEnvId,
  envState,
  allEnvStates,
  projects,
  hiddenProjectPaths = [],
  hiddenThreadIds = [],
  selectedProjectPath,
  threadMeta,
  searchQuery,
  showArchived,
  onSwitchEnv,
  onReconnect,
  onAddProject,
  onTogglePinProject,
  onRemoveProject,
  onSelectProject,
  onSearchChange,
  onToggleArchived,
  onRefreshThreads,
  onNewThread,
  onMoveThread,
  onSelectThread,
  onRenameThread,
  onArchiveThread,
  onTogglePinThread,
  onOpenSettings,
}) => {
  const [addingRemotePath, setAddingRemotePath] = useState(false);
  const [remotePathDraft, setRemotePathDraft] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>(loadCollapsedMap);

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(collapsedMap));
    } catch {
      // ignore
    }
  }, [collapsedMap]);

  const activeProfile = profiles.find((p) => p.id === activeEnvId) ?? null;
  const connState = envState?.connectionState ?? "disconnected";

  const pendingByThread = useMemo(() => {
    const map = new Set<string>();
    for (const r of envState?.pendingRequests ?? []) {
      if (r.threadId) map.add(r.threadId);
    }
    return map;
  }, [envState?.pendingRequests]);

  // 统计其他后台环境是否有正在运行或等待审批的任务
  const backgroundBusyCount = useMemo(() => {
    let count = 0;
    for (const [id, st] of Object.entries(allEnvStates)) {
      if (id === activeEnvId) continue;
      if (st.pendingRequests.length > 0) count += 1;
      else if (
        st.threads.some((t) => {
          const s = typeof t.status === "string" ? t.status : t.status?.type;
          return s === "active";
        })
      ) {
        count += 1;
      }
    }
    return count;
  }, [allEnvStates, activeEnvId]);

  // 统一合并「已保存的项目目录」与「历史会话中的目录」为可折叠项目树
  const projectGroups = useMemo(() => {
    const hiddenThreadSet = new Set(hiddenThreadIds);
    const rawThreads = (envState?.threads ?? []).filter((t) => !hiddenThreadSet.has(t.id));
    const q = searchQuery.trim().toLowerCase();

    const filteredThreads = rawThreads.filter((t) => {
      if (!q) return true;
      const title = deriveThreadTitle(t.name, t.preview).toLowerCase();
      return title.includes(q) || (t.cwd ?? "").toLowerCase().includes(q);
    });

    const toEpochSec = (ts?: number | null) => {
      if (!ts || !Number.isFinite(ts)) return 0;
      return ts > 1_000_000_000_000 ? Math.floor(ts / 1000) : ts;
    };

    filteredThreads.sort((a, b) => {
      const aPin = threadMeta[a.id]?.pinned ? 1 : 0;
      const bPin = threadMeta[b.id]?.pinned ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      const bTs = toEpochSec(b.updatedAt || b.createdAt);
      const aTs = toEpochSec(a.updatedAt || a.createdAt);
      return bTs - aTs;
    });

    const normalizeCwd = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p);

    const projectByPath = new Map<string, WorkspaceProject>();
    for (const proj of projects) {
      projectByPath.set(normalizeCwd(proj.path), proj);
    }

    const threadsByCwd = new Map<string, ThreadSummary[]>();
    for (const t of filteredThreads) {
      const key = t.cwd ? normalizeCwd(t.cwd) : "未指定目录";
      if (!threadsByCwd.has(key)) threadsByCwd.set(key, []);
      threadsByCwd.get(key)!.push(t);
    }

    // 合并所有项目路径（跳过已被用户从侧栏移除的隐藏项目；搜索时仅保留命中或目录名匹配的）
    const hiddenSet = new Set(hiddenProjectPaths.map(normalizeCwd));
    const allPaths = new Set<string>();
    for (const p of projects) {
      const norm = normalizeCwd(p.path);
      if (hiddenSet.has(norm)) continue;
      if (!q || p.name.toLowerCase().includes(q) || norm.toLowerCase().includes(q) || threadsByCwd.has(norm)) {
        allPaths.add(norm);
      }
    }
    for (const cwd of threadsByCwd.keys()) {
      if (hiddenSet.has(cwd)) continue;
      allPaths.add(cwd);
    }

    const rawList = Array.from(allPaths).map((cwd) => {
      const proj = projectByPath.get(cwd) ?? null;
      const items = threadsByCwd.get(cwd) ?? [];
      // 取该项目下全部会话的真实最大活跃时间，绝不被置顶老会话拉低排序
      let latestThreadTs = 0;
      for (const it of items) {
        const ts = toEpochSec(it.updatedAt || it.createdAt);
        if (ts > latestThreadTs) latestThreadTs = ts;
      }
      const fallbackTs = toEpochSec(proj?.lastOpenedAt);
      const name = proj?.name || cwd.split("/").filter(Boolean).pop() || cwd;
      return {
        cwd,
        name,
        project: proj,
        pinned: proj?.pinned ?? false,
        latestThreadTs,
        fallbackTs,
        threads: items,
      };
    });

    // 若多个不同路径共享相同目录名（如 /home/user/dev/app 与 /mnt/mac/Users/user/dev/app），自动标注简短父路径区分
    const nameCounts = new Map<string, number>();
    for (const item of rawList) {
      nameCounts.set(item.name, (nameCounts.get(item.name) ?? 0) + 1);
    }
    const formatDisambiguator = (cwd: string): string => {
      if (cwd.startsWith("/mnt/mac/")) return "mac";
      if (cwd.startsWith("/Users/")) return "Users";
      if (cwd.startsWith("/home/")) return "linux";
      const parts = cwd.split("/").filter(Boolean);
      return parts.length >= 2 ? parts[parts.length - 2] : "";
    };

    const list = rawList.map((item) => ({
      ...item,
      pathHint: (nameCounts.get(item.name) ?? 0) > 1 ? formatDisambiguator(item.cwd) : "",
    }));

    // 项目排序：优先按项目内最新会话时间降序（有最新提问的项目排最前），无会话项目排在后面
    list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (b.latestThreadTs !== a.latestThreadTs) return b.latestThreadTs - a.latestThreadTs;
      return b.fallbackTs - a.fallbackTs;
    });

    return list;
  }, [envState?.threads, projects, hiddenProjectPaths, hiddenThreadIds, searchQuery, threadMeta]);

  const toggleProjectCollapse = (cwd: string) => {
    const key = `${activeEnvId ?? "env"}:${cwd}`;
    setCollapsedMap((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const isProjectCollapsed = (cwd: string) => {
    if (searchQuery.trim()) return false; // 搜索时自动展开匹配项目
    const key = `${activeEnvId ?? "env"}:${cwd}`;
    return Boolean(collapsedMap[key]);
  };

  const handleAddProjectClick = async () => {
    if (activeProfile?.kind === "local" && isTauriRuntime()) {
      const selected = await openDialog({ directory: true, multiple: false });
      if (typeof selected === "string" && selected) {
        await onAddProject(selected);
      }
      return;
    }
    setAddingRemotePath((v) => !v);
  };

  const commitRemoteProject = async () => {
    const p = remotePathDraft.trim();
    if (!p) return;
    await onAddProject(p);
    setRemotePathDraft("");
    setAddingRemotePath(false);
  };

  const statusDot =
    connState === "connected"
      ? "bg-success"
      : connState === "connecting"
        ? "bg-warning animate-pulse"
        : connState === "error"
          ? "bg-danger"
          : "bg-subtle";

  return (
    <aside className="flex h-full flex-col border-r border-border/75 bg-sidebar select-none">
      {/* macOS Overlay 红绿灯拖拽安全区 */}
      <div
        data-tauri-drag-region
        className="flex h-12 shrink-0 items-center justify-end border-b border-border/70 px-3"
      >
        <button
          type="button"
          onClick={() => onNewThread()}
          disabled={connState !== "connected"}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12.5px] font-medium text-foreground transition-colors hover:bg-surface-hover disabled:opacity-40"
          title="新建会话 (⌘N)"
        >
          <SquarePen className="size-3.5 text-muted" />
          <span>新会话</span>
        </button>
      </div>

      {/* 当前 Agent 身份与快速切换头 */}
      <div className="px-2.5 pt-2 pb-1.5">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-hover/80"
            >
              <span className={`h-2 w-2 shrink-0 rounded-full ${statusDot}`} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
                  <span className="shrink-0">
                    {activeProfile?.agentKind === "acp" ? "ACP" : activeProfile?.agentKind === "agy" ? "AGY" : "Codex"}
                  </span>
                  <span className="truncate font-medium text-muted">
                    {activeProfile?.kind === "local"
                      ? "本机 Mac"
                      : activeProfile?.sshHost || activeProfile?.name || "未选择环境"}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-subtle">
                  <span className="truncate">
                    {connState === "connected"
                      ? envState?.account?.account?.emailMasked ||
                        envState?.capabilities?.codexVersion ||
                        "已连接"
                      : connState === "connecting"
                        ? "正在连接..."
                        : "未连接 · 点击管理"}
                  </span>
                  {backgroundBusyCount > 0 && (
                    <span
                      className="shrink-0 rounded-full bg-accent-subtle px-1.5 py-0.2 text-[10px] font-medium text-accent"
                      title="有其他后台环境正在运行任务或等待审批"
                    >
                      后台 {backgroundBusyCount}
                    </span>
                  )}
                </div>
              </div>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-subtle" />
            </button>
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="start"
              sideOffset={6}
              className="fc-popover-card z-50 w-72 rounded-2xl border border-border bg-surface p-1.5 text-xs"
            >
              <div className="px-2.5 py-1.5 text-[10.5px] font-medium text-subtle">
                运行环境与 Agent（切换不中断后台任务）
              </div>
              {profiles.map((p) => {
                const st = allEnvStates[p.id];
                const isConnected = st?.connectionState === "connected";
                const hasRunning = st?.threads.some((t) => {
                  const ts = typeof t.status === "string" ? t.status : t.status?.type;
                  return ts === "active";
                });
                const hasPending = (st?.pendingRequests.length ?? 0) > 0;
                return (
                  <DropdownMenu.Item
                    key={p.id}
                    onSelect={() => onSwitchEnv(p.id)}
                    className="flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 outline-none hover:bg-surface-hover"
                  >
                    <AgentIcon
                      kind={p.agentKind}
                      className={`size-4 shrink-0 ${p.agentKind === "agy" ? "text-agy" : "text-codex"}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-foreground">{p.name}</span>
                        <span className="shrink-0 rounded-full bg-surface-elevated px-1.5 py-0.2 font-mono text-[9.5px] uppercase text-muted">
                          {p.agentKind === "acp" ? "ACP" : p.agentKind === "agy" ? "AGY" : "Codex"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 truncate font-mono text-[10px] text-subtle">
                        <span>{p.kind === "ssh" ? `ssh://${p.sshHost}` : "本地 macOS"}</span>
                        {hasPending && <span className="text-warning">· 待审批</span>}
                        {!hasPending && hasRunning && <span className="text-accent">· 运行中</span>}
                        {!hasPending && !hasRunning && isConnected && (
                          <span className="text-success">· 在线</span>
                        )}
                      </div>
                    </div>
                    {p.id === activeEnvId && <Check className="h-3.5 w-3.5 shrink-0 text-accent" />}
                  </DropdownMenu.Item>
                );
              })}
              <DropdownMenu.Separator className="my-1.5 h-px bg-border/80" />
              <DropdownMenu.Item
                onSelect={onReconnect}
                className="flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-1.5 text-muted outline-none hover:bg-surface-hover hover:text-foreground"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>重新连接当前环境</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onSelect={onOpenSettings}
                className="flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-1.5 text-muted outline-none hover:bg-surface-hover hover:text-foreground"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>管理环境与 Agent 配置...</span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      {/* 搜索与工具栏 */}
      <div className="space-y-1.5 px-3 pb-2">
        <div className="flex items-center gap-1.5">
          <div className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-border/85 bg-surface px-2.5 shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition-colors focus-within:border-accent/55 focus-within:ring-2 focus-within:ring-accent/12">
            <Search className="h-3.5 w-3.5 shrink-0 text-subtle" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索项目或会话"
              className="min-w-0 w-full bg-transparent text-[12px] text-foreground placeholder:text-subtle outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleAddProjectClick()}
            className="rounded-xl p-1.5 text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
            title="添加项目目录"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleArchived}
            className={`rounded-xl p-1.5 transition-colors ${
              showArchived
                ? "bg-accent-subtle text-accent"
                : "text-subtle hover:bg-surface-hover hover:text-foreground"
            }`}
            title={showArchived ? "返回活跃会话" : "查看已归档会话"}
          >
            <Archive className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRefreshThreads}
            className="rounded-xl p-1.5 text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
            title="刷新列表"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        {addingRemotePath && (
          <div className="flex items-center gap-1 pt-0.5">
            <input
              type="text"
              autoFocus
              value={remotePathDraft}
              onChange={(e) => setRemotePathDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void commitRemoteProject();
                else if (e.key === "Escape") setAddingRemotePath(false);
              }}
              placeholder="/home/devuser/project"
              className="min-w-0 flex-1 rounded-xl border border-border bg-surface px-2.5 py-1 font-mono text-[11px] text-foreground outline-none focus:border-accent"
            />
            <button
              type="button"
              onClick={() => void commitRemoteProject()}
              className="shrink-0 rounded-xl bg-accent px-2.5 py-1 text-[11px] font-medium text-accent-fg hover:bg-accent-hover"
            >
              添加
            </button>
          </div>
        )}
      </div>

      {/* 统一可折叠项目树（支持每个项目折叠展开 & 直接在项目下新建会话） */}
      <div className="flex-1 overflow-y-auto px-2.5 pt-2 pb-3">
        {projectGroups.length === 0 ? (
          <div className="px-2 py-8 text-center text-xs text-subtle">
            {connState === "connected"
              ? showArchived
                ? "没有已归档的会话"
                : "暂无项目与会话，点击右上角添加目录或新建会话"
              : "连接环境后自动加载项目与历史会话"}
          </div>
        ) : (
          <div className="space-y-2">
            {projectGroups.map((group) => {
              const collapsed = isProjectCollapsed(group.cwd);
              const isSelectedProj = selectedProjectPath === group.cwd;
              return (
                <div key={group.cwd} className="space-y-0.5">
                  {/* 可折叠项目标题行 + 直接在此项目下新建会话按钮 */}
                  <div
                    className={`group flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-[13px] transition-colors ${
                      isSelectedProj
                        ? "text-foreground hover:bg-surface-hover/60"
                        : "text-muted hover:bg-surface-hover/60 hover:text-foreground"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        toggleProjectCollapse(group.cwd);
                        onSelectProject(group.cwd);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      title={`${group.cwd}（点击折叠/展开）`}
                    >
                      {collapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-subtle" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-subtle" />
                      )}
                      {collapsed ? (
                        <Folder className="h-3.5 w-3.5 shrink-0 text-muted" />
                      ) : (
                        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted" />
                      )}
                      <span className="truncate text-[12.5px] font-semibold text-foreground">
                        {group.name}
                      </span>
                      {group.pathHint && (
                        <span className="shrink-0 rounded bg-surface-elevated px-1 py-0.2 font-mono text-[9.5px] text-subtle">
                          {group.pathHint}
                        </span>
                      )}
                      <span className="shrink-0 text-[11px] font-normal tabular-nums text-subtle">
                        {group.threads.length}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {group.project && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onTogglePinProject(group.project!);
                          }}
                          className={`rounded-lg p-1 transition-opacity ${
                            group.pinned
                              ? "text-warning opacity-100"
                              : "text-subtle opacity-0 hover:bg-surface hover:text-foreground group-hover:opacity-100"
                          }`}
                          title={group.pinned ? "取消收藏项目" : "收藏置顶项目"}
                        >
                          <Star className={`h-3 w-3 ${group.pinned ? "fill-current" : ""}`} />
                        </button>
                      )}
                      {group.cwd !== "未指定目录" && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onRemoveProject(group.cwd);
                          }}
                          className="rounded-lg p-1 text-subtle opacity-0 transition-opacity hover:bg-surface hover:text-danger group-hover:opacity-100"
                          title="从侧栏移除项目"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={connState !== "connected"}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (collapsed) toggleProjectCollapse(group.cwd);
                          onNewThread(group.cwd);
                        }}
                        className="rounded-lg p-1 text-subtle transition-all hover:bg-surface hover:text-accent disabled:opacity-30"
                        title={`在 ${group.name} 下新建会话`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* 项目下的会话列表（折叠时隐藏） */}
                  {!collapsed && (
                    <div className="ml-4 space-y-0.5">
                      {group.threads.length === 0 ? (
                        <button
                          type="button"
                          disabled={connState !== "connected"}
                          onClick={() => onNewThread(group.cwd)}
                          className="w-full rounded-xl px-2.5 py-1.5 text-left text-[11px] text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
                        >
                          + 在此项目开启首个会话
                        </button>
                      ) : (
                        group.threads.map((t) => {
                          const active = envState?.activeThreadId === t.id;
                          const meta = threadMeta[t.id];
                          const statusType =
                            typeof t.status === "string" ? t.status : t.status?.type;
                          const isRunning = statusType === "active";
                          const waitingApproval = pendingByThread.has(t.id);
                          const title = deriveThreadTitle(t.name, t.preview);

                          if (renamingId === t.id) {
                            return (
                              <div key={t.id} className="flex items-center gap-1 px-1 py-1">
                                <input
                                  type="text"
                                  autoFocus
                                  value={renameDraft}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" && renameDraft.trim()) {
                                      void onRenameThread(t.id, renameDraft.trim());
                                      setRenamingId(null);
                                    } else if (e.key === "Escape") {
                                      setRenamingId(null);
                                    }
                                  }}
                                  onBlur={() => setRenamingId(null)}
                                  className="min-w-0 flex-1 rounded-xl border border-accent bg-surface px-2 py-1 text-xs text-foreground outline-none"
                                />
                              </div>
                            );
                          }

                          return (
                            <div
                              key={t.id}
                              className={`group flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] transition-all ${
                                active
                                  ? "bg-surface font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.05)] ring-1 ring-inset ring-black/[0.06] dark:bg-white/[0.10] dark:ring-white/[0.12]"
                                  : "text-foreground/78 hover:bg-surface/70 hover:text-foreground"
                              }`}
                            >
                              <button
                                type="button"
                                title={[title, t.gitInfo?.branch].filter(Boolean).join(" · ")}
                                aria-current={active ? "page" : undefined}
                                onClick={() => onSelectThread(t.id)}
                                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                              >
                                {waitingApproval ? (
                                  <AlertTriangle
                                    className="h-3.5 w-3.5 shrink-0 text-warning"
                                    aria-label="等待审批"
                                  />
                                ) : isRunning ? (
                                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
                                ) : meta?.unreadCompleted ? (
                                  <span
                                    className="h-2 w-2 shrink-0 rounded-full bg-accent"
                                    title="后台任务已完成"
                                  />
                                ) : meta?.pinned ? (
                                  <Pin className="h-3 w-3 shrink-0 text-subtle" />
                                ) : null}
                                {t.forkedFromId && <GitFork className="size-3.5 shrink-0 text-subtle" aria-label="会话分支" />}
                                <span className="min-w-0 flex-1 truncate">{title}</span>
                                <span className="shrink-0 text-[11px] font-normal text-subtle group-focus-within:hidden group-hover:hidden">
                                  {formatRelativeTime(t.updatedAt)}
                                </span>
                              </button>

                              <div className="hidden shrink-0 items-center gap-0.5 group-focus-within:flex group-hover:flex">
                                {onMoveThread && !isRunning && !waitingApproval && (
                                  <MoveThreadButton thread={t} projects={projects.filter((p) => !hiddenProjectPaths.includes(p.path))}
                                    onMove={async (id, path) => {
                                      await onMoveThread(id, path);
                                      if (isProjectCollapsed(path)) toggleProjectCollapse(path);
                                    }} />
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenamingId(t.id);
                                    setRenameDraft(title);
                                  }}
                                  className="rounded-lg p-1 text-subtle hover:bg-surface hover:text-foreground"
                                  title="重命名"
                                >
                                  <Edit3 className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void onTogglePinThread(t.id)}
                                  className={`rounded-lg p-1 hover:bg-surface ${
                                    meta?.pinned ? "text-accent" : "text-subtle hover:text-foreground"
                                  }`}
                                  title={meta?.pinned ? "取消置顶" : "置顶会话"}
                                >
                                  <Pin className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void onArchiveThread(t.id, !showArchived)}
                                  className="rounded-lg p-1 text-subtle hover:bg-surface hover:text-foreground"
                                  title={showArchived ? "取消归档" : "归档会话"}
                                >
                                  <Archive className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
