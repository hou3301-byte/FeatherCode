import * as Popover from "@radix-ui/react-popover";
import { activityTime } from "./threadList";
import { MoveThreadButton } from "@/features/sessions/MoveThreadButton";
import { ProjectFold } from "@/features/sessions/ProjectFold";
import { AgentIcon } from "@/components/AgentIcon";
import React, { useMemo, useState } from "react";
import {
  Archive,
  ChevronRight,
  Folder,
  FolderPlus,
  GitFork,
  LogOut,
  Moon,
  MoreHorizontal,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  Sun,
  X,
} from "lucide-react";
import { deriveThreadTitle } from "@/i18n/zhCN";
import type {
  EnvConnectionSnapshot,
  EnvProfile,
  ThreadSummary,
  WorkspaceProject,
} from "@/types/codex";

interface MobileDrawerProps {
  open: boolean;
  onClose: () => void;
  profiles: EnvProfile[];
  snapshots: Record<string, EnvConnectionSnapshot>;
  projectsByEnv: Record<string, WorkspaceProject[]>;
  activeEnvId: string | null;
  threads: ThreadSummary[];
  activeThreadId: string | null;
  loadingThreads: boolean;
  isDark: boolean;
  wsConnected: boolean;
  onToggleTheme: () => void;
  onSelectEnv: (envId: string) => void;
  onConnectEnv: (envId: string) => void;
  onDisconnectEnv?: (envId: string) => void;
  onMoveThread?: (threadId: string, cwd: string) => Promise<void>;
  onRenameThread?: (thread: ThreadSummary) => void;
  onArchiveThread?: (thread: ThreadSummary) => void;
  onSelectThread: (threadId: string) => void;
  onChooseProject: () => void;
  onNewThread: (cwd?: string | null) => void;
  onRefresh: () => void;
  onLogout: () => void;
}

function folderBasename(path: string): string {
  const cleaned = path.replace(/\/+$/, "");
  if (!cleaned) return "未分组";
  const parts = cleaned.split("/");
  return parts[parts.length - 1] || cleaned;
}

