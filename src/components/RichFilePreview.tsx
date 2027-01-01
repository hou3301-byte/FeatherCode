import React, { Suspense, lazy, useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Loader2, WrapText, ZoomIn } from "lucide-react";
import { FileTypeIcon } from "./FileTypeIcon";
import { CodePreview } from "./CodePreview";
import type { TurnRecord } from "@/types/codex";
import { MarkdownRenderer, PreviewImageGallery } from "./MarkdownRenderer";
import { HtmlPreview } from "./previews/HtmlPreview";
import { SpreadsheetPreview } from "./previews/SpreadsheetPreview";
import { detectLanguageFromPath, formatLanguageLabel } from "@/utils/codeHighlight";

const PdfPreview = lazy(() =>
  import("./previews/PdfPreview").then((m) => ({ default: m.PdfPreview }))
);
const DocxPreview = lazy(() =>
  import("./previews/DocxPreview").then((m) => ({ default: m.DocxPreview }))
);
const PptxPreview = lazy(() =>
  import("./previews/PptxPreview").then((m) => ({ default: m.PptxPreview }))
);

export interface PreviewFilePayload {
  path: string;
  fileKind?: "text" | "image" | "pdf" | "binary" | "directory";
  mimeType?: string;
  content: string;
  dataBase64?: string | null;
  entries?: Array<{ name: string; path: string; isDirectory: boolean }>;
  truncated: boolean;
  sizeBytes: number;
}

