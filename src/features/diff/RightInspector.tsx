import React, { useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileDiff,
  Folder,
  Gauge,
  GitBranch,
  MessageSquareText,
  Plug,
  RefreshCw,
  Search,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import { codexService, isTauriRuntime } from "@/services/codexService";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { RichFilePreview } from "@/components/RichFilePreview";
import { SideChatPanel, type SideChatQuote } from "@/features/chat/SideChatPanel";
import { DiffPanel } from "./DiffPanel";
import { InteractiveTerminal } from "@/features/terminal/InteractiveTerminal";
import { formatNumberCompact, formatResetTime } from "@/i18n/zhCN";
import type {
  AccountPayload,
  EnvProfile,
  GitWorkspaceSnapshot,
  McpServerStatusItem,
  RateLimitsPayload,
  RightPanelTab,
  SkillMetadataItem,
  ThreadTokenUsage,
  TurnRecord,
} from "@/types/codex";

interface RightInspectorProps {
  envId: string | null;
  profile?: EnvProfile | null;
  cwd: string | null;
  connected: boolean;
  activeTab: RightPanelTab;
  onTabChange: (tab: RightPanelTab) => void;
  onClose: () => void;
  // Side Chat
  mainThreadId?: string | null;
  sideThreadId?: string | null;
  sideTurns?: TurnRecord[];
  sideQuotes?: SideChatQuote[];
  sideInheritContext?: boolean;
  onSideInheritContextChange?: (next: boolean) => void;
  onRemoveSideQuote?: (id: number) => void;
  onClearAllSideQuotes?: () => void;
  onSendSideMessage?: (text: string) => Promise<void>;
  onInterruptSideChat?: () => Promise<void>;
  onNewSideChat?: () => void;
  onPromoteSideChat?: () => void;
  // Diff
  turnDiffText: string;
  sessionDiffText?: string;
  sessionModifiedPaths: string[];
  preferredDiffFilePath?: string | null;
  scopedDiffLabel?: string | null;
  onClearScopedDiff?: () => void;
  gitSnapshot: GitWorkspaceSnapshot | null;
  onRefreshGit: () => void;
  // File preview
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
  onOpenFile: (targetPath: string) => Promise<void>;
  onOpenFileInSystem?: (targetPath: string) => Promise<void>;
  // Context & Usage
  account: AccountPayload | null;
  rateLimits: RateLimitsPayload | null;
  tokenUsage: ThreadTokenUsage | null;
  config: Record<string, unknown> | null;
  onRefreshRateLimits: () => void;
  // MCP & Skills
  mcpServers: McpServerStatusItem[];
  skills: SkillMetadataItem[];
  onRefreshMcpAndSkills: () => void;
}

interface DirNode {
  path: string;
  name: string;
  isDirectory: boolean;
}

export const RightInspector: React.FC<RightInspectorProps> = ({
  envId,
  profile = null,
  cwd,
  connected,
  activeTab,
  onTabChange,
  onClose,
  mainThreadId = null,
  sideThreadId = null,
  sideTurns = [],
  sideQuotes = [],
  sideInheritContext = true,
  onSideInheritContextChange,
  onRemoveSideQuote,
  onClearAllSideQuotes,
  onSendSideMessage,
  onInterruptSideChat,
  onNewSideChat,
  onPromoteSideChat,
  turnDiffText,
  sessionDiffText = "",
  sessionModifiedPaths,
  preferredDiffFilePath = null,
  scopedDiffLabel = null,
  onClearScopedDiff,
  gitSnapshot,
  onRefreshGit,
  previewFile,
  onOpenFile,
  onOpenFileInSystem,
  account,
  rateLimits,
  tokenUsage,
  config,
  onRefreshRateLimits,
  mcpServers,
  skills,
  onRefreshMcpAndSkills,
}) => {
  // 文件树状态
  const [dirEntries, setDirEntries] = useState<Record<string, DirNode[]>>({});
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [fileSearch, setFileSearch] = useState("");
  const [searchResults, setSearchResults] = useState<Array<{ path: string; fileName: string }>>([]);

  // MCP 展开状态
  const [expandedMcp, setExpandedMcp] = useState<Record<string, boolean>>({});

  const loadDirectory = async (dirPath: string) => {
    if (!envId || !cwd || !connected || !isTauriRuntime()) return;
    try {
      const res = await codexService.workspaceReadDir(envId, cwd, dirPath);
      const entries: DirNode[] = (res.entries ?? [])
        .filter((e) => !e.fileName.startsWith(".git"))
        .map((e) => ({
          name: e.fileName,
          path: `${dirPath.replace(/\/$/, "")}/${e.fileName}`,
          isDirectory: e.isDirectory,
        }))
        .sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
      setDirEntries((prev) => ({ ...prev, [dirPath]: entries }));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (activeTab === "files" && cwd && connected) {
      void loadDirectory(cwd);
      setExpandedDirs((prev) => ({ ...prev, [cwd]: true }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, cwd, connected, envId]);

  useEffect(() => {
    if (!fileSearch.trim() || !envId || !cwd || !connected || !isTauriRuntime()) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await codexService.workspaceFuzzySearch(envId, cwd, fileSearch.trim());
        setSearchResults(
          (res.files ?? []).slice(0, 30).map((f) => ({
            path: f.path,
            fileName: f.file_name || f.path.split("/").pop() || f.path,
          }))
        );
      } catch {
        setSearchResults([]);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [fileSearch, envId, cwd, connected]);

  const toggleDir = (dirPath: string) => {
    const next = !expandedDirs[dirPath];
    setExpandedDirs((prev) => ({ ...prev, [dirPath]: next }));
    if (next && !dirEntries[dirPath]) {
      void loadDirectory(dirPath);
    }
  };

  const renderTree = (dirPath: string, depth = 0): React.ReactNode => {
    const list = dirEntries[dirPath] ?? [];
    return list.map((node) => (
      <div key={node.path} className="px-1.5">
        <button
          type="button"
          onClick={() => (node.isDirectory ? toggleDir(node.path) : void onOpenFile(node.path))}
          style={{ paddingLeft: `${depth * 14 + 8}px` }}
          className={`flex w-full items-center gap-1.5 rounded-md py-[5px] pr-2 text-left text-[12.5px] transition-all ${
            previewFile?.path === node.path
              ? "bg-surface font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.05)] ring-1 ring-inset ring-black/[0.06] dark:bg-white/[0.10] dark:ring-white/[0.12]"
              : "text-foreground/85 hover:bg-surface/70 hover:text-foreground"
          }`}
        >
          {node.isDirectory ? (
            expandedDirs[node.path] ? (
              <ChevronDown className="h-3 w-3 shrink-0 text-subtle" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0 text-subtle" />
            )
          ) : (
            <span className="w-3 shrink-0" />
          )}
          <FileTypeIcon
            path={node.name}
            isDirectory={node.isDirectory}
            open={Boolean(expandedDirs[node.path])}
            className="h-4 w-4 shrink-0"
          />
          <span className="truncate">{node.name}</span>
        </button>
        {node.isDirectory && expandedDirs[node.path] && renderTree(node.path, depth + 1)}
      </div>
    ));
  };

  const tabs: Array<{ id: RightPanelTab; label: string; icon: React.ReactNode }> = [
    { id: "sidechat", label: "侧边", icon: <MessageSquareText className="h-3.5 w-3.5" /> },
    { id: "diff", label: "变更", icon: <FileDiff className="h-3.5 w-3.5" /> },
    { id: "files", label: "文件", icon: <Folder className="h-3.5 w-3.5" /> },
    { id: "git", label: "Git", icon: <GitBranch className="h-3.5 w-3.5" /> },
    { id: "context", label: "上下文", icon: <Gauge className="h-3.5 w-3.5" /> },
    { id: "mcp", label: "生态", icon: <Plug className="h-3.5 w-3.5" /> },
    { id: "terminal", label: "终端", icon: <Terminal className="h-3.5 w-3.5" /> },
  ];

  return (
    <aside className="flex h-full flex-col border-l border-border/75 bg-sidebar">
      {/* 顶部标签栏 */}
      <div className="@container flex h-12 shrink-0 items-center justify-between gap-1 border-b border-border/70 px-2.5">
        <div className="flex min-w-0 flex-1 items-center justify-between gap-0.5 overflow-x-auto py-1">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              aria-pressed={activeTab === tab.id}
              title={tab.label}
              aria-label={tab.label}
              className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[12px] transition-all ${
                activeTab === tab.id
                  ? "bg-surface font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.05)] ring-1 ring-inset ring-black/[0.06] dark:bg-white/[0.10] dark:ring-white/[0.12]"
                  : "text-muted hover:bg-surface/70 hover:text-foreground"
              }`}
            >
              {tab.icon}
              <span className={activeTab === tab.id ? "" : "hidden @[490px]:inline"}>{tab.label}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
          title="收起右侧面板"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 标签内容区 */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {activeTab === "sidechat" && (
          <SideChatPanel
            profile={profile}
            connected={connected}
            mainThreadId={mainThreadId}
            sideThreadId={sideThreadId}
            turns={sideTurns}
            quotes={sideQuotes}
            inheritContext={sideInheritContext}
            onInheritContextChange={(next) => onSideInheritContextChange?.(next)}
            onRemoveQuote={(id) => onRemoveSideQuote?.(id)}
            onClearAllQuotes={() => onClearAllSideQuotes?.()}
            onSend={(text) => (onSendSideMessage ? onSendSideMessage(text) : Promise.resolve())}
            onInterrupt={() =>
              onInterruptSideChat ? onInterruptSideChat() : Promise.resolve()
            }
            onNewSideChat={() => onNewSideChat?.()}
            onPromoteToMain={() => onPromoteSideChat?.()}
            onOpenFile={(targetPath) => void onOpenFile(targetPath)}
          />
        )}

        {activeTab === "diff" && (
          <div data-selection-quote-zone="代码变更" className="h-full">
            <DiffPanel
              turnDiffText={turnDiffText}
              sessionDiffText={sessionDiffText}
              sessionModifiedPaths={sessionModifiedPaths}
              workspaceGitDiffText={gitSnapshot?.unifiedDiff ?? ""}
              cwd={cwd}
              threadId={mainThreadId}
              preferredFilePath={preferredDiffFilePath}
              scopedTurnLabel={scopedDiffLabel}
              onClearScopedTurn={onClearScopedDiff}
              onRefreshGit={onRefreshGit}
              onOpenOriginalFile={(rel) => {
                if (!cwd) return;
                const cwdNoLead = cwd.replace(/^\/+/, "").replace(/\/+$/, "");
                const full = rel.startsWith("/")
                  ? rel
                  : rel.startsWith(`${cwdNoLead}/`) || rel === cwdNoLead
                    ? `/${rel}`
                    : `${cwd.replace(/\/$/, "")}/${rel}`;
                void onOpenFile(full);
              }}
            />
          </div>
        )}

        {activeTab === "files" && (
          <div data-selection-quote-zone="文件预览" className="flex h-full flex-col">
            <div className="border-b border-border/75 p-2.5">
              <div className="flex h-8 items-center gap-1.5 rounded-lg border border-border/85 bg-surface px-2.5 shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition-colors focus-within:border-accent/55 focus-within:ring-2 focus-within:ring-accent/12">
                <Search className="h-3.5 w-3.5 shrink-0 text-subtle" />
                <input
                  type="text"
                  value={fileSearch}
                  onChange={(e) => setFileSearch(e.target.value)}
                  placeholder="模糊搜索工作区文件..."
                  className="w-full bg-transparent text-[12px] text-foreground placeholder:text-subtle outline-none"
                />
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="max-h-56 shrink-0 overflow-y-auto border-b border-border/75 py-1.5">
                {!cwd ? (
                  <div className="p-3 text-xs text-subtle">请先选择工作目录</div>
                ) : fileSearch.trim() ? (
                  searchResults.length === 0 ? (
                    <div className="p-3 text-xs text-subtle">未找到匹配文件</div>
                  ) : (
                    searchResults.map((f) => (
                      <button
                        key={f.path}
                        type="button"
                        onClick={() => void onOpenFile(f.path)}
                        className="mx-1.5 flex w-[calc(100%-12px)] items-center gap-1.5 rounded-md px-2.5 py-[5px] text-left text-[12.5px] text-foreground/85 transition-colors hover:bg-surface/70 hover:text-foreground"
                      >
                        <FileTypeIcon path={f.path} className="h-4 w-4 shrink-0" />
                        <span className="truncate">{f.path}</span>
                      </button>
                    ))
                  )
                ) : (
                  renderTree(cwd)
                )}
              </div>
              <div className="flex min-h-0 flex-1 flex-col">
                {previewFile ? (
                  <RichFilePreview
                    file={previewFile}
                    cwd={cwd}
                    onOpenFile={(p) => void onOpenFile(p)}
                    onOpenFileInSystem={
                      onOpenFileInSystem ? (p) => void onOpenFileInSystem(p) : undefined
                    }
                  />
                ) : (
                  <div className="flex flex-1 items-center justify-center text-xs text-subtle">
                    点击对话中的文件链接或上方目录即可安全预览文件内容
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === "git" && (
          <div className="h-full space-y-4 overflow-y-auto p-3 text-xs">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-foreground">Git 工作区状态</div>
              <button
                type="button"
                onClick={onRefreshGit}
                className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] text-muted hover:bg-surface-hover hover:text-foreground"
              >
                <RefreshCw className="h-3 w-3" />
                刷新
              </button>
            </div>

            {!gitSnapshot || !gitSnapshot.isGitRepo ? (
              <div className="rounded border border-border bg-surface-elevated p-3 text-subtle">
                当前目录不是 Git 仓库或尚未连接环境。
              </div>
            ) : (
              <>
                <div className="space-y-1.5 rounded border border-border p-2.5">
                  <div className="text-[11px] text-subtle">当前分支</div>
                  <div className="flex items-center gap-1.5 font-mono text-sm font-semibold text-foreground">
                    <GitBranch className="h-4 w-4 text-accent" />
                    <span>{gitSnapshot.branch}</span>
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 font-medium text-muted">
                    本地分支 ({gitSnapshot.branches.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {gitSnapshot.branches.map((b) => (
                      <span
                        key={b}
                        className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                          b === gitSnapshot.branch
                            ? "border-accent bg-accent-subtle text-accent"
                            : "border-border bg-surface-elevated text-foreground"
                        }`}
                      >
                        {b}
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 font-medium text-muted">
                    Worktree ({gitSnapshot.worktrees.length})
                  </div>
                  <div className="space-y-1.5">
                    {gitSnapshot.worktrees.map((wt) => (
                      <div
                        key={wt.path}
                        className="rounded border border-border bg-surface-elevated/60 p-2 font-mono text-[11px]"
                      >
                        <div className="truncate font-medium text-foreground">{wt.path}</div>
                        <div className="text-subtle">
                          {wt.branch ?? "detached"} · {wt.head}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 font-medium text-muted">
                    变更文件 ({gitSnapshot.files.length})
                  </div>
                  {gitSnapshot.files.length === 0 ? (
                    <div className="text-subtle">工作区干净</div>
                  ) : (
                    <div className="space-y-1">
                      {gitSnapshot.files.map((f) => (
                        <div
                          key={f.path}
                          className="flex items-center justify-between gap-2 rounded bg-surface-elevated/50 px-2 py-1 font-mono text-[11px]"
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <FileTypeIcon path={f.path} className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate text-foreground">{f.path}</span>
                          </span>
                          <span className="shrink-0 text-muted">{f.statusLabel}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === "context" && (
          <div className="h-full space-y-4 overflow-y-auto p-3 text-xs">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-foreground">上下文与账号额度</div>
              <button
                type="button"
                onClick={onRefreshRateLimits}
                className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] text-muted hover:bg-surface-hover"
              >
                <RefreshCw className="h-3 w-3" />
                刷新
              </button>
            </div>

            <div className="space-y-1.5 rounded border border-border p-2.5">
              <div className="text-[11px] text-subtle">当前账号（官方协议只读）</div>
              <div className="font-medium text-foreground">
                {account?.account?.emailMasked || "未登录或协议未返回"}
              </div>
              <div className="text-[11px] text-muted">
                套餐：{account?.account?.planType ?? "--"} · 工作空间：
                {account?.account?.workspaceName ?? "--"}
              </div>
            </div>

            {rateLimits?.rateLimits && (
              <div className="space-y-2 rounded border border-border p-2.5">
                <div className="font-medium text-foreground">订阅额度窗口</div>
                {rateLimits.rateLimits.primary && (
                  <div>
                    <div className="flex justify-between">
                      <span className="text-muted">5 小时额度</span>
                      <span className="font-mono">
                        剩余 {Math.max(0, 100 - rateLimits.rateLimits.primary.usedPercent)}%
                      </span>
                    </div>
                    <div className="text-[11px] text-subtle">
                      重置：{formatResetTime(rateLimits.rateLimits.primary.resetsAt)}
                    </div>
                  </div>
                )}
                {rateLimits.rateLimits.secondary && (
                  <div>
                    <div className="flex justify-between">
                      <span className="text-muted">每周额度</span>
                      <span className="font-mono">
                        剩余 {Math.max(0, 100 - rateLimits.rateLimits.secondary.usedPercent)}%
                      </span>
                    </div>
                    <div className="text-[11px] text-subtle">
                      重置：{formatResetTime(rateLimits.rateLimits.secondary.resetsAt)}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5 rounded border border-border p-2.5">
              <div className="font-medium text-foreground">当前会话 Token 明细</div>
              {tokenUsage ? (
                <div className="grid grid-cols-2 gap-1 font-mono text-[11px]">
                  <span className="text-subtle">上下文上限</span>
                  <span className="text-right">
                    {formatNumberCompact(tokenUsage.modelContextWindow)}
                  </span>
                  <span className="text-subtle">最近单轮总计</span>
                  <span className="text-right">
                    {formatNumberCompact(tokenUsage.last.totalTokens)}
                  </span>
                  <span className="text-subtle">累计输入</span>
                  <span className="text-right">
                    {formatNumberCompact(tokenUsage.total.inputTokens)}
                  </span>
                  <span className="text-subtle">累计缓存命中</span>
                  <span className="text-right">
                    {formatNumberCompact(tokenUsage.total.cachedInputTokens)}
                  </span>
                  <span className="text-subtle">累计输出</span>
                  <span className="text-right">
                    {formatNumberCompact(tokenUsage.total.outputTokens)}
                  </span>
                </div>
              ) : (
                <div className="text-subtle">暂无 Token 统计</div>
              )}
            </div>

            {config && (
              <div className="space-y-1.5">
                <div className="font-medium text-muted">Codex 生效配置（只读摘要）</div>
                <pre className="max-h-56 overflow-auto rounded border border-border bg-surface-elevated p-2 font-mono text-[11px] text-muted">
                  {JSON.stringify(
                    {
                      model: config.model,
                      model_provider: config.model_provider,
                      approval_policy: config.approval_policy,
                      sandbox_mode: config.sandbox_mode,
                      model_reasoning_effort: config.model_reasoning_effort,
                      service_tier: config.service_tier,
                    },
                    null,
                    2
                  )}
                </pre>
              </div>
            )}
          </div>
        )}

        {activeTab === "mcp" && (
          <div className="h-full space-y-4 overflow-y-auto p-3 text-xs">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-foreground">MCP 服务与 Skills</div>
              <button
                type="button"
                onClick={onRefreshMcpAndSkills}
                className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] text-muted hover:bg-surface-hover"
              >
                <RefreshCw className="h-3 w-3" />
                刷新
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="font-medium text-muted">MCP 服务 ({mcpServers.length})</div>
              {mcpServers.length === 0 ? (
                <div className="text-subtle">当前环境未配置或未加载 MCP 服务</div>
              ) : (
                mcpServers.map((m) => {
                  const toolNames = Object.keys(m.tools ?? {});
                  const open = Boolean(expandedMcp[m.name]);
                  return (
                    <div key={m.name} className="rounded border border-border bg-surface-elevated/50">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedMcp((prev) => ({ ...prev, [m.name]: !prev[m.name] }))
                        }
                        className="flex w-full items-center justify-between px-2.5 py-1.5 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <Plug className="h-3.5 w-3.5 text-accent" />
                          <span className="font-medium text-foreground">{m.name}</span>
                        </div>
                        <span className="font-mono text-[11px] text-subtle">
                          {toolNames.length} 工具 · {m.authStatus}
                        </span>
                      </button>
                      {open && toolNames.length > 0 && (
                        <div className="max-h-36 overflow-y-auto border-t border-border px-2.5 py-1.5 font-mono text-[11px] text-muted">
                          {toolNames.map((tn) => (
                            <div key={tn} className="truncate py-0.5">
                              • {tn}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="space-y-1.5">
              <div className="font-medium text-muted">Skills ({skills.length})</div>
              {skills.length === 0 ? (
                <div className="text-subtle">暂无可用 Skills</div>
              ) : (
                <div className="space-y-1">
                  {skills.map((sk, idx) => (
                    <div
                      key={`${sk.name}-${idx}`}
                      className="rounded border border-border bg-surface-elevated/40 px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-1.5 font-medium text-foreground">
                        <Sparkles className="h-3 w-3 text-accent" />
                        <span>{sk.name}</span>
                      </div>
                      {sk.description && (
                        <div className="mt-0.5 line-clamp-2 text-[11px] text-subtle">
                          {sk.description}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === "terminal" && <InteractiveTerminal envId={envId} cwd={cwd} />}
      </div>
    </aside>
  );
};
