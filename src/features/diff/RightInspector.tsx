import React, { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCode2,
  FileDiff,
  FileText,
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
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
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
  // 文件预览视图模式（.md 支持排版/源码切换）与复制反馈
  const [previewRawMode, setPreviewRawMode] = useState(false);
  const [previewCopied, setPreviewCopied] = useState(false);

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
      <div key={node.path}>
        <button
          type="button"
          onClick={() => (node.isDirectory ? toggleDir(node.path) : void onOpenFile(node.path))}
          style={{ paddingLeft: `${depth * 14 + 8}px` }}
          className={`flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs transition-colors hover:bg-surface-hover ${
            previewFile?.path === node.path ? "bg-accent-subtle text-accent" : "text-foreground"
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
          {node.isDirectory ? (
            <Folder className="h-3.5 w-3.5 shrink-0 text-muted" />
          ) : (
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-subtle" />
          )}
          <span className="truncate font-mono text-[11.5px]">{node.name}</span>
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
              className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 text-[12px] transition-colors ${
                activeTab === tab.id
                  ? "bg-surface-hover font-medium text-foreground"
                  : "text-muted hover:bg-surface-hover hover:text-foreground"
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
            <div className="border-b border-border p-2">
              <div className="flex items-center gap-1.5 rounded border border-border bg-background px-2 py-1">
                <Search className="h-3.5 w-3.5 text-subtle" />
                <input
                  type="text"
                  value={fileSearch}
                  onChange={(e) => setFileSearch(e.target.value)}
                  placeholder="模糊搜索工作区文件..."
                  className="w-full bg-transparent text-xs text-foreground outline-none"
                />
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="max-h-56 shrink-0 overflow-y-auto border-b border-border py-1">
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
                        className="flex w-full items-center gap-1.5 px-3 py-1 text-left text-xs hover:bg-surface-hover"
                      >
                        <FileCode2 className="h-3.5 w-3.5 shrink-0 text-subtle" />
                        <span className="truncate font-mono text-[11.5px] text-foreground">
                          {f.path}
                        </span>
                      </button>
                    ))
                  )
                ) : (
                  renderTree(cwd)
                )}
              </div>
              <div className="flex min-h-0 flex-1 flex-col">
                {previewFile ? (
                  (() => {
                    const kind = previewFile.fileKind ?? "text";
                    const isMarkdown = kind === "text" && /\.(md|markdown)$/i.test(previewFile.path);
                    const isTextDoc =
                      kind === "text" && /\.(txt|md|markdown|log|csv|tsv)$/i.test(previewFile.path);
                    const ext = (previewFile.path.split(".").pop() || "").toUpperCase();
                    const formatLabel =
                      ext === "DOCX" || ext === "DOC"
                        ? "Word 文档"
                        : ext === "XLSX" || ext === "XLS"
                          ? "Excel 表格"
                          : ext === "PPTX" || ext === "PPT"
                            ? "PPT 演示文稿"
                            : ext === "PDF"
                              ? "PDF 文档"
                              : ext
                                ? `${ext} 文件`
                                : "二进制文件";
                    return (
                      <>
                        <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-elevated/60 px-3 py-1.5 text-[11px]">
                          <span
                            className="truncate font-mono text-foreground"
                            title={previewFile.path}
                          >
                            {previewFile.path.split("/").pop() || previewFile.path}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {isMarkdown && (
                              <button
                                type="button"
                                onClick={() => setPreviewRawMode((v) => !v)}
                                className="rounded-md border border-border bg-surface px-1.5 py-0.5 text-[10.5px] text-muted hover:bg-surface-hover hover:text-foreground"
                              >
                                {previewRawMode ? "排版" : "源码"}
                              </button>
                            )}
                            {kind === "text" && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(previewFile.content);
                                    setPreviewCopied(true);
                                    setTimeout(() => setPreviewCopied(false), 1500);
                                  } catch {
                                    // ignore
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-muted hover:bg-surface-hover hover:text-foreground"
                                title="复制文件内容"
                              >
                                {previewCopied ? (
                                  <Check className="h-3 w-3 text-success" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            )}
                            {onOpenFileInSystem && (
                              <button
                                type="button"
                                onClick={() => void onOpenFileInSystem(previewFile.path)}
                                className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-1.5 py-0.5 text-[10.5px] text-muted hover:bg-surface-hover hover:text-foreground"
                                title="使用 macOS 系统默认应用打开（预览 / Excel / Word / WPS 等）"
                              >
                                <ExternalLink className="h-3 w-3" />
                                <span>系统打开</span>
                              </button>
                            )}
                            <span className="text-subtle">
                              {(previewFile.sizeBytes / 1024).toFixed(1)} KB
                              {previewFile.truncated ? "（已截断）" : ""}
                            </span>
                          </div>
                        </div>

                        {kind === "directory" ? (
                          <div className="flex-1 overflow-auto p-3">
                            <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-surface-elevated/70 px-3 py-2 text-[11px] text-muted">
                              <span className="truncate font-mono" title={previewFile.path}>
                                {previewFile.path}
                              </span>
                              <span className="shrink-0">
                                {previewFile.entries?.length ?? 0} 项
                              </span>
                            </div>
                            <div className="space-y-1">
                              {(previewFile.entries ?? []).map((entry) => (
                                <button
                                  key={entry.path}
                                  type="button"
                                  onClick={() => void onOpenFile(entry.path)}
                                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs transition-colors hover:bg-surface-hover"
                                >
                                  {entry.isDirectory ? (
                                    <Folder className="h-4 w-4 shrink-0 text-accent" />
                                  ) : (
                                    <FileText className="h-4 w-4 shrink-0 text-subtle" />
                                  )}
                                  <span className="truncate font-medium text-foreground">
                                    {entry.name}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : kind === "image" && previewFile.dataBase64 ? (
                          <div className="flex flex-1 items-center justify-center overflow-auto bg-surface-elevated/40 p-4">
                            <img
                              src={`data:${previewFile.mimeType || "image/png"};base64,${previewFile.dataBase64}`}
                              alt={previewFile.path.split("/").pop() || "图片预览"}
                              className="max-h-full max-w-full rounded-xl border border-border/80 object-contain shadow-xs"
                            />
                          </div>
                        ) : kind === "pdf" || kind === "binary" ? (
                          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
                            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-subtle text-accent">
                              <FileText className="h-7 w-7" />
                            </div>
                            <div className="max-w-sm space-y-1">
                              <div className="break-all text-sm font-semibold text-foreground">
                                {previewFile.path.split("/").pop() || previewFile.path}
                              </div>
                              <div className="text-xs text-muted">
                                {formatLabel} · {(previewFile.sizeBytes / 1024).toFixed(1)} KB
                              </div>
                              <div className="break-all pt-1 font-mono text-[10.5px] text-subtle">
                                {previewFile.path}
                              </div>
                            </div>
                            <p className="max-w-xs text-xs leading-relaxed text-subtle">
                              {kind === "pdf"
                                ? "点击下方按钮将使用 macOS 系统「预览 (Preview)」高清打开该 PDF 文档。"
                                : "该格式为 Office / 二进制文档，无法按纯文本展示。可直接调用 macOS 系统默认应用完整查看。"}
                            </p>
                            {onOpenFileInSystem && (
                              <button
                                type="button"
                                onClick={() => void onOpenFileInSystem(previewFile.path)}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-medium text-accent-fg shadow-xs transition-colors hover:bg-accent-hover"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                <span>{kind === "pdf" ? "用系统预览打开 PDF" : "用系统应用打开"}</span>
                              </button>
                            )}
                          </div>
                        ) : isMarkdown && !previewRawMode ? (
                          <div className="flex-1 overflow-auto px-4 py-3 text-foreground">
                            <MarkdownRenderer
                              content={previewFile.content}
                              baseDir={
                                previewFile.path.includes("/")
                                  ? previewFile.path.slice(0, previewFile.path.lastIndexOf("/"))
                                  : cwd
                              }
                              onFileClick={(p) => void onOpenFile(p)}
                            />
                          </div>
                        ) : (
                          <pre
                            className={`flex-1 overflow-auto p-3.5 text-[12.5px] leading-relaxed text-foreground ${
                              isTextDoc
                                ? "whitespace-pre-wrap break-words font-sans"
                                : "font-mono text-[12px]"
                            }`}
                          >
                            {previewFile.content}
                          </pre>
                        )}
                      </>
                    );
                  })()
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
                          className="flex items-center justify-between rounded bg-surface-elevated/50 px-2 py-1 font-mono text-[11px]"
                        >
                          <span className="truncate text-foreground">{f.path}</span>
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