interface RichFilePreviewProps {
  file: PreviewFilePayload;
  replyTurns?: TurnRecord[];
  cwd?: string | null;
  onOpenFile: (targetPath: string) => void;
  onOpenFileInSystem?: (targetPath: string) => void;
  /** 是否显示内部顶栏（桌面右侧面板为 true，移动端抽屉有自己顶栏可设为 false 或按需定制） */
  showHeader?: boolean;
  /** 外部控制的源码模式（可选） */
  rawModeOverride?: boolean;
  /** 移动端无 dataBase64 时的自定义回退下载/打开节点 */
  binaryFallbackAction?: React.ReactNode;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getExt(path: string): string {
  const clean = path.trim().replace(/[\\/]+$/, "");
  const name = clean.split(/[\\/]/).pop() || clean;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function getFormatLabel(ext: string, language: string | null): string {
  if (ext === "docx") return "Word 文档";
  if (ext === "doc") return "Word 旧版文档";
  if (ext === "xlsx") return "Excel 表格";
  if (ext === "xls") return "Excel 旧版表格";
  if (ext === "pptx") return "PPT 演示文稿";
  if (ext === "ppt") return "PPT 旧版演示文稿";
  if (ext === "pdf") return "PDF 文档";
  if (ext === "csv") return "CSV 表格";
  if (ext === "tsv") return "TSV 表格";
  if (ext === "html" || ext === "htm") return "HTML 页面";
  if (["mp4", "webm", "mov"].includes(ext)) return "视频";
  if (["mp3", "wav", "m4a", "ogg", "flac"].includes(ext)) return "音频";
  if (language) return formatLanguageLabel(language);
  return ext ? ext.toUpperCase() : "文件";
}

const LazyFallback: React.FC<{ label: string }> = ({ label }) => (
  <div className="flex h-full items-center justify-center gap-2 text-xs text-muted">
    <Loader2 className="h-4 w-4 animate-spin text-accent" />
    <span>{label}</span>
  </div>
);

export const RichFilePreview: React.FC<RichFilePreviewProps> = ({
  file,
  replyTurns = [],
  cwd = null,
  onOpenFile,
  onOpenFileInSystem,
  showHeader = true,
  rawModeOverride,
  binaryFallbackAction,
}) => {
  const [rawMode, setRawMode] = useState(false);
  const [wrapLines, setWrapLines] = useState(false);
  const [copied, setCopied] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  // 切换文件时重置视图状态
  useEffect(() => {
    setRawMode(false);
    setLightboxOpen(false);
    setCopied(false);
  }, [file.path]);

  const effectiveRaw = rawModeOverride !== undefined ? rawModeOverride : rawMode;
  const kind = file.fileKind ?? "text";
  const fileName = file.path.split(/[\\/]/).pop() || file.path;
  const ext = getExt(file.path);

  const isMarkdown = kind === "text" && (ext === "md" || ext === "markdown" || ext === "mdx");
  const isHtml = kind === "text" && (ext === "html" || ext === "htm");
  const isCsv = kind === "text" && (ext === "csv" || ext === "tsv");
  const isPlainProse = kind === "text" && (ext === "txt" || ext === "log");
  const isDocx = ext === "docx" && Boolean(file.dataBase64);
  const isPptx = ext === "pptx" && Boolean(file.dataBase64);
  const isXlsx = ext === "xlsx" && Boolean(file.dataBase64);
  const isPdfInline = kind === "pdf" && Boolean(file.dataBase64);
  const isVideoInline =
    kind === "binary" &&
    ["mp4", "webm", "mov"].includes(ext) &&
    Boolean(file.dataBase64);
  const isAudioInline =
    kind === "binary" &&
    ["mp3", "wav", "m4a", "ogg", "flac"].includes(ext) &&
    Boolean(file.dataBase64);

  const detectedLang = kind === "text" ? detectLanguageFromPath(file.path) : null;
  const formatLabel = getFormatLabel(ext, detectedLang);
  const canTogglePreviewRaw = isMarkdown || isHtml || isCsv;
  const isCodeText = kind === "text" && (!isMarkdown && !isHtml && !isCsv ? !isPlainProse : effectiveRaw);
  const baseDir = file.path.includes("/")
    ? file.path.slice(0, file.path.lastIndexOf("/"))
    : cwd;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(file.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const handleFallbackOpen = onOpenFileInSystem
    ? () => onOpenFileInSystem(file.path)
    : undefined;

  const renderBody = () => {
    // 1. 目录预览
    if (kind === "directory") {
      return (
        <div className="h-full overflow-auto p-3">
          <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-surface-elevated/70 px-3 py-2 text-[11px] text-muted">
            <span className="truncate font-mono" title={file.path}>
              {file.path}
            </span>
            <span className="shrink-0">{file.entries?.length ?? 0} 项</span>
          </div>
          <div className="space-y-0.5">
            {(file.entries ?? []).map((entry) => (
              <button
                key={entry.path}
                type="button"
                onClick={() => onOpenFile(entry.path)}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-left text-xs transition-colors hover:bg-surface-hover"
              >
                <FileTypeIcon
                  path={entry.name}
                  isDirectory={entry.isDirectory}
                  className="h-4 w-4 shrink-0"
                />
                <span className="truncate font-medium text-foreground">{entry.name}</span>
              </button>
            ))}
          </div>
        </div>
      );
    }

    // 2. 图片预览（点击放大灯箱）
    if (kind === "image" && file.dataBase64) {
      const imgSrc = `data:${file.mimeType || "image/png"};base64,${file.dataBase64}`;
      return (
        <div className="relative flex h-full flex-col items-center justify-center overflow-auto bg-surface-elevated/35 p-4">
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            title="点击放大查看图片"
            className="group relative max-h-full max-w-full cursor-zoom-in overflow-hidden rounded-xl border border-border/80 bg-surface shadow-xs transition-shadow hover:shadow-md"
          >
            <img
              src={imgSrc}
              alt={fileName}
              className="block max-h-[65vh] max-w-full object-contain"
            />
            <span className="pointer-events-none absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-1 text-[10.5px] font-medium text-white opacity-0 backdrop-blur-xs transition-opacity group-hover:opacity-100">
              <ZoomIn className="h-3 w-3" />
              点击放大
            </span>
          </button>
          <div className="mt-2.5 text-[11px] text-subtle">
            点击图片可全屏放大与拖拽查看 · {formatSize(file.sizeBytes)}
          </div>
          {lightboxOpen && <PreviewImageGallery
            key={file.path}
            turns={replyTurns}
            base={cwd}
            path={file.path}
            url={imgSrc}
            caption={fileName}
            subtitle={formatSize(file.sizeBytes)}
            close={() => setLightboxOpen(false)}
            onOpenExternal={handleFallbackOpen}
          />}
        </div>
      );
    }

    // 3. PDF 内嵌预览
    if (isPdfInline && file.dataBase64) {
      return (
        <Suspense fallback={<LazyFallback label="正在加载 PDF 渲染器…" />}>
          <PdfPreview
            dataBase64={file.dataBase64}
            fileName={fileName}
            onFallbackOpen={handleFallbackOpen}
          />
        </Suspense>
      );
    }

    // 4. Word (.docx) 内嵌预览
    if (isDocx && file.dataBase64) {
      return (
        <Suspense fallback={<LazyFallback label="正在加载 Word 解析器…" />}>
          <DocxPreview dataBase64={file.dataBase64} onFallbackOpen={handleFallbackOpen} />
        </Suspense>
      );
    }

    // 5. PPT (.pptx) 内嵌预览
    if (isPptx && file.dataBase64) {
      return (
        <Suspense fallback={<LazyFallback label="正在加载 PPT 解析器…" />}>
          <PptxPreview dataBase64={file.dataBase64} onFallbackOpen={handleFallbackOpen} />
        </Suspense>
      );
    }

    // 6. Excel (.xlsx) 内嵌预览
    if (isXlsx && file.dataBase64) {
      return (
        <SpreadsheetPreview
          dataBase64={file.dataBase64}
          onFallbackOpen={handleFallbackOpen}
        />
      );
    }

    // 7. 视频 / 音频内嵌播放
    if (isVideoInline && file.dataBase64) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 bg-surface-elevated/35 p-4">
          <video
            controls
            src={`data:${file.mimeType || "video/mp4"};base64,${file.dataBase64}`}
            className="max-h-full max-w-full rounded-xl border border-border bg-black shadow-sm"
          />
        </div>
      );
    }

    if (isAudioInline && file.dataBase64) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
          <FileTypeIcon path={file.path} className="h-14 w-14" />
          <div className="text-sm font-semibold text-foreground">{fileName}</div>
          <audio
            controls
            src={`data:${file.mimeType || "audio/mpeg"};base64,${file.dataBase64}`}
            className="w-full max-w-sm"
          />
        </div>
      );
    }

