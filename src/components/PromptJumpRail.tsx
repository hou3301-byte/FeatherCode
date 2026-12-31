import React, { useCallback, useEffect, useRef, useState } from "react";
import { ListOrdered, X } from "lucide-react";
import type { ThreadItem, TurnRecord } from "@/types/codex";

export interface PromptAnchorItem {
  /** DOM 节点上的 data-prompt-anchor 值 */
  anchorId: string;
  /** 从 1 开始的提问序号 */
  index: number;
  /** 精炼后的提问预览文本 */
  preview: string;
  /** 是否为较长提问（决定轨道上显示竖胶囊还是圆点） */
  isLong: boolean;
}

/** 从单个 userMessage ThreadItem 提取纯文本 */
export function extractUserMessageText(item: ThreadItem): string {
  const fromContent = (item.content ?? [])
    .filter((c) => c.type === "text" && c.text)
    .map((c) => c.text ?? "")
    .join("\n")
    .trim();
  if (fromContent) return fromContent;
  if (item.text?.trim()) return item.text.trim();
  const hasImage = (item.content ?? []).some((c) => c.type === "image" || c.type === "localImage");
  return hasImage ? "[图片附件]" : "";
}

/** 从 TurnRecord 列表提取问题跳转锚点（供移动端或标准轮次列表复用） */
export function extractTurnPromptAnchors(turns: TurnRecord[]): PromptAnchorItem[] {
  const result: PromptAnchorItem[] = [];
  for (const turn of turns) {
    const userItems = (turn.items ?? []).filter((it) => it.type === "userMessage");
    if (userItems.length === 0) continue;
    const combined = userItems
      .map(extractUserMessageText)
      .filter(Boolean)
      .join("\n")
      .trim();
    if (!combined) continue;
    const singleLine = combined.replace(/\s+/g, " ").trim();
    result.push({
      anchorId: turn.id,
      index: result.length + 1,
      preview: singleLine.length > 96 ? `${singleLine.slice(0, 96)}…` : singleLine,
      isLong: combined.length >= 60 || combined.includes("\n"),
    });
  }
  return result;
}

/** 一次扫描容器内全部 [data-prompt-anchor] 节点，避免 CSS.escape 在数字开头 UUIDv7 等 ID 上的选择器问题 */
function collectAnchorNodes(container: HTMLElement): Map<string, HTMLElement> {
  const map = new Map<string, HTMLElement>();
  const nodes = container.querySelectorAll<HTMLElement>("[data-prompt-anchor]");
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    const id = node.getAttribute("data-prompt-anchor");
    if (id) map.set(id, node);
  }
  return map;
}

interface PromptJumpRailProps {
  anchors: PromptAnchorItem[];
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  variant: "desktop" | "mobile";
  /** 可选：父容器 onScroll 递增的信号，双保险保证滚动实时同步 */
  scrollSignal?: number;
  /** 在跳转到目标锚点前执行（例如桌面端展开更早折叠消息、关闭自动贴底） */
  onBeforeJump?: (anchorId: string) => void;
}

