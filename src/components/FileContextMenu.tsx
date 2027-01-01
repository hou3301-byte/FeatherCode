import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, FileCode2, FolderOpen } from "lucide-react";

export interface FileContextMenuState {
  x: number;
  y: number;
  path: string;
  relativePath?: string | null;
  isDirectory?: boolean;
}

interface FileContextMenuProps {
  menu: FileContextMenuState | null;
  canRevealInFinder: boolean;
  onClose: () => void;
  onCopyPath: (path: string, label?: string) => void;
  onRevealInFinder?: (path: string) => void;
}

/**
 * 文件树与代码变更列表共用右键菜单：
 * 支持复制绝对路径、复制相对路径（在工作区内时）与在 macOS 访达中显示。
 */
export const FileContextMenu: React.FC<FileContextMenuProps> = ({
  menu,
  canRevealInFinder,
  onClose,
  onCopyPath,
  onRevealInFinder,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!menu) {
      setPos(null);
      return;
    }
    const el = ref.current;
    const width = el?.offsetWidth ?? 196;
    const height = el?.offsetHeight ?? 116;
    const left = Math.max(8, Math.min(menu.x, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(menu.y, window.innerHeight - height - 8));
    setPos({ left, top });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      onClose();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const closeOnWindow = () => onClose();
    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("scroll", closeOnWindow, true);
    window.addEventListener("blur", closeOnWindow);
    window.addEventListener("resize", closeOnWindow);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("scroll", closeOnWindow, true);
      window.removeEventListener("blur", closeOnWindow);
      window.removeEventListener("resize", closeOnWindow);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const showRelative = Boolean(menu.relativePath && menu.relativePath !== menu.path);
  const revealEnabled = canRevealInFinder && Boolean(onRevealInFinder);

  const node = (
    <div
      ref={ref}
      role="menu"
      aria-label="文件操作菜单"
      style={{
        left: pos?.left ?? menu.x,
        top: pos?.top ?? menu.y,
      }}
      onContextMenu={(e) => e.preventDefault()}
      className="fc-popover-card fixed z-[220] min-w-[188px] rounded-xl border border-border bg-surface p-1 text-[12.5px] text-foreground shadow-xl"
    >
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onCopyPath(menu.path, "已复制路径");
          onClose();
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-surface-hover"
      >
        <Copy className="size-3.5 shrink-0 text-muted" />
        <span>复制路径</span>
      </button>

      {showRelative && menu.relativePath && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onCopyPath(menu.relativePath!, "已复制相对路径");
            onClose();
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-surface-hover"
        >
          <FileCode2 className="size-3.5 shrink-0 text-muted" />
          <span>复制相对路径</span>
        </button>
      )}

      <div className="my-1 h-px bg-border/80" />

      <button
        type="button"
        role="menuitem"
        disabled={!revealEnabled}
        title={revealEnabled ? "在 macOS 访达中定位该项" : "当前路径位于远程环境，无法在本地访达中打开"}
        onClick={() => {
          if (!revealEnabled) return;
          onRevealInFinder?.(menu.path);
          onClose();
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45"
      >
        <FolderOpen className="size-3.5 shrink-0 text-muted" />
        <span>在访达中打开</span>
      </button>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(node, document.body);
  }
  return node;
};
