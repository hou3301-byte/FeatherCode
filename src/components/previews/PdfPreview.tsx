import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, ZoomIn, ZoomOut } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

interface PdfPreviewProps {
  dataBase64: string;
  fileName: string;
  onFallbackOpen?: () => void;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const PdfPageCanvas: React.FC<{
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
}> = ({ pdf, pageNumber, scale }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendering, setRendering] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel?: () => void; promise: Promise<void> } | null = null;

    setRendering(true);
    void pdf
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled || !canvasRef.current) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        renderTask = page.render({
          canvasContext: ctx,
          canvas,
          viewport,
        }) as { cancel?: () => void; promise: Promise<void> };
        return renderTask.promise;
      })
      .then(() => {
        if (!cancelled) setRendering(false);
      })
      .catch(() => {
        if (!cancelled) setRendering(false);
      });

    return () => {
      cancelled = true;
      renderTask?.cancel?.();
    };
  }, [pdf, pageNumber, scale]);

  return (
    <div className="relative mx-auto overflow-hidden rounded-lg border border-border/75 bg-white shadow-sm">
      {rendering && (
        <div className="absolute inset-0 flex items-center justify-center bg-white/80 text-xs text-subtle">
          <Loader2 className="h-4 w-4 animate-spin text-accent" />
        </div>
      )}
      <canvas ref={canvasRef} className="block max-w-full" />
    </div>
  );
};

export const PdfPreview: React.FC<PdfPreviewProps> = ({ dataBase64, onFallbackOpen }) => {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [scale, setScale] = useState(1.15);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: { destroy: () => Promise<void> } | null = null;
    setLoading(true);
    setError(null);
    setPageNumber(1);

    void import("pdfjs-dist")
      .then(async (pdfjs) => {
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        const data = base64ToUint8Array(dataBase64);
        const task = pdfjs.getDocument({ data });
        loadingTask = task;
        const doc = await task.promise;
        if (cancelled) {
          await task.destroy();
          return;
        }
        setPdf(doc);
        setNumPages(doc.numPages);

        // 根据容器宽度自动适配初始缩放比，避免右侧窄栏横向溢出
        try {
          const firstPage = await doc.getPage(1);
          const baseVp = firstPage.getViewport({ scale: 1 });
          const availWidth = containerRef.current?.clientWidth
            ? Math.max(240, containerRef.current.clientWidth - 36)
            : 460;
          const fitScale = Math.min(1.6, Math.max(0.5, Number((availWidth / baseVp.width).toFixed(2))));
          if (!cancelled) setScale(fitScale);
        } catch {
          // 保持默认缩放
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "PDF 解析失败");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [dataBase64]);

  return (
    <div ref={containerRef} className="flex h-full min-h-0 flex-col bg-surface-elevated/45">
      {/* 控制栏 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-surface px-3 py-1.5 text-[11px]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!pdf || pageNumber <= 1}
            onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
            className="rounded-md p-1 text-muted transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-40"
            title="上一页"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[54px] text-center font-mono tabular-nums text-foreground">
            {numPages > 0 ? `${pageNumber} / ${numPages}` : "- / -"}
          </span>
          <button
            type="button"
            disabled={!pdf || pageNumber >= numPages}
            onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
            className="rounded-md p-1 text-muted transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-40"
            title="下一页"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.4, Number((s - 0.15).toFixed(2))))}
            className="rounded-md p-1 text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
            title="缩小"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[38px] text-center font-mono tabular-nums text-muted">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(3, Number((s + 0.15).toFixed(2))))}
            className="rounded-md p-1 text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
            title="放大"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 内容区 */}
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            <span>正在渲染 PDF…</span>
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center text-xs text-muted">
            <div className="text-danger">PDF 预览失败：{error}</div>
            {onFallbackOpen && (
              <button
                type="button"
                onClick={onFallbackOpen}
                className="rounded-xl bg-accent px-3.5 py-1.5 font-medium text-accent-fg hover:bg-accent-hover"
              >
                用系统预览打开
              </button>
            )}
          </div>
        ) : pdf ? (
          <div className="flex flex-col items-center gap-3">
            <PdfPageCanvas pdf={pdf} pageNumber={pageNumber} scale={scale} />
            {numPages > 1 && (
              <div className="flex flex-wrap items-center justify-center gap-1 pt-1">
                {Array.from({ length: Math.min(numPages, 20) }, (_, i) => i + 1).map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setPageNumber(n)}
                    className={`min-w-[24px] rounded-md px-1.5 py-0.5 font-mono text-[10.5px] transition-colors ${
                      n === pageNumber
                        ? "bg-accent font-medium text-accent-fg"
                        : "bg-surface text-muted hover:bg-surface-hover hover:text-foreground"
                    }`}
                  >
                    {n}
                  </button>
                ))}
                {numPages > 20 && (
                  <span className="px-1 text-[10.5px] text-subtle">… 共 {numPages} 页</span>
                )}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
};
