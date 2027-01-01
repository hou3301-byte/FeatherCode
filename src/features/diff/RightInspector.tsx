import { InspectorSplit } from "./InspectorSplit";
import React, { useState } from "react";
import { FileContextMenu, type FileContextMenuState } from "@/components/FileContextMenu";
import {
  Folder, FolderOpen, Pin, Maximize2, Minimize2, FolderTree, ChevronsUp, Eye, EyeOff,
  ChevronDown,
  ChevronRight,
  FileDiff,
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
import { Worktrees } from "@/features/overview/Worktrees";
import { useWorkspaceTree } from "./useWorkspaceTree";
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

const tabs: Array<{ id: RightPanelTab; label: string; icon: React.ReactNode }> = [
  { id: "files", label: "文件", icon: <FolderTree className="h-3.5 w-3.5" /> },
  { id: "diff", label: "变更", icon: <FileDiff className="h-3.5 w-3.5" /> },
  { id: "git", label: "Git", icon: <GitBranch className="h-3.5 w-3.5" /> },
  { id: "terminal", label: "终端", icon: <Terminal className="h-3.5 w-3.5" /> },
  { id: "context", label: "上下文", icon: <Gauge className="h-3.5 w-3.5" /> },
  { id: "mcp", label: "MCP / Skills", icon: <Plug className="h-3.5 w-3.5" /> },
  { id: "sidechat", label: "侧边", icon: <MessageSquareText className="h-3.5 w-3.5" /> },
];

export function InspectorShortcuts({ onOpen }: { onOpen: (tab: RightPanelTab) => void }) {
  return (
    <div role="group" aria-label="工作区工具"
      className="fc-reveal mt-12 mr-3 hidden shrink-0 flex-col gap-0.5 self-start rounded-xl border border-border bg-sidebar/75 p-1 lg:flex">
      {tabs.map((tab) => (
        <button type="button" key={tab.id} title={tab.label} aria-label={tab.label}
          onClick={() => onOpen(tab.id)}
          className="grid size-7 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-foreground">
          {tab.icon}
        </button>
      ))}
    </div>
  );
}

interface RightInspectorProps {
  envId: string | null;
  profile?: EnvProfile | null;
  cwd: string | null;
  connected: boolean;
  activeTab: RightPanelTab;
  replyTurns:TurnRecord[];
  pinned: boolean;
  onPin: () => void;
  filled: boolean;
  onFill: () => void;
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
  fileRevision?: number;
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
  onRevealInFinder?: (targetPath: string) => Promise<void>;
  onNotify?: (type: "info" | "error", text: string) => void;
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

export const RightInspector: React.FC<RightInspectorProps> = ({
  envId,
  profile = null,
  cwd,
  connected,
  activeTab,
  replyTurns, pinned, onPin,
  filled,
  onFill,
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
  fileRevision,
  previewFile,
  onOpenFile,
  onOpenFileInSystem,
  onRevealInFinder,
  onNotify,
  account,
  rateLimits,
  tokenUsage,
  config,
  onRefreshRateLimits,
  mcpServers,
  skills,
  onRefreshMcpAndSkills,
}) => {
  const [searching, setSearching] = useState(false);
  const [hideDots, setHideDots] = useState(false);
  const [contextMenu, setContextMenu] = useState<FileContextMenuState | null>(null);
  const {collapseAll,dirEntries,expandedDirs,toggleDir,scrollTarget,target,refresh,error,fileSearch,setFileSearch,searchResults} =
    useWorkspaceTree(envId,cwd,activeTab==="files" && connected,previewFile,turnDiffText,fileRevision);
  const [expandedMcp, setExpandedMcp] = useState<Record<string, boolean>>({});

  const resolveFullPath = (rawPath: string) => {
    if (!cwd) return rawPath;
    const cwdClean = cwd.replace(/\/+$/, "");
    const cwdNoLead = cwdClean.replace(/^\/+/, "");
    if (rawPath.startsWith("/") || rawPath.startsWith("~/")) return rawPath;
    if (rawPath.startsWith(`${cwdNoLead}/`) || rawPath === cwdNoLead) return `/${rawPath}`;
    return `${cwdClean}/${rawPath}`;
  };

  const toRelativePath = (fullPath: string): string | null => {
    if (!cwd) return null;
    const base = cwd.replace(/\/+$/, "");
    if (!base) return null;
    if (fullPath === base) return ".";
    if (fullPath.startsWith(`${base}/`)) return fullPath.slice(base.length + 1);
    return null;
  };

  const canRevealPath = (fullPath: string) =>
    profile?.kind === "local" ||
    fullPath.startsWith("/Users/") ||
    fullPath.startsWith("/mnt/mac/Users/");

  const handleCopyPath = (text: string, label = "已复制路径") => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => onNotify?.("info", label))
      .catch(() => onNotify?.("error", "复制路径失败"));
  };

  const openPathMenu = (e: React.MouseEvent, rawPath: string, isDirectory?: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    const full = resolveFullPath(rawPath);
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      path: full,
      relativePath: toRelativePath(full),
      isDirectory,
    });
  };

  const renderTree = (dirPath: string, depth = 0): React.ReactNode => {
    const list = dirEntries[dirPath] ?? [];
    return list.filter(node=>!hideDots || !node.name.startsWith(".")).map((node) => (
      <div key={node.path}>
        <button
          type="button"
          title={node.path}
          ref={target?.full===node.path ? scrollTarget : undefined}
          aria-current={target?.full===node.path || undefined}
          onClick={() => (node.isDirectory ? toggleDir(node.path) : void onOpenFile(node.path))}
          onContextMenu={(e) => openPathMenu(e, node.path, node.isDirectory)}
          style={{ paddingLeft: `${depth * 14 + 8}px` }}
          className={`flex w-full items-center gap-1.5 rounded-md py-[5px] pr-2 text-left text-[12.5px] transition-all ${
            target?.full === node.path
              ? "bg-foreground/[0.075] font-medium text-foreground"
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
          {node.isDirectory ?
            (expandedDirs[node.path] ? <FolderOpen className="size-4 shrink-0 text-muted"/> : <Folder className="size-4 shrink-0 text-muted"/>)
            : <FileTypeIcon path={node.name} className="size-4 shrink-0"/>}
          <span className="truncate">{node.name}</span>
        </button>
        {node.isDirectory && expandedDirs[node.path] && renderTree(node.path, depth + 1)}
      </div>
    ));
  };

  return (
    <aside className="fc-inspector flex h-full flex-col border-l border-border/75 bg-background">
      {/* 顶部标签栏 */}
      <div className="fc-inspector-tools" data-tauri-drag-region data-filled={filled}>
        {tabs.map(tab=>(
          <button type="button" key={tab.id} title={tab.label} aria-label={tab.label} aria-pressed={activeTab===tab.id}
            onClick={()=>onTabChange(tab.id)}>{tab.icon}</button>
        ))}
        <div data-tauri-drag-region className="h-full flex-1"/>
        <button type="button" onClick={onPin} aria-pressed={pinned} aria-label={pinned?"取消固定":"固定当前工具"}
          title={pinned?"取消固定":"固定当前工具，收到变更时保持当前页面"}><Pin/></button>
        <button type="button" onClick={onFill} aria-pressed={filled} aria-label={filled?"还原窗口":"铺满窗口"}
          title={(filled?"还原窗口":"铺满窗口")+" (⌥⌘F)"}>{filled?<Minimize2/>:<Maximize2/>}</button>
        <button type="button" onClick={onClose} title="收起右侧面板" aria-label="收起右侧面板"><X/></button>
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
                void onOpenFile(resolveFullPath(rel));
              }}
              onFileContextMenu={(e, relPath) => openPathMenu(e, relPath, false)}
            />
          </div>
        )}

        {activeTab === "files" && (
          <div data-selection-quote-zone="文件预览" className="flex h-full flex-col">
            <InspectorSplit title="文件树" actions={<>
              <button type="button" title="搜索文件" aria-label="搜索文件" aria-pressed={searching} onClick={()=>{setFileSearch("");setSearching(!searching);}}><Search/></button>
              <button type="button" title="折叠全部目录" aria-label="折叠全部目录" onClick={collapseAll}><ChevronsUp/></button>
              <button type="button" title={hideDots?"显示隐藏文件":"隐藏点文件"} aria-label={hideDots?"显示隐藏文件":"隐藏点文件"} aria-pressed={hideDots} onClick={()=>setHideDots(!hideDots)}>{hideDots?<EyeOff/>:<Eye/>}</button>
              <button type="button" title="刷新文件树" aria-label="刷新文件树" onClick={refresh}><RefreshCw/></button>
            </>} list={<>
              {searching && <input type="search" autoFocus aria-label="搜索工作区文件" value={fileSearch}
                placeholder="搜索文件…" onChange={e=>setFileSearch(e.target.value)}
                onKeyDown={e=>{if(e.key==="Escape"&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.stopPropagation();setFileSearch("");setSearching(false);}}}
                className="mx-1.5 mb-1 w-[calc(100%-12px)] rounded-md border border-border bg-surface px-2 py-1 text-xs"/>}
              {error && <button type="button" className="p-2 text-xs text-warning" onClick={refresh}>{error}</button>}
              {target && !target.parents.length && <div className="truncate px-2 text-xs text-accent" title={target.full}>项目外文件 · {target.full}</div>}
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
                        onContextMenu={(e) => openPathMenu(e, f.path, false)}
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
            </>}>
                {previewFile ? (
                  <RichFilePreview
                    key={JSON.stringify([envId,mainThreadId])}
                    replyTurns={replyTurns}
                    file={previewFile}
                    cwd={cwd}
                    onOpenFile={(p) => void onOpenFile(p)}
                    onOpenFileInSystem={
                      onOpenFileInSystem ? (p) => void onOpenFileInSystem(p) : undefined
                    }
                  />
                ) : (
                  <div className="flex flex-1 items-center justify-center text-xs text-subtle">
                    选择要预览的文件
                  </div>
                )}
            </InspectorSplit>
          </div>
        )}

        {activeTab === "git" && (
          <div className="h-full space-y-4 overflow-y-auto p-3 text-xs">
            {envId&&cwd&&connected&&<Worktrees key={JSON.stringify([envId,cwd])} envId={envId} cwd={cwd}/>}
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
                          onContextMenu={(e) => openPathMenu(e, f.path, false)}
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
      <FileContextMenu
        menu={contextMenu}
        canRevealInFinder={contextMenu ? canRevealPath(contextMenu.path) : false}
        onClose={() => setContextMenu(null)}
        onCopyPath={handleCopyPath}
        onRevealInFinder={
          onRevealInFinder ? (path) => void onRevealInFinder(path) : undefined
        }
      />
    </aside>
  );
};