    // 8. 不支持内嵌或超大 / 旧版 Office / 二进制文件兜底卡片
    if (kind === "pdf" || kind === "binary") {
      const legacyHint =
        ext === "doc" || ext === "ppt" || ext === "xls"
          ? `旧版 .${ext} 二进制格式暂不支持内嵌排版，可直接调用系统应用完整查看。`
          : file.truncated
            ? "文件超过 25 MB 内嵌预览上限，可点击下方按钮使用系统默认应用打开。"
            : kind === "pdf"
              ? "点击下方按钮将使用系统「预览」高清打开该 PDF 文档。"
              : "该格式为二进制或归档文件，无法直接按文本预览。";
      return (
        <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-surface-elevated/80 ring-1 ring-border/80">
            <FileTypeIcon path={file.path} className="h-9 w-9" />
          </div>
          <div className="max-w-sm space-y-1">
            <div className="break-all text-sm font-semibold text-foreground">{fileName}</div>
            <div className="text-xs text-muted">
              {formatLabel} · {formatSize(file.sizeBytes)}
            </div>
            <div className="break-all pt-1 font-mono text-[10.5px] text-subtle">{file.path}</div>
          </div>
          <p className="max-w-xs text-xs leading-relaxed text-subtle">{legacyHint}</p>
          {binaryFallbackAction ??
            (handleFallbackOpen && (
              <button
                type="button"
                onClick={handleFallbackOpen}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-medium text-accent-fg shadow-xs transition-colors hover:bg-accent-hover"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>{kind === "pdf" ? "用系统预览打开 PDF" : "用系统应用打开"}</span>
              </button>
            ))}
        </div>
      );
    }

    // 9. HTML 沙箱预览 / 源码切换
    if (isHtml && !effectiveRaw) {
      return (
        <HtmlPreview
          html={file.content}
          title={fileName}
          onOpenExternal={handleFallbackOpen}
        />
      );
    }

