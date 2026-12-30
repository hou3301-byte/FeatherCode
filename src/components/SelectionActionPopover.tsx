import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MessageSquarePlus, Quote } from "lucide-react";

export interface SelectionQuotePayload {
  text: string;
  source?: string;
  turnId?: string;
}

interface SelectionActionPopoverProps {
  onAddToChat: (payload: SelectionQuotePayload) => void;
  onAskInSideChat: (payload: SelectionQuotePayload) => void;
}

interface PopoverAnchor {
  text: string;
  source?: string;
  turnId?: string;
  centerX: number;
  rectTop: number;
  rectBottom: number;
}

function findQuoteZone(node: Node | null): { zone: HTMLElement; turnId?: string } | null {
  let cur: Node | null = node;
  let turnId: string | undefined;
  let zone: HTMLElement | null = null;
  while (cur) {
    if (cur instanceof HTMLElement) {
      const tag = cur.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || cur.isContentEditable) {
        return null;
      }
      if (!turnId && cur.hasAttribute("data-turn-id")) {
        turnId = cur.getAttribute("data-turn-id") || undefined;
      }
      if (!zone && cur.hasAttribute("data-selection-quote-zone")) {
        zone = cur;
      }
    }
    cur = cur.parentNode;
  }
  return zone ? { zone, turnId } : null;
}

export const SelectionActionPopover: React.FC<SelectionActionPopoverProps> = ({
  onAddToChat,
  onAskInSideChat,
}) => {
  const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const computeSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setAnchor(null);
        return;
      }
      const rawText = sel.toString().trim();
      if (rawText.length < 2) {
        setAnchor(null);
        return;
      }

      const found = findQuoteZone(sel.anchorNode) ?? findQuoteZone(sel.focusNode);
      if (!found) {
        setAnchor(null);
        return;
      }

      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setAnchor(null);
        return;
      }

      const source = found.zone.getAttribute("data-selection-quote-zone") || undefined;
      setAnchor({
        text: rawText.slice(0, 6000),
        source,
        turnId: found.turnId,
        centerX: rect.left + rect.width / 2,
        rectTop: rect.top,
        rectBottom: rect.bottom,
      });
    };

    const handleMouseUp = () => {
      window.setTimeout(computeSelection, 10);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAnchor(null);
        return;
      }
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        window.setTimeout(computeSelection, 10);
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-selection-popover]")) return;
      setAnchor(null);
    };

    const handleScroll = () => {
      setAnchor(null);
    };

    document.addEventListener("mouseup", handleMouseUp);
    document.addEventListener("keyup", handleKeyUp);
    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("mouseup", handleMouseUp);
      document.removeEventListener("keyup", handleKeyUp);
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, []);

  // 测量实际宽度并按整数像素定位（不使用 transform/backdrop-blur，彻底消除 WKWebView 字体发糊）
  useLayoutEffect(() => {
    if (!anchor) {
      setPos(null);
      return;
    }
    const width = boxRef.current?.offsetWidth ?? 252;
    const height = boxRef.current?.offsetHeight ?? 34;
    const rawLeft = anchor.centerX - width / 2;
    const clampedLeft = Math.round(
      Math.max(12, Math.min(window.innerWidth - width - 12, rawLeft))
    );
    const preferTop = anchor.rectTop - height - 8;
    const clampedTop = Math.round(
      preferTop >= 52 ? preferTop : Math.min(window.innerHeight - height - 12, anchor.rectBottom + 8)
    );
    setPos({ left: clampedLeft, top: clampedTop });
  }, [anchor]);

  if (!anchor) return null;

  const trigger = (fn: (p: SelectionQuotePayload) => void) => {
    const payload: SelectionQuotePayload = {
      text: anchor.text,
      source: anchor.source,
      turnId: anchor.turnId,
    };
    setAnchor(null);
    window.getSelection()?.removeAllRanges();
    fn(payload);
  };

  return (
    <div
      ref={boxRef}
      data-selection-popover="true"
      style={{
        left: `${pos ? pos.left : Math.round(anchor.centerX - 126)}px`,
        top: `${pos ? pos.top : Math.round(anchor.rectTop - 42)}px`,
        opacity: pos ? 1 : 0,
      }}
      className="fixed z-50 flex items-center overflow-hidden rounded-full border border-border-strong bg-surface text-xs font-medium text-foreground shadow-[0_6px_20px_rgba(20,20,19,0.12)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.45)]"
    >
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => trigger(onAddToChat)}
        className="inline-flex items-center gap-1.5 whitespace-nowrap px-3.5 py-1.5 text-foreground transition-colors hover:bg-surface-hover active:bg-surface-elevated"
      >
        <Quote className="h-3 w-3 text-accent" />
        <span>添加到对话</span>
      </button>
      <span className="h-3.5 w-px bg-border-strong" aria-hidden="true" />
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => trigger(onAskInSideChat)}
        className="inline-flex items-center gap-1.5 whitespace-nowrap px-3.5 py-1.5 text-foreground transition-colors hover:bg-surface-hover active:bg-surface-elevated"
      >
        <MessageSquarePlus className="h-3 w-3 text-accent" />
        <span>在侧边聊天中提问</span>
      </button>
    </div>
  );
};