export const MobileDrawer: React.FC<MobileDrawerProps> = ({
  open,
  onClose,
  profiles,
  snapshots,
  projectsByEnv,
  activeEnvId,
  threads,
  activeThreadId,
  loadingThreads,
  isDark,
  wsConnected,
  onToggleTheme,
  onSelectEnv,
  onConnectEnv,
  onDisconnectEnv,
  onMoveThread,
  onRenameThread,
  onArchiveThread,
  onSelectThread,
  onChooseProject,
  onNewThread,
  onRefresh,
  onLogout,
}) => {
  const [query, setQuery] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const activePath = threads.find((t) => t.id === activeThreadId)?.cwd;
  React.useEffect(() => {
    setQuery("");
    const path = activePath;
    if (path) setCollapsedGroups((prev) => ({ ...prev, [path.replace(/\/+$/, "") || "/"]: false }));
  }, [activeThreadId, activeEnvId, activePath]);

  const activeSnap = activeEnvId ? snapshots[activeEnvId] : undefined;
  const isConnected = activeSnap?.state === "connected";

  const grouped = useMemo(() => {
    const normalizePath = (p: string) => {
      const trimmed = p.trim();
      return trimmed.length > 1 ? trimmed.replace(/\/+$/, "") : trimmed;
    };

    const q = query.trim().toLowerCase();
    const filtered = (
      q
        ? threads.filter(
            (t) =>
              deriveThreadTitle(t.name, t.preview).toLowerCase().includes(q) ||
              (t.cwd || "").toLowerCase().includes(q)
          )
        : [...threads]
    ).sort(
      (a, b) =>
        activityTime(b.updatedAt || b.createdAt) - activityTime(a.updatedAt || a.createdAt)
    );

    const map = new Map<
      string,
      { items: ThreadSummary[]; latestThreadTs: number; fallbackTs: number }
    >();
    const knownProjects = activeEnvId ? projectsByEnv[activeEnvId] ?? [] : [];
    for (const p of knownProjects) {
      const norm = normalizePath(p.path);
      if (!q || p.name.toLowerCase().includes(q) || norm.toLowerCase().includes(q)) {
        if (!map.has(norm)) {
          map.set(norm, {
            items: [],
            latestThreadTs: 0,
            fallbackTs: activityTime(p.lastOpenedAt),
          });
        }
      }
    }
    for (const t of filtered) {
      const key = t.cwd ? normalizePath(t.cwd) : "__other__";
      const entry = map.get(key) ?? { items: [], latestThreadTs: 0, fallbackTs: 0 };
      entry.items.push(t);
      const ts = activityTime(t.updatedAt || t.createdAt);
      if (ts > entry.latestThreadTs) entry.latestThreadTs = ts;
      map.set(key, entry);
    }

    return Array.from(map.entries())
      .map(([path, entry]) => ({
        path,
        label: path === "__other__" ? "其他会话" : folderBasename(path),
        items: entry.items,
        latestThreadTs: entry.latestThreadTs,
        fallbackTs: entry.fallbackTs,
      }))
      .sort((a, b) => {
        if (b.latestThreadTs !== a.latestThreadTs) return b.latestThreadTs - a.latestThreadTs;
        return b.fallbackTs - a.fallbackTs;
      });
  }, [threads, query, activeEnvId, projectsByEnv]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex">
      {/* 背景遮罩 */}
      <div
        className="fc-scrim-in fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* 左侧滑出面板 */}
      <aside
        className="fc-drawer-in relative z-10 flex h-full w-[84vw] max-w-[330px] flex-col border-r border-border bg-sidebar shadow-2xl"
        style={{
          paddingTop: "env(safe-area-inset-top)",
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2.5">
            <img src="./assets/logo.png" alt="FeatherCode" className="h-6 w-6 rounded-md" />
            <span className="text-sm font-semibold text-foreground">FeatherCode</span>
            <span
              className={`h-2 w-2 rounded-full ${wsConnected ? "bg-success" : "bg-warning"}`}
              title={wsConnected ? "实时连接正常" : "重连中"}
            />
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onToggleTheme}
              className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
              aria-label="切换主题"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
              aria-label="关闭侧栏"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 环境切换卡片网格（整齐两列，避免不规则胶囊折行） */}
        <div className="border-b border-border/80 px-3 py-3">
          <div className="mb-2 flex items-center justify-between px-0.5">
            <span className="text-[11px] font-semibold tracking-wide text-subtle">工作环境</span>
            <div className="flex items-center gap-1">
              {activeEnvId && isConnected && onDisconnectEnv && (
                <button
                  type="button"
                  onClick={() => onDisconnectEnv(activeEnvId)}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted active:bg-surface-hover hover:text-danger"
                >
                  <PlugZap className="h-3 w-3" />
                  断开
                </button>
              )}
              <button
                type="button"
                onClick={onRefresh}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted active:bg-surface-hover hover:text-foreground"
              >
                <RefreshCw className={`h-3 w-3 ${loadingThreads ? "animate-spin" : ""}`} />
                刷新
              </button>
            </div>
          </div>
          <div className={`grid gap-2 ${profiles.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
            {profiles.map((p) => {
              const selected = p.id === activeEnvId;
              const online = snapshots[p.id]?.state === "connected";
              const isAgy = p.agentKind === "agy";
              const kindLabel = p.agentKind === "acp" ? "ACP" : isAgy ? "AGY" : "Codex";
              const displayName =
                p.name.replace(/\s*[（(]\s*(?:codex|agy|acp)\s*[)）]\s*$/i, "").trim() || p.name;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onSelectEnv(p.id)}
                  className={`flex min-w-0 flex-col gap-1 rounded-xl border px-2.5 py-2 text-left transition-all active:scale-[0.98] ${
                    selected
                      ? isAgy
                        ? "border-accent/45 bg-surface text-foreground shadow-2xs ring-1 ring-accent/15"
                        : "border-codex/45 bg-surface text-foreground shadow-2xs ring-1 ring-codex/15"
                      : "border-border/70 bg-background/55 text-muted hover:bg-surface/80"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <AgentIcon
                      kind={p.agentKind}
                      className={`size-4 shrink-0 ${isAgy ? "text-accent" : "text-codex"}`}
                    />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">
                      {displayName}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 pl-0.5 text-[10.5px] text-subtle">
                    <span
                      className={`size-1.5 shrink-0 rounded-full ${
                        online ? "bg-success" : "bg-subtle/40"
                      }`}
                    />
                    <span className="truncate">
                      {kindLabel} · {online ? "已连接" : "未连接"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {activeEnvId && !isConnected && (
            <button
              type="button"
              onClick={() => onConnectEnv(activeEnvId)}
              className="mt-2.5 w-full rounded-xl bg-accent py-2 text-xs font-semibold text-accent-fg active:opacity-85"
            >
              连接当前环境
            </button>
          )}
        </div>

        {/* 搜索与新建 */}
        <div className="flex items-center gap-2 px-3 pt-2.5 pb-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索项目或会话…"
              className="h-9 w-full rounded-xl border border-border bg-surface pr-3 pl-8 text-xs text-foreground outline-none focus:border-accent"
            />
          </div>
          <button
            type="button"
            disabled={!isConnected}
            onClick={() => {
              onNewThread(null);
              onClose();
            }}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-foreground text-background active:opacity-85 disabled:opacity-40"
            title="新建会话"
            aria-label="新建会话"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center justify-between px-3.5 pt-1 pb-1.5">
          <span className="text-[11px] font-semibold tracking-wide text-subtle">项目与会话</span>
          {isConnected && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onChooseProject();
              }}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted active:bg-surface-hover hover:text-foreground"
            >
              <FolderPlus className="size-3.5" />
              添加项目
            </button>
          )}
        </div>

        {/* 按项目分组的可折叠会话树 */}
        <div className="flex-1 overflow-y-auto px-2.5 pb-4">
          {grouped.length === 0 ? (
            <div className="py-12 text-center text-xs text-subtle">
              {isConnected ? "暂无会话，点击上方 + 新建任务" : "请先连接当前环境"}
            </div>
          ) : (
            <div className="space-y-1.5">
              {grouped.map((g) => {
                const collapsed = !!collapsedGroups[g.path];
                const duplicate = grouped.some((other) => other.path !== g.path && other.label === g.label);
                return (
                  <ProjectFold key={g.path} open={!collapsed}>
                    <div className="flex items-center justify-between rounded-lg px-2 py-1.5 text-[13px] transition-colors hover:bg-surface-hover/70">
                      <button
                        type="button"
                        aria-expanded={!collapsed}
                        onClick={() =>
                          setCollapsedGroups((prev) => ({ ...prev, [g.path]: !prev[g.path] }))
                        }
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium text-muted"
                      >
                        <ChevronRight className="fc-folder-arrow h-3.5 w-3.5 shrink-0 text-subtle" />
                        <Folder className="h-3.5 w-3.5 shrink-0 text-subtle" />
                        <span className="min-w-0">
                          <span className="block truncate text-foreground">{g.label}</span>
                          {duplicate && <span className="block truncate text-[11px] font-normal text-subtle">{g.path}</span>}
                        </span>
                        <span className="text-[11px] text-subtle">{g.items.length}</span>
                      </button>
                      {g.path !== "__other__" && isConnected && (
                        <button
                          type="button"
                          onClick={() => {
                            onNewThread(g.path);
                            onClose();
                          }}
                          className="rounded p-1 text-subtle hover:bg-surface hover:text-foreground"
                          title={`在 ${g.label} 下新建会话`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="fc-folder overflow-hidden" inert={collapsed}>
                      <div className="min-h-0 space-y-0.5 pl-4">
                        {g.items.map((t) => {
                          const active = t.id === activeThreadId;
                          const running =
                            (typeof t.status === "object" && t.status?.type === "active") ||
                            t.status === "active";
                          return (
                            <div key={t.id} className="flex items-center">
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectThread(t.id);
                                  onClose();
                                }}
                                className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[14px] transition-colors ${
                                  active
                                    ? "bg-surface font-medium text-foreground shadow-2xs ring-1 ring-border/70"
                                    : "text-muted hover:bg-surface-hover/70 hover:text-foreground"
                                }`}
                              >
                                {t.forkedFromId && <GitFork className="size-4 shrink-0 text-subtle" aria-label="会话分支" />}
                                <span className="min-w-0 flex-1 truncate">
                                  {deriveThreadTitle(t.name, t.preview)}
                                </span>
                                {running && (
                                  <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-accent" />
                                )}
                              </button>
                              {activeEnvId && !running && onMoveThread && (
                                <MoveThreadButton mobile thread={t} projects={projectsByEnv[activeEnvId] ?? []} onMove={onMoveThread} />
                              )}
                              {isConnected && (onRenameThread || onArchiveThread) && (
                                <Popover.Root>
                                  <Popover.Trigger asChild>
                                    <button
                                      type="button"
                                      aria-label="更多会话操作"
                                      className="ml-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-subtle active:bg-surface-hover hover:text-foreground"
                                    >
                                      <MoreHorizontal className="size-3.5" />
                                    </button>
                                  </Popover.Trigger>
                                  <Popover.Portal>
                                    <Popover.Content
                                      side="left"
                                      align="center"
                                      sideOffset={4}
                                      collisionPadding={8}
                                      className="fc-popover-card z-[60] w-36 rounded-xl border border-border bg-surface p-1 text-xs text-foreground shadow-xl outline-none"
                                    >
                                      {onRenameThread && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            onClose();
                                            onRenameThread(t);
                                          }}
                                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left active:bg-surface-hover hover:bg-surface-hover"
                                        >
                                          <Pencil className="size-3.5 text-muted" />
                                          <span>重命名</span>
                                        </button>
                                      )}
                                      {onArchiveThread && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            onClose();
                                            onArchiveThread(t);
                                          }}
                                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-danger active:bg-danger/10 hover:bg-danger/10"
                                        >
                                          <Archive className="size-3.5" />
                                          <span>归档会话</span>
                                        </button>
                                      )}
                                    </Popover.Content>
                                  </Popover.Portal>
                                </Popover.Root>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </ProjectFold>
                );
              })}
            </div>
          )}
        </div>

        {/* 底部退出 */}
        <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-xs text-muted">
          <span className="truncate font-mono text-[11px] text-subtle">
            {activeSnap?.account?.account?.emailMasked ?? "已认证伴侣会话"}
          </span>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-muted hover:bg-danger/10 hover:text-danger"
          >
            <LogOut className="h-3.5 w-3.5" />
            退出
          </button>
        </div>
      </aside>
    </div>
  );
};
