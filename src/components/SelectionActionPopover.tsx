import React, { useEffect, useState } from "react";

export interface SelectionQuotePayload {
  text: string;
  source?: string;
}

interface SelectionActionPopoverProps {
  onAddToChat: (payload: SelectionQuotePayload) => void;
  onAskInSideChat: (payload: SelectionQuotePayload) => void;
}

interface PopoverState {
  text: string;
  source?: string;
  left: number;
  top: number;
}

function findQuoteZone(node: Node | null): HTMLElement | null {
  let cur: Node | null = node;
  while (cur) {
    if (cur instanceof HTMLElement) {
      // 输入框内部选字不弹划词条
      const tag = cur.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || cur.isContentEditable) {
        return null;
      }
      if (cur.hasAttribute("data-selection-quote-zone")) {
        return cur;
      }
    }
    cur = cur.parentNode;
  }
  return null;
}

export const SelectionActionPopover: React.FC<SelectionActionPopoverProps> = ({
  onAddToChat,
  onAskInSideChat,
}) => {
  const [popover, setPopover] = useState<PopoverState | null>(null);

  useEffect(() => {
    const computeSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setPopover(null);
        return;
      }
      const rawText = sel.toString().trim();
      if (rawText.length < 2) {
        setPopover(null);
        return;
      }

      const zone = findQuoteZone(sel.anchorNode) ?? findQuoteZone(sel.focusNode);
      if (!zone) {
        setPopover(null);
        return;
      }

      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setPopover(null);
        return;
      }

      // 定位到选区上方居中，避免超出屏幕边界
      const estHalfWidth = 128;
      const centerX = rect.left + rect.width / 2;
      const clampedLeft = Math.max(
        estHalfWidth + 12,
        Math.min(window.innerWidth - estHalfWidth - 12, centerX)
      );
      const preferTop = rect.top - 42;
      const top = preferTop >= 52 ? preferTop : Math.min(window.innerHeight - 48, rect.bottom + 8);

      const source = zone.getAttribute("data-selection-quote-zone") || undefined;
      setPopover({
        text: rawText.slice(0, 6000),
        source,
        left: clampedLeft,
        top,
      });
    };

    const handleMouseUp = () => {
      // 等浏览器完成最终选区更新后再读取
      window.setTimeout(computeSelection, 10);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPopover(null);
        return;
      }
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        window.setTimeout(computeSelection, 10);
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-selection-popover]")) return;
      setPopover(null);
    };

    const handleScroll = () => {
      setPopover(null);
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

  if (!popover) return null;

  const trigger = (fn: (p: SelectionQuotePayload) => void) => {
    const payload: SelectionQuotePayload = { text: popover.text, source: popover.source };
    setPopover(null);
    window.getSelection()?.removeAllRanges();
    fn(payload);
  };

  return (
    <div
      data-selection-popover="true"
      style={{
        left: `${popover.left}px`,
        top: `${popover.top}px`,
        transform: "translateX(-50%)",
      }}
      className="fixed z-50 flex items-center overflow-hidden rounded-full border border-white/15 bg-[#232220] text-[12.5px] font-medium text-[#f5f3ef] shadow-xl backdrop-blur-md"
    >
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => trigger(onAddToChat)}
        className="whitespace-nowrap px-3.5 py-1.5 transition-colors hover:bg-white/12 active:bg-white/18"
      >
        添加到对话
      </button>
      <span className="h-4 w-px bg-white/15" aria-hidden="true" />
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => trigger(onAskInSideChat)}
        className="whitespace-nowrap px-3.5 py-1.5 transition-colors hover:bg-white/12 active:bg-white/18"
      >
        在侧边聊天中提问
      </button>
    </div>
  );
};