    // 10. CSV / TSV 表格预览 / 源码切换
    if (isCsv && !effectiveRaw) {
      return (
        <SpreadsheetPreview
          csvText={file.content}
          delimiter={ext === "tsv" ? "\t" : ","}
        />
      );
    }

    // 11. Markdown 排版预览 / 源码切换
    if (isMarkdown && !effectiveRaw) {
      return (
        <div className="h-full overflow-auto px-4 py-3 text-foreground">
          <MarkdownRenderer
            content={file.content}
            baseDir={baseDir}
            onFileClick={onOpenFile}
          />
          {file.truncated && (
            <div className="mt-3 rounded-lg bg-warning/10 px-3 py-2 text-[11px] text-warning">
              文件较大，当前仅预览前 256 KB，可点击「系统打开」查看完整内容。
            </div>
          )}
        </div>
      );
    }

    // 12. 纯文本（txt / log）舒适排版
    if (isPlainProse) {
      return (
        <div className="h-full overflow-auto p-3.5">
          <pre className="m-0 whitespace-pre-wrap break-words font-sans text-[12.5px] leading-relaxed text-foreground">
            {file.content}
          </pre>
          {file.truncated && (
            <div className="mt-3 rounded-lg bg-warning/10 px-3 py-2 text-[11px] text-warning">
              文件较大，当前仅预览前 256 KB。
            </div>
          )}
        </div>
      );
    }

    // 13. 代码 / JSON / YAML / TOML / INI / 配置等（语法高亮 + 行号）
    return (
      <div className="h-full overflow-auto bg-background">
        <CodePreview
          code={file.content}
          filePath={file.path}
          wrap={wrapLines}
        />
        {file.truncated && (
          <div className="border-t border-border bg-warning/10 px-3 py-2 text-[11px] text-warning">
            文件较大，当前仅预览前 256 KB，可点击「系统打开」查看完整文件。
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {showHeader && (
        <div className="fc-preview-head flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface-elevated/60 px-3 py-1.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-1.5">
            <FileTypeIcon
              path={file.path}
              isDirectory={kind === "directory"}
              className="h-3.5 w-3.5 shrink-0"
            />
            <span className="truncate font-mono text-foreground" title={file.path}>
              {fileName}
            </span>
            {kind !== "directory" && (
              <span className="hidden shrink-0 rounded bg-surface px-1.5 py-0.2 text-[10px] text-subtle ring-1 ring-border/70 sm:inline">
                {formatLabel}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {canTogglePreviewRaw && rawModeOverride === undefined && (
              <button
                type="button"
                onClick={() => setRawMode((v) => !v)}
                className="rounded-md border border-border bg-surface px-1.5 py-0.5 text-[10.5px] text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                {rawMode ? "预览" : "源码"}
              </button>
            )}
            {isCodeText && (
              <button
                type="button"
                onClick={() => setWrapLines((v) => !v)}
                className={`inline-flex items-center rounded-md p-1 transition-colors ${
                  wrapLines
                    ? "bg-accent-subtle text-accent"
                    : "text-muted hover:bg-surface-hover hover:text-foreground"
                }`}
                title={wrapLines ? "取消自动换行" : "自动换行"}
              >
                <WrapText className="h-3 w-3" />
              </button>
            )}
            {kind === "text" && (
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center rounded-md p-1 text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                title="复制文件内容"
              >
                {copied ? (
                  <Check className="h-3 w-3 text-success" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            )}
            {kind === "image" && file.dataBase64 && (
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-1.5 py-0.5 text-[10.5px] text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                title="放大查看图片"
              >
                <ZoomIn className="h-3 w-3" />
                <span>放大</span>
              </button>
            )}
            {handleFallbackOpen && (
              <button
                type="button"
                onClick={handleFallbackOpen}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-1.5 py-0.5 text-[10.5px] text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                title="使用系统默认应用打开"
              >
                <ExternalLink className="h-3 w-3" />
                <span>系统打开</span>
              </button>
            )}
            <span className="tabular-nums text-subtle">
              {formatSize(file.sizeBytes)}
              {file.truncated ? "（部分）" : ""}
            </span>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-hidden">{renderBody()}</div>
    </div>
  );
};
