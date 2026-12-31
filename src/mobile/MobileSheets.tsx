import React, { useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileDiff,
  FileText,
  Folder,
  Gauge,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { parseUnifiedDiff } from "@/features/diff/diffParser";
import type { EnvConnectionSnapshot, GitWorkspaceSnapshot } from "@/types/codex";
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
  const effectiveDiff = diffText.trim() || gitSnapshot?.unifiedDiff?.trim() || "";
  const files = useMemo(
    () => parseUnifiedDiff(effectiveDiff, "agentTurn", false),
    [effectiveDiff]
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className="relative z-10 flex max-h-[86dvh] flex-col rounded-t-2xl border-t border-border bg-background shadow-2xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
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
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsed((prev) => ({ ...prev, [f.path]: !prev[f.path] }))
                      }
                      className="flex w-full items-center justify-between gap-2 bg-surface-elevated/60 px-3 py-2 text-left text-xs"
                    >
                      <span className="flex min-w-0 items-center gap-1.5 font-mono text-foreground">
                        {isClosed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-subtle" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-subtle" />
                        )}
                        <span className="truncate">{f.path}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px]">
                        <span className="text-success">+{f.additions}</span>{" "}
                        <span className="text-danger">-{f.deletions}</span>
                      </span>
                    </button>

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
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className="relative z-10 rounded-t-2xl border-t border-border bg-background p-4 shadow-2xl"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}
      >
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
  rawUrl: string | null;
  onDownloadRaw?: () => Promise<void>;
  onClose: () => void;
  onOpenPath: (path: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const MobileFilePreviewSheet: React.FC<MobileFilePreviewSheetProps> = ({
  open,
  loading,
  error,
  file,
  rawUrl,
  onDownloadRaw,
  onClose,
  onOpenPath,
}) => {
  const [copied, setCopied] = useState(false);
  const [mdRawMode, setMdRawMode] = useState(false);
  const [downloading, setDownloading] = useState(false);

  if (!open) return null;

  const fileName = file?.path ? file.path.replace(/\/+$/, "").split("/").pop() || file.path : "文件预览";
  const isMarkdown = file?.fileKind === "text" && /\.(md|markdown)$/i.test(fileName);
  const parentDir =
    file?.path && file.path.includes("/")
      ? file.path.replace(/\/+$/, "").split("/").slice(0, -1).join("/") || "/"
      : null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className="relative z-10 flex h-[86dvh] flex-col rounded-t-2xl border-t border-border bg-background shadow-2xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {file?.fileKind === "directory" ? (
              <Folder className="h-4 w-4 shrink-0 text-accent" />
            ) : (
              <FileCode2 className="h-4 w-4 shrink-0 text-accent" />
            )}
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-foreground">{fileName}</div>
              {file?.path && (
                <div className="truncate font-mono text-[10.5px] text-subtle">{file.path}</div>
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
              {parentDir && parentDir !== file.path && (
                <button
                  type="button"
                  onClick={() => onOpenPath(parentDir)}
                  className="mb-2 inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-muted hover:text-foreground"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  返回上级目录
                </button>
              )}
              {(file.entries ?? []).length === 0 ? (
                <div className="py-12 text-center text-xs text-subtle">该目录为空</div>
              ) : (
                (file.entries ?? []).map((entry) => (
                  <button
                    key={entry.path}
                    type="button"
                    onClick={() => onOpenPath(entry.path)}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-left text-xs active:bg-surface-hover"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-foreground">
                      {entry.isDirectory ? (
                        <Folder className="h-4 w-4 shrink-0 text-accent" />
                      ) : (
                        <FileText className="h-4 w-4 shrink-0 text-muted" />
                      )}
                      <span className="truncate font-medium">{entry.name}</span>
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-subtle" />
                  </button>
                ))
              )}
            </div>
          ) : file.fileKind === "image" && file.dataBase64 ? (
            <div className="flex flex-col items-center gap-3 py-2">
              <img
                src={`data:${file.mimeType};base64,${file.dataBase64}`}
                alt={fileName}
                className="max-h-[65dvh] max-w-full rounded-xl border border-border bg-surface object-contain"
              />
              <span className="text-[11px] text-subtle">
                {file.mimeType} · {formatBytes(file.sizeBytes)}
              </span>
            </div>
          ) : file.fileKind === "pdf" || file.fileKind === "binary" ? (
            <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-subtle text-accent">
                <FileText className="h-7 w-7" />
              </div>
              <div className="text-sm font-semibold text-foreground">{fileName}</div>
              <div className="text-xs text-muted">
                {file.fileKind === "pdf" ? "PDF 文档" : "Office / 二进制文件"} ·{" "}
                {formatBytes(file.sizeBytes)}
              </div>
              <p className="max-w-xs text-xs leading-relaxed text-subtle">
                点击下方按钮将使用手机浏览器原生视图打开或下载查看完整文档。
              </p>
              {rawUrl ? (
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
              ) : (
                onDownloadRaw && (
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
                )
              )}
            </div>
          ) : isMarkdown && !mdRawMode ? (
            <div className="min-w-0 overflow-x-hidden pb-6 text-[14.5px] leading-relaxed text-foreground">
              <MarkdownRenderer
                content={file.content}
                baseDir={
                  file.path.includes("/")
                    ? file.path.slice(0, file.path.lastIndexOf("/"))
                    : null
                }
                onFileClick={onOpenPath}
              />
              {file.truncated && (
                <div className="mt-3 rounded-lg bg-warning/10 px-3 py-2 text-[11px] text-warning">
                  文件较大，当前仅预览前 256 KB，可点击右上角外链查看完整原文。
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border bg-surface p-3 font-mono text-[12px] leading-[1.6] text-foreground">
              <pre className="m-0 whitespace-pre">{file.content}</pre>
              {file.truncated && (
                <div className="mt-3 border-t border-border pt-2 font-sans text-[11px] text-warning">
                  文件较大，仅展示前 256 KB，可点击右上角按钮查看完整文件。
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
