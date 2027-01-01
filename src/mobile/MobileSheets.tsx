import React, { useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileDiff,
  Gauge,
  Loader2,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { RichFilePreview } from "@/components/RichFilePreview";
import { parseUnifiedDiff } from "@/features/diff/diffParser";
import type { EnvConnectionSnapshot, GitWorkspaceSnapshot, TurnRecord } from "@/types/codex";
import type { MobileFilePreviewData } from "./api";

interface MobileDiffSheetProps {
  open: boolean;
  onClose: () => void;
  diffText: string;
  gitSnapshot: GitWorkspaceSnapshot | null;
  loading: boolean;
  onRefresh: () => void;
}

export const MobileDiffSheet: React.FC<MobileDiffSheetProps> = ({
  open,
  onClose,
  diffText,
  gitSnapshot,
  loading,
  onRefresh,
}) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const effectiveDiff = diffText.trim() || gitSnapshot?.unifiedDiff?.trim() || "";
  const files = useMemo(
    () => parseUnifiedDiff(effectiveDiff, "agentTurn", false),
    [effectiveDiff]
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <div
        className="fc-scrim-in fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className="fc-sheet-up relative z-10 flex max-h-[88dvh] flex-col rounded-t-3xl border-t border-border bg-background shadow-2xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border-strong/80" />
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <FileDiff className="h-4 w-4 text-accent" />
            <span>代码变更审查（只读）</span>
            {gitSnapshot?.branch && (
              <span className="rounded-full bg-surface-elevated px-2 py-0.5 font-mono text-[11px] font-normal text-muted">
                {gitSnapshot.branch}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
              aria-label="刷新 Diff"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-3">
          {files.length === 0 ? (
            <div className="py-16 text-center text-xs text-subtle">
              {loading ? "正在加载工作区 Diff..." : "当前没有未提交的代码变更"}
            </div>
          ) : (
            <div className="space-y-3">
              {files.map((f) => {
                const isClosed = !!collapsed[f.path];
                return (
                  <div
                    key={f.path}
                    className="overflow-hidden rounded-xl border border-border bg-surface"
                  >
                    <div className="flex w-full items-center justify-between gap-2 bg-surface-elevated/60 px-3 py-2 text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsed((prev) => ({ ...prev, [f.path]: !prev[f.path] }))
                        }
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-mono text-foreground"
                      >
                        {isClosed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-subtle" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-subtle" />
                        )}
                        <FileTypeIcon path={f.path} className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{f.path}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(f.path);
                          setCopiedPath(f.path);
                          setTimeout(() => setCopiedPath((prev) => (prev === f.path ? null : prev)), 1500);
                        }}
                        className="shrink-0 rounded-md p-1 text-subtle active:bg-surface-hover active:text-foreground"
                        aria-label={`复制路径 ${f.path}`}
                      >
                        {copiedPath === f.path ? (
                          <Check className="h-3.5 w-3.5 text-success" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <span className="shrink-0 font-mono text-[11px]">
                        <span className="text-success">+{f.additions}</span>{" "}
                        <span className="text-danger">-{f.deletions}</span>
                      </span>
                    </div>

                    {!isClosed && (
                      <div className="overflow-x-auto border-t border-border font-mono text-[11.5px] leading-[1.55]">
                        {f.lines.slice(0, 350).map((line, idx) => (
                          <div
                            key={idx}
                            className={`flex whitespace-pre px-2 py-0.5 ${
                              line.type === "add"
                                ? "bg-diff-add-bg text-diff-add-fg"
                                : line.type === "del"
                                  ? "bg-diff-del-bg text-diff-del-fg"
                                  : line.type === "hunk"
                                    ? "bg-surface-elevated/70 text-subtle"
                                    : "text-foreground"
                            }`}
                          >
                            <span className="w-8 shrink-0 select-none pr-2 text-right text-[10px] text-subtle/70">
                              {line.newLineNo ?? line.oldLineNo ?? ""}
                            </span>
                            <span className="w-3 shrink-0 select-none">
                              {line.type === "add" ? "+" : line.type === "del" ? "-" : " "}
                            </span>
                            <span>{line.content}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface MobileStatusSheetProps {
  open: boolean;
  onClose: () => void;
  snapshot: EnvConnectionSnapshot | undefined;
  envName: string;
  onRefreshUsage: () => void;
}

export const MobileStatusSheet: React.FC<MobileStatusSheetProps> = ({
  open,
  onClose,
  snapshot,
  envName,
  onRefreshUsage,
}) => {
  if (!open) return null;

  const rl = snapshot?.rateLimits?.rateLimits;
  const primaryRem = rl?.primary
    ? Math.max(0, Math.min(100, Math.round(100 - rl.primary.usedPercent)))
    : null;
  const secondaryRem = rl?.secondary
    ? Math.max(0, Math.min(100, Math.round(100 - rl.secondary.usedPercent)))
    : null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <div
        className="fc-scrim-in fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className="fc-sheet-up relative z-10 rounded-t-3xl border-t border-border bg-background p-4 shadow-2xl"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}
      >
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-border-strong/80" />
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Gauge className="h-4 w-4 text-accent" />
            <span>环境与实时额度 · {envName}</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onRefreshUsage}
              className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="space-y-3 text-xs">
          <div className="rounded-xl border border-border bg-surface p-3.5">
            <div className="flex items-center justify-between text-muted">
              <span>连接状态</span>
              <span className="font-medium text-foreground">
                {snapshot?.state === "connected" ? "已连接" : snapshot?.state ?? "未连接"}
              </span>
            </div>
            {snapshot?.capabilities?.codexVersion && (
              <div className="mt-1.5 flex items-center justify-between text-muted">
                <span>引擎版本</span>
                <span className="font-mono text-foreground">
                  {snapshot.capabilities.codexVersion}
                </span>
              </div>
            )}
            {snapshot?.account?.account?.emailMasked && (
              <div className="mt-1.5 flex items-center justify-between text-muted">
                <span>官方账号（脱敏）</span>
                <span className="font-mono text-foreground">
                  {snapshot.account.account.emailMasked}
                  {snapshot.account.account.planType ? ` (${snapshot.account.account.planType})` : ""}
                </span>
              </div>
            )}
          </div>

          <div className="space-y-2.5 rounded-xl border border-border bg-surface p-3.5">
            <div className="font-semibold text-foreground">订阅额度窗口</div>
            {primaryRem !== null ? (
              <div>
                <div className="mb-1 flex justify-between text-muted">
                  <span>5 小时窗口</span>
                  <span className="font-mono text-foreground">剩余 {primaryRem}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-surface-elevated">
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{ width: `${primaryRem}%` }}
                  />
                </div>
              </div>
            ) : (
              <div className="text-subtle">当前环境暂未上报 5 小时额度</div>
            )}

            {secondaryRem !== null && (
              <div>
                <div className="mb-1 flex justify-between text-muted">
                  <span>每周窗口</span>
                  <span className="font-mono text-foreground">剩余 {secondaryRem}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-surface-elevated">
                  <div
                    className="h-full rounded-full bg-codex"
                    style={{ width: `${secondaryRem}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface MobileFilePreviewSheetProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  file: MobileFilePreviewData | null;
  replyTurns?: TurnRecord[];
  cwd?: string | null;
  rawUrl: string | null;
  onDownloadRaw?: () => Promise<void>;
  onClose: () => void;
  onOpenPath: (path: string) => void;
}

export const MobileFilePreviewSheet: React.FC<MobileFilePreviewSheetProps> = ({
  open,
  loading,
  error,
  file,
  replyTurns = [],
  cwd = null,
  rawUrl,
  onDownloadRaw,
  onClose,
  onOpenPath,
}) => {
  const [copied, setCopied] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [mdRawMode, setMdRawMode] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [dirSearch, setDirSearch] = useState("");
  const [hideDots, setHideDots] = useState(false);

  if (!open) return null;

  const fileName = file?.path ? file.path.replace(/\/+$/, "").split("/").pop() || file.path : "文件预览";
  const isMarkdown = file?.fileKind === "text" && /\.(md|markdown)$/i.test(fileName);
  const parentDir =
    file?.path && file.path.includes("/")
      ? file.path.replace(/\/+$/, "").split("/").slice(0, -1).join("/") || "/"
      : null;
  const filteredEntries = (file?.entries ?? []).filter((entry) => {
    if (hideDots && entry.name.startsWith(".")) return false;
    if (dirSearch.trim()) {
      return entry.name.toLowerCase().includes(dirSearch.trim().toLowerCase());
    }
    return true;
  });

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <div
        className="fc-scrim-in fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className="fc-sheet-up relative z-10 flex h-[88dvh] flex-col rounded-t-3xl border-t border-border bg-background shadow-2xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border-strong/80" />
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <FileTypeIcon
              path={file?.path || fileName}
              isDirectory={file?.fileKind === "directory"}
              className="h-4 w-4 shrink-0"
            />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-foreground">{fileName}</div>
              {file?.path && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(file.path);
                    setCopiedPath(true);
                    setTimeout(() => setCopiedPath(false), 1500);
                  }}
                  className="block max-w-full truncate text-left font-mono text-[10.5px] text-subtle active:text-foreground"
                  title="点击复制路径"
                >
                  {copiedPath ? "已复制路径" : file.path}
                </button>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {isMarkdown && (
              <button
                type="button"
                onClick={() => setMdRawMode((v) => !v)}
                className="rounded-lg border border-border bg-surface px-2 py-1 text-[11px] font-medium text-muted hover:text-foreground"
              >
                {mdRawMode ? "渲染" : "源码"}
              </button>
            )}
            {file?.fileKind === "text" && file.content && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(file.content);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
                aria-label="复制文件内容"
              >
                {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
              </button>
            )}
            {rawUrl && file && file.fileKind !== "directory" && (
              <a
                href={rawUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
                aria-label="在新窗口打开或下载"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 内容区 */}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {loading ? (
            <div className="flex items-center justify-center py-20 text-xs text-muted">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-accent" />
              正在读取文件内容…
            </div>
          ) : error ? (
            <div className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-xs leading-relaxed text-danger">
              打开文件失败：{error}
            </div>
          ) : !file ? (
            <div className="py-16 text-center text-xs text-subtle">未选择文件</div>
          ) : file.fileKind === "directory" ? (
            <div className="space-y-1.5">
              <div className="mb-2 flex items-center gap-2">
                {parentDir && parentDir !== file.path && (
                  <button
                    type="button"
                    onClick={() => {
                      setDirSearch("");
                      onOpenPath(parentDir);
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-border bg-surface px-2.5 py-1.5 text-xs text-muted active:bg-surface-hover hover:text-foreground"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    上级
                  </button>
                )}
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
                  <input
                    type="search"
                    value={dirSearch}
                    onChange={(e) => setDirSearch(e.target.value)}
                    placeholder="筛选当前目录…"
                    className="w-full rounded-xl border border-border bg-surface py-1.5 pr-3 pl-8 text-xs text-foreground outline-none focus:border-accent"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setHideDots((v) => !v)}
                  aria-pressed={hideDots}
                  aria-label={hideDots ? "显示隐藏文件" : "隐藏点文件"}
                  className={`inline-flex shrink-0 items-center justify-center rounded-xl border px-2.5 py-1.5 text-xs ${
                    hideDots ? "border-accent/50 bg-accent-subtle text-accent" : "border-border bg-surface text-muted"
                  }`}
                >
                  {hideDots ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
              {filteredEntries.length === 0 ? (
                <div className="py-12 text-center text-xs text-subtle">
                  {dirSearch.trim() ? "没有匹配的文件或目录" : "该目录为空"}
                </div>
              ) : (
                filteredEntries.map((entry) => (
                  <button
                    key={entry.path}
                    type="button"
                    onClick={() => {
                      setDirSearch("");
                      onOpenPath(entry.path);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-left text-xs active:bg-surface-hover"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-foreground">
                      <FileTypeIcon
                        path={entry.name}
                        isDirectory={entry.isDirectory}
                        className="h-4 w-4 shrink-0"
                      />
                      <span className="truncate font-medium">{entry.name}</span>
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-subtle" />
                  </button>
                ))
              )}
            </div>
          ) : (
            <RichFilePreview
              file={file}
              replyTurns={replyTurns}
              cwd={cwd}
              onOpenFile={onOpenPath}
              showHeader={false}
              rawModeOverride={isMarkdown ? mdRawMode : undefined}
              binaryFallbackAction={
                rawUrl ? (
                  <a
                    href={rawUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex items-center gap-1.5 rounded-xl bg-accent px-5 py-2.5 text-xs font-semibold text-accent-fg"
                  >
                    {file.fileKind === "pdf" ? (
                      <ExternalLink className="h-4 w-4" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    {file.fileKind === "pdf" ? "在浏览器中预览 PDF" : "下载 / 用系统应用查看"}
                  </a>
                ) : onDownloadRaw ? (
                  <button
                    type="button"
                    disabled={downloading}
                    onClick={async () => {
                      setDownloading(true);
                      try {
                        await onDownloadRaw();
                      } finally {
                        setDownloading(false);
                      }
                    }}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-xl bg-accent px-5 py-2.5 text-xs font-semibold text-accent-fg disabled:opacity-50"
                  >
                    {downloading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : file.fileKind === "pdf" ? (
                      <ExternalLink className="h-4 w-4" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    {downloading
                      ? "正在端到端解密拉取…"
                      : file.fileKind === "pdf"
                        ? "解密并在浏览器预览 PDF"
                        : "端到端解密下载查看"}
                  </button>
                ) : undefined
              }
            />
          )}
        </div>
      </div>
    </div>
  );
};