export const PromptJumpRail: React.FC<PromptJumpRailProps> = ({
  anchors,
  scrollContainerRef,
  variant,
  scrollSignal = 0,
  onBeforeJump,
}) => {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [desktopHoverOpen, setDesktopHoverOpen] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const railContainerRef = useRef<HTMLDivElement | null>(null);
  const dotRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const jumpLockUntilRef = useRef<number>(0);

  // 根据当前滚动位置计算正在阅读的问题锚点
  const syncActiveAnchor = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || anchors.length === 0) return;
    // 点击平滑跳转动画期间暂不覆盖用户刚选中的目标锚点
    if (Date.now() < jumpLockUntilRef.current) return;

    const nodeMap = collectAnchorNodes(container);
    const renderedAnchors = anchors.filter((a) => nodeMap.has(a.anchorId));
    if (renderedAnchors.length === 0) return;

    // 滚动到极底部（<= 16px）且确实存在可滚距离时，高亮最后一个问题
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    if (maxScroll > 20 && maxScroll - container.scrollTop <= 16) {
      setActiveId(renderedAnchors[renderedAnchors.length - 1].anchorId);
      return;
    }

    const containerRect = container.getBoundingClientRect();
    // 判定基准线：视口顶部偏下约 32% 处，上下滑动切换自然跟手
    const probeY = containerRect.top + Math.min(200, Math.max(72, containerRect.height * 0.32));

    let bestId = renderedAnchors[0].anchorId;
    for (const item of renderedAnchors) {
      const node = nodeMap.get(item.anchorId);
      if (!node) continue;
      const top = node.getBoundingClientRect().top;
      if (top <= probeY) {
        bestId = item.anchorId;
      } else {
        break;
      }
    }
    setActiveId(bestId);
  }, [anchors, scrollContainerRef]);

  // 直接绑定容器 scroll 监听（含父容器 ResizeObserver）
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || anchors.length < 2) return;

    let rafId = 0;
    const scheduleSync = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        syncActiveAnchor();
      });
    };

    syncActiveAnchor();
    container.addEventListener("scroll", scheduleSync, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(scheduleSync);
      ro.observe(container);
    }
    return () => {
      container.removeEventListener("scroll", scheduleSync);
      ro?.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [anchors, scrollContainerRef, syncActiveAnchor]);

  // 响应父组件 onScroll 传入的 scrollSignal（避免 ref 挂载时序漏绑）
  useEffect(() => {
    if (anchors.length < 2) return;
    syncActiveAnchor();
  }, [scrollSignal, anchors.length, syncActiveAnchor]);

  // 轨道圆点很多时，仅在轨道自身容器内调整 scrollTop（避免 scrollIntoView 波及外层对话滚动）
  useEffect(() => {
    if (!activeId || variant !== "desktop") return;
    const rail = railContainerRef.current;
    const dot = dotRefs.current.get(activeId);
    if (!rail || !dot) return;
    const railTop = rail.scrollTop;
    const railBottom = railTop + rail.clientHeight;
    const dotTop = dot.offsetTop;
    const dotBottom = dotTop + dot.offsetHeight;
    if (dotTop < railTop) {
      rail.scrollTop = Math.max(0, dotTop - 8);
    } else if (dotBottom > railBottom) {
      rail.scrollTop = Math.max(0, dotBottom - rail.clientHeight + 8);
    }
  }, [activeId, variant]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  const jumpToAnchor = useCallback(
    (anchorId: string) => {
      onBeforeJump?.(anchorId);
      setActiveId(anchorId);
      setMobileSheetOpen(false);
      setDesktopHoverOpen(false);
      jumpLockUntilRef.current = Date.now() + 450;

      const attemptScroll = (retries: number) => {
        const container = scrollContainerRef.current;
        if (!container) return;
        const target = collectAnchorNodes(container).get(anchorId);
        if (!target) {
          if (retries > 0) {
            requestAnimationFrame(() => attemptScroll(retries - 1));
          }
          return;
        }
        const cRect = container.getBoundingClientRect();
        const tRect = target.getBoundingClientRect();
        const nextTop = Math.max(0, container.scrollTop + (tRect.top - cRect.top) - 16);
        container.scrollTo({ top: nextTop, behavior: "smooth" });

        // 跳转后给予轻微呼吸高亮提示，便于立刻找到位置
        target.classList.add("ring-2", "ring-accent/45", "rounded-2xl", "transition-shadow");
        window.setTimeout(() => {
          target.classList.remove("ring-2", "ring-accent/45", "rounded-2xl");
        }, 1200);
      };

      requestAnimationFrame(() => attemptScroll(8));
    },
    [onBeforeJump, scrollContainerRef]
  );

  // 少于 2 个提问时不展示，避免打扰空白/单轮对话
  if (anchors.length < 2) return null;

  const currentActiveId = activeId ?? anchors[anchors.length - 1].anchorId;

  if (variant === "mobile") {
    return (
      <>
        {/* 右侧极窄圆点时间线轨：不遮挡正文，轻点弹出问题目录 */}
        <button
          type="button"
          onClick={() => setMobileSheetOpen(true)}
          aria-label="打开会话问题目录"
          className="absolute right-0.5 top-1/2 z-20 flex max-h-[58%] -translate-y-1/2 flex-col items-center gap-1.5 overflow-hidden rounded-full px-1.5 py-2.5 active:bg-surface-hover/80"
        >
          {anchors.slice(-24).map((item) => {
            const isActive = item.anchorId === currentActiveId;
            return (
              <span
                key={item.anchorId}
                className={`block rounded-full transition-all duration-150 ${
                  item.isLong ? "h-3 w-1" : "h-1.5 w-1.5"
                } ${
                  isActive
                    ? "scale-125 bg-accent"
                    : "bg-foreground/22"
                }`}
              />
            );
          })}
        </button>

        {/* 移动端问题目录底部抽屉 */}
        {mobileSheetOpen && (
          <div
            className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 backdrop-blur-[1px]"
            onClick={() => setMobileSheetOpen(false)}
          >
            <div
              className="flex max-h-[72dvh] flex-col rounded-t-3xl border-t border-border bg-background shadow-2xl"
              style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mt-2.5 h-1 w-9 rounded-full bg-border-strong" />
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <ListOrdered className="h-4 w-4 text-accent" />
                  <span>跳转到问题</span>
                  <span className="rounded-full bg-surface-elevated px-2 py-0.5 font-mono text-[11px] font-medium text-muted">
                    {anchors.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileSheetOpen(false)}
                  className="rounded-full p-1 text-subtle hover:bg-surface-hover hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-2">
                <div className="space-y-1">
                  {anchors.map((item) => {
                    const isActive = item.anchorId === currentActiveId;
                    return (
                      <button
                        key={item.anchorId}
                        type="button"
                        onClick={() => jumpToAnchor(item.anchorId)}
                        className={`flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors ${
                          isActive
                            ? "bg-accent-subtle text-foreground"
                            : "text-foreground/85 active:bg-surface-hover"
                        }`}
                      >
                        <span
                          className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-semibold ${
                            isActive
                              ? "bg-accent text-accent-fg"
                              : "bg-surface-elevated text-muted"
                          }`}
                        >
                          {item.index}
                        </span>
                        <span className="line-clamp-2 text-[13.5px] leading-snug">
                          {item.preview}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  // 桌面端：右侧精致圆点/竖胶囊时间线 + 悬停展开问题目录浮层
  const handleEnter = () => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setDesktopHoverOpen(true);
  };

  const handleLeave = () => {
    closeTimerRef.current = window.setTimeout(() => {
      setDesktopHoverOpen(false);
    }, 160);
  };

  return (
    <div
      className="pointer-events-auto absolute right-2 top-1/2 z-20 flex -translate-y-1/2 items-center"
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
    >
      {/* 悬停浮出的问题跳转卡片 */}
      {desktopHoverOpen && (
        <div className="mr-2 flex max-h-[60vh] w-72 flex-col overflow-hidden rounded-2xl border border-border-strong bg-surface/95 shadow-lg backdrop-blur-md">
          <div className="flex items-center justify-between border-b border-border/80 px-3 py-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-muted">
              <ListOrdered className="h-3.5 w-3.5 text-accent" />
              会话提问导航
            </span>
            <span className="font-mono text-[10.5px] text-subtle">{anchors.length} 条</span>
          </div>
          <div className="overflow-y-auto p-1.5">
            {anchors.map((item) => {
              const isActive = item.anchorId === currentActiveId;
              return (
                <button
                  key={item.anchorId}
                  type="button"
                  onClick={() => jumpToAnchor(item.anchorId)}
                  className={`group flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                    isActive
                      ? "bg-accent-subtle/90 font-medium text-foreground"
                      : "text-muted hover:bg-surface-hover hover:text-foreground"
                  }`}
                >
                  <span
                    className={`mt-0.5 shrink-0 font-mono text-[10.5px] ${
                      isActive ? "font-semibold text-accent" : "text-subtle group-hover:text-muted"
                    }`}
                  >
                    {String(item.index).padStart(2, "0")}
                  </span>
                  <span className="line-clamp-2 leading-snug">{item.preview}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 右侧圆点与竖胶囊指示轨 */}
      <div
        ref={railContainerRef}
        className="flex max-h-[64vh] flex-col items-center gap-2 overflow-y-auto rounded-full px-1.5 py-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        aria-label="会话问题跳转导航"
      >
        {anchors.map((item) => {
          const isActive = item.anchorId === currentActiveId;
          return (
            <button
              key={item.anchorId}
              ref={(el) => {
                if (el) dotRefs.current.set(item.anchorId, el);
                else dotRefs.current.delete(item.anchorId);
              }}
              type="button"
              onClick={() => jumpToAnchor(item.anchorId)}
              title={`#${item.index} ${item.preview}`}
              aria-label={`跳转到第 ${item.index} 个问题`}
              className="group flex items-center justify-center p-0.5"
            >
              <span
                className={`block rounded-full transition-all duration-150 ${
                  item.isLong ? "h-3.5 w-1.5" : "h-2 w-2"
                } ${
                  isActive
                    ? "scale-125 bg-accent shadow-xs"
                    : "bg-foreground/22 group-hover:scale-125 group-hover:bg-foreground/55"
                }`}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
};
