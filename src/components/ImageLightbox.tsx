import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, ExternalLink, Maximize2, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";

interface ImageLightboxProps {
  open: boolean;
  src: string;
  alt: string;
  subtitle?: string;
  navigation?: { index: number; count: number; move: (by: number) => void };
  placeholder?: string;
  onClose: () => void;
  onOpenExternal?: () => void;
}

const MIN_SCALE = 0.25;
const MAX_SCALE = 5;
const ZOOM_STEP = 0.25;

/**
 * 通用高清图片放大灯箱：
 * 支持滚轮缩放、双击切换 1:1 / 适应窗口、拖拽平移、键盘 Esc/+/-/0 快捷键。
 */
export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  open,
  src,
  alt,
  subtitle,
  navigation,
  placeholder,
  onClose,
  onOpenExternal,
}) => {
  const [failed, setFailed] = useState(false);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const resetView = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  const zoomBy = useCallback((delta: number) => {
    setScale((prev) => {
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number((prev + delta).toFixed(2))));
      if (next <= 1) {
        setOffset({ x: 0, y: 0 });
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    resetView();
    setFailed(false);
    setNaturalSize(null);
  }, [open, src, resetView]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.altKey || e.metaKey || e.ctrlKey) return;
      if (navigation && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        e.stopPropagation();
        navigation.move(e.key === "ArrowLeft" ? -1 : 1);
      } else if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomBy(ZOOM_STEP);
      } else if (e.key === "-") {
        e.preventDefault();
        zoomBy(-ZOOM_STEP);
      } else if (e.key === "0") {
        e.preventDefault();
        resetView();
      }
    };
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, [open, onClose, resetView, zoomBy, navigation]);

  if (!open) return null;

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.2 : -0.2;
    zoomBy(delta);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLImageElement>) => {
    if (scale <= 1) return;
    e.preventDefault();
    e.stopPropagation();
    dragStartRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLImageElement>) => {
    if (!dragStartRef.current) return;
    setOffset({
      x: dragStartRef.current.ox + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.oy + (e.clientY - dragStartRef.current.y),
    });
  };

  const handlePointerUp = () => {
    dragStartRef.current = null;
    setDragging(false);
  };

  const content = (
    <div
      role="dialog"
      data-lightbox=""
      aria-modal="true"
      aria-label={alt}
      onClick={onClose}
      onWheel={handleWheel}
      className="fixed inset-0 z-[200] flex flex-col bg-black/88 text-white backdrop-blur-xs select-none"
    >
      {/* 顶部工具栏 */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-black/45 px-4 py-2.5 text-xs"
      >
        <div className="min-w-0">
          <div className="truncate font-medium text-white/95">{alt}</div>
          <div className="flex items-center gap-2 text-[11px] text-white/60">
            {naturalSize && (
              <span>
                {naturalSize.w} × {naturalSize.h}
              </span>
            )}
            {subtitle && <span className="truncate">{subtitle}</span>}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => zoomBy(-ZOOM_STEP)}
            className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
            title="缩小 (-)"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="min-w-[46px] text-center font-mono text-[11px] tabular-nums text-white/90">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => zoomBy(ZOOM_STEP)}
            className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
            title="放大 (+)"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={resetView}
            className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
            title="适应窗口 (0)"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setScale((s) => (s === 2 ? 1 : 2));
              setOffset({ x: 0, y: 0 });
            }}
            className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
            title="切换 200% / 适应窗口"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          {onOpenExternal && (
            <button
              type="button"
              onClick={onOpenExternal}
              className="ml-1 inline-flex items-center gap-1 rounded-lg border border-white/20 px-2 py-1 text-[11px] text-white/85 transition-colors hover:bg-white/15 hover:text-white"
              title="使用系统默认应用打开"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>系统打开</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="ml-1 rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
            title="关闭 (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 图片画布区 */}
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-5">
        {navigation && [-1, 1].map(by => {
          const Icon = by < 0 ? ChevronLeft : ChevronRight;
          const label = by < 0 ? "上一张" : "下一张";
          return <button key={by} type="button" aria-label={label} title={label + (by < 0 ? " (←)" : " (→)")}
            className={`absolute top-1/2 z-10 grid size-11 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/45 text-white transition hover:bg-black/75 ${by < 0 ? "left-4" : "right-4"}`}
            onClick={event => {event.stopPropagation();navigation.move(by);}}><Icon size={24}/></button>;
        })}
        {failed || placeholder ? <span role="status">{failed ? "图片无法显示" : placeholder}</span> : <img
          key={src}
          src={src}
          onError={() => setFailed(true)}
          alt={alt}
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth && img.naturalHeight) {
              setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
            }
          }}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (scale > 1.05) {
              resetView();
            } else {
              setScale(2);
              setOffset({ x: 0, y: 0 });
            }
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            transition: dragging ? "none" : "transform 120ms ease-out",
            cursor: scale > 1 ? (dragging ? "grabbing" : "grab") : "zoom-in",
          }}
          className="max-h-full max-w-full rounded-xl object-contain shadow-2xl"
        />}
      </div>

      <div className="shrink-0 pb-3 text-center text-[11px] text-white/45">
        {navigation && <div aria-live="polite" className="mb-1 text-[13px] tabular-nums text-white/90">{navigation.index + 1} / {navigation.count}</div>}
        {navigation && "← → 切换 · "}滚轮缩放 · 双击放大/还原 · 放大后可拖拽平移 · Esc 关闭
      </div>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(content, document.body);
  }
  return content;
};
