import { ForkChatButton } from "@/features/chat/ForkChatButton";
import { AgentIcon } from "@/components/AgentIcon";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  Check,
  ChevronRight,
  Copy,
  FileDiff,
  Loader2,
  MessageSquarePlus,
  Minimize2,
  Quote,
} from "lucide-react";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { MarkdownRenderer, ReplyImageScope } from "@/components/MarkdownRenderer";
import { extractTurnPromptAnchors, PromptJumpRail } from "@/components/PromptJumpRail";
import {
  summarizeTurnFileChanges,
  summarizeTurnsFileChanges,
  type TurnFileSummary,
} from "@/features/diff/fileChangesSummary";
import { TurnExecutionPanel } from "@/features/tools/TurnExecutionPanel";
import { buildTurnRenderBlocks } from "@/features/tools/toolAggregator";
import { formatMessageTime, resolveTurnTimestamps } from "@/i18n/zhCN";
import type { AgentKind, ThreadItem, TurnRecord } from "@/types/codex";

interface MobileChatStreamProps {
  turns: TurnRecord[];
  streamingDelta: string;
  agentKind: AgentKind;
  threadId: string | null;
  cwd?: string | null;
  loadingThread?: boolean;
  loadingMoreTurns?: boolean;
  hasMoreTurns?: boolean;
  hiddenTurnCount?: number;
  onLoadMoreTurns?: () => void;
  onOpenDiffSheet: (turnDiff?: string) => void;
  onOpenFile: (path: string) => void;
  onQuoteTurn?: (turnId: string, answerText: string) => void;
  onForkTurn?: (turnId: string) => Promise<void>;
  onSideAskTurn?: (turnId: string, answerText: string) => void;
}

const MobileTurnFileChangesCard: React.FC<{
  summary: TurnFileSummary;
  onOpenDiffSheet: (turnDiff?: string) => void;
  onOpenFile: (path: string) => void;
}> = ({ summary, onOpenDiffSheet, onOpenFile }) => {
  const [expanded, setExpanded] = useState(summary.files.length <= 3);
  return (
    <div className="overflow-hidden rounded-xl border border-border/85 bg-surface-elevated/55">
      <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <FileDiff className="h-4 w-4 shrink-0 text-accent" />
          <span className="truncate font-medium text-foreground">
            已修改 {summary.files.length} 个文件
          </span>
          {summary.totalAdded > 0 && (
            <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-success">
              +{summary.totalAdded}
            </span>
          )}
          {summary.totalRemoved > 0 && (
            <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-danger">
              -{summary.totalRemoved}
            </span>
          )}
          <ChevronRight
            className={`h-3.5 w-3.5 shrink-0 text-subtle motion-safe:transition-transform ${
              expanded ? "rotate-90" : ""
            }`}
          />
        </button>
        <button
          type="button"
          onClick={() => onOpenDiffSheet(summary.diffText)}
          className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-border bg-surface px-2.5 py-1 text-[11.5px] font-medium text-foreground active:bg-surface-hover"
        >
          审查
          <ChevronRight className="h-3.5 w-3.5 text-subtle" />
        </button>
      </div>
      {expanded && (
        <div className="max-h-44 overflow-y-auto border-t border-border/70 bg-surface/65 px-2 py-1">
          {summary.files.map((f) => (
            <button
              key={f.displayPath}
              type="button"
              onClick={() => onOpenFile(f.path)}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs active:bg-surface-hover"
            >
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <FileTypeIcon path={f.path} className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate font-mono text-[11.5px] text-foreground">
                  {f.displayPath}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                {f.added > 0 && <span className="text-success">+{f.added}</span>}
                {f.removed > 0 && <span className="text-danger">-{f.removed}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

function getMobileRunningPhaseText(turn: TurnRecord, agentKind: AgentKind): string {
  const engine = agentKind === "acp" ? "ACP" : agentKind === "agy" ? "AGY" : "Codex";
  const lastItem = turn.items[turn.items.length - 1];
  if (!lastItem) return `${engine} 正在思考中…`;
  if (lastItem.type === "reasoning") return `${engine} 正在深度思考…`;
  if (lastItem.type === "commandExecution") return `${engine} 正在执行命令…`;
  if (lastItem.type === "mcpToolCall") return `${engine} 正在调用 MCP 工具…`;
  if (lastItem.type === "fileChange") return `${engine} 正在写入文件改动…`;
  if (lastItem.type === "agentMessage") return `${engine} 正在生成回复…`;
  return `${engine} 正在执行任务…`;
}

function extractMobileUserContent(item: ThreadItem): {
  text: string;
  chips: string[];
  images: string[];
} {
  const parts: string[] = [];
  const chips: string[] = [];
  const images: string[] = [];
  for (const c of item.content ?? []) {
    if (c.type === "text" && c.text) parts.push(c.text);
    else if (c.type === "mention" && (c.name || c.path)) chips.push(`@${c.name || c.path}`);
    else if (c.type === "skill" && c.name) chips.push(`/${c.name}`);
    else if (c.type === "localImage" && c.path) chips.push(`图片: ${c.path.split("/").pop()}`);
    else if (c.type === "image") {
      if (typeof c.url === "string" && c.url.startsWith("data:image/")) {
        images.push(c.url);
      } else {
        chips.push("图片附件");
      }
    }
  }
  return { text: parts.join("\n").trim(), chips, images };
}

const MobileUserBubble: React.FC<{ item: ThreadItem; timestampMs?: number | null }> = ({
  item,
  timestampMs,
}) => {
  const { text, chips, images } = useMemo(() => extractMobileUserContent(item), [item]);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const timeInfo = useMemo(
    () => formatMessageTime(item.startedAtMs ?? item.completedAtMs ?? timestampMs),
    [item.startedAtMs, item.completedAtMs, timestampMs]
  );

  if (!text && chips.length === 0 && images.length === 0) return null;
  const isLong = text.length > 420;
  const shown = isLong && !expanded ? `${text.slice(0, 420)}…` : text;

  return (
    <div className="flex flex-col items-end pb-1">
      <div className="max-w-[88%] rounded-2xl rounded-br-md bg-user-bubble px-3.5 py-2.5 text-[14.5px] leading-relaxed text-foreground">
        {images.length > 0 && (
          <div className={`flex flex-wrap gap-2 ${text || chips.length > 0 ? "mb-2" : ""}`}>
            {images.map((src, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setPreviewImg(src)}
                className="overflow-hidden rounded-xl border border-border/80 bg-surface active:opacity-85"
                aria-label={`放大查看图片 ${idx + 1}`}
              >
                <img
                  src={src}
                  alt={`用户图片 ${idx + 1}`}
                  className="block max-h-40 max-w-[200px] object-cover"
                />
              </button>
            ))}
          </div>
        )}
        {chips.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {chips.map((c, idx) => (
              <span
                key={idx}
                className="rounded-md bg-accent-subtle px-1.5 py-0.5 font-mono text-[11px] text-accent"
              >
                {c}
              </span>
            ))}
          </div>
        )}
        {shown && <div className="whitespace-pre-wrap break-words">{shown}</div>}
        {(isLong || text.length > 30) && (
          <div className="mt-1.5 flex items-center justify-end gap-3 text-[11px] text-subtle">
            {isLong && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="font-medium text-muted hover:text-foreground"
              >
                {expanded ? "收起" : `展开全文 (${text.length} 字)`}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(text);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="inline-flex items-center gap-1 hover:text-foreground"
            >
              {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
              {copied ? "已复制" : "复制"}
            </button>
          </div>
        )}
      </div>
      {timeInfo && (
        <time
          dateTime={timeInfo.iso}
          title={timeInfo.full}
          className="mt-1 px-1 font-mono text-[10.5px] tabular-nums text-subtle/80"
        >
          {timeInfo.short}
        </time>
      )}

      {previewImg && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="图片预览"
          onClick={() => setPreviewImg(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
        >
          <img
            src={previewImg}
            alt="放大预览"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[84dvh] max-w-[92vw] rounded-2xl border border-white/15 object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};

const MobileTurnBlock: React.FC<{
  turn: TurnRecord;
  agentKind: AgentKind;
  cwd?: string | null;
  threadId: string | null;
  elapsedSec: number;
  onOpenDiffSheet: (turnDiff?: string) => void;
  onOpenFile: (path: string) => void;
  onQuoteTurn?: (turnId: string, answerText: string) => void;
  onForkTurn?: (turnId: string) => Promise<void>;
  onSideAskTurn?: (turnId: string, answerText: string) => void;
}> = React.memo(
  ({
    turn,
    agentKind,
    cwd,
    threadId,
    elapsedSec,
    onOpenDiffSheet,
    onOpenFile,
    onQuoteTurn,
    onSideAskTurn,
    onForkTurn,
  }) => {
    const [copiedAnswer, setCopiedAnswer] = useState(false);
    const isRunning = turn.status === "inProgress";
    const { blocks, hasFinalAnswer } = useMemo(
      () => buildTurnRenderBlocks(turn, agentKind),
      [turn, agentKind]
    );
    const fileSummary = useMemo(
      () => summarizeTurnFileChanges(turn, cwd, threadId),
      [turn, cwd, threadId]
    );
    const runningPhaseText = useMemo(
      () => (isRunning ? getMobileRunningPhaseText(turn, agentKind) : ""),
      [isRunning, turn, agentKind]
    );
    const streamingAnswer = isRunning && blocks.at(-1)?.kind === "answer";
    const collapsibleSummary =
      !turn.error && hasFinalAnswer && (turn.status === "completed" || streamingAnswer);

    const finalAnswerText = useMemo(
      () =>
        blocks
          .flatMap((b) => (b.kind === "answer" && b.item.text?.trim() ? [b.item.text] : []))
          .join("\n\n"),
      [blocks]
    );

    const durationSec =
      typeof turn.durationMs === "number" && turn.durationMs > 0
        ? `${(turn.durationMs / 1000).toFixed(1)}s`
        : null;
    const { startedAtMs, completedAtMs } = useMemo(
      () =>
        resolveTurnTimestamps({
          id: turn.id,
          startedAt: turn.startedAt,
          completedAt: turn.completedAt,
          durationMs: turn.durationMs,
        }),
      [turn.id, turn.startedAt, turn.completedAt, turn.durationMs]
    );
    const answerTime = useMemo(() => {
      const lastAnswer = [...blocks].reverse().find((b) => b.kind === "answer");
      return formatMessageTime(lastAnswer?.item.completedAtMs ?? completedAtMs);
    }, [blocks, completedAtMs]);

    return (
      <div className="min-w-0 max-w-full space-y-2 overflow-x-hidden">
        {/* 严格顺序：用户提问永远在顶部 → 本轮固定步骤与过程滚动区紧接其下 → 最终正文回答 */}
        {blocks.map((block) => {
          if (block.kind === "userMessage") {
            return <MobileUserBubble key={block.key} item={block.item} timestampMs={startedAtMs} />;
          }

          if (block.kind === "execution") {
            return (
              <TurnExecutionPanel
                key={block.key}
                plan={block.plan}
                processSegments={block.segments}
                isRunning={isRunning && !streamingAnswer && block.isPrimary}
                collapsibleSummary={collapsibleSummary}
                variant="mobile"
                agentKind={agentKind}
                durationMs={turn.durationMs}
                elapsedSec={elapsedSec}
                runningPhaseText={runningPhaseText}
                onOpenFile={onOpenFile}
                onOpenDiff={() => onOpenDiffSheet(fileSummary?.diffText || undefined)}
              />
            );
          }

          if (block.kind === "planDoc") {
            return (
              <div
                key={block.key}
                className="my-2 rounded-2xl border border-border/80 bg-surface p-3.5"
              >
                <div className="mb-1.5 text-xs font-semibold text-foreground">执行计划</div>
                <div className="fc-mobile-answer text-[14px] leading-relaxed">
                  <MarkdownRenderer
                    content={block.item.text ?? ""}
                    isStreaming={isRunning}
                    onFileClick={onOpenFile}
                  />
                </div>
              </div>
            );
          }

          if (block.kind === "compaction") {
            return (
              <div
                key={block.key}
                className="my-2 flex items-center justify-center gap-1.5 py-1 text-[11px] text-subtle"
              >
                <Minimize2 className="h-3 w-3" />
                <span>已执行上下文压缩</span>
              </div>
            );
          }

          if (block.kind === "answer" && block.item.text) {
            return (
              <div key={block.key} className="space-y-1.5 pt-1">
                <div className="fc-mobile-answer min-w-0 overflow-x-hidden text-[15px] leading-[1.72] text-foreground">
                  <MarkdownRenderer
                    content={block.item.text}
                    isStreaming={isRunning}
                    onFileClick={onOpenFile}
                  />
                </div>
              </div>
            );
          }

          return null;
        })}

        {turn.error?.message && (
          <div className="flex items-start gap-2 rounded-xl border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{turn.error.message}</span>
          </div>
        )}

        {turn.status === "interrupted" && (
          <div className="text-xs text-subtle">本轮任务已由用户中断。</div>
        )}

        {/* 轮次底部操作行 + 文件修改汇总卡 */}
        {!isRunning && (finalAnswerText || fileSummary) && (
          <div className="space-y-2 pt-1">
            {finalAnswerText && (
              <div className="flex flex-wrap items-center gap-x-1 text-[12px] text-muted">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(finalAnswerText);
                    setCopiedAnswer(true);
                    setTimeout(() => setCopiedAnswer(false), 1600);
                  }}
                  className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 hover:bg-surface-hover hover:text-foreground active:scale-[0.97] active:bg-surface-hover"
                >
                  {copiedAnswer ? (
                    <Check className="h-3.5 w-3.5 text-success" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedAnswer ? "已复制" : "复制"}
                </button>
                {onQuoteTurn && (
                  <button
                    type="button"
                    onClick={() => onQuoteTurn(turn.id, finalAnswerText)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 hover:bg-surface-hover hover:text-foreground active:scale-[0.97] active:bg-surface-hover"
                  >
                    <Quote className="h-3.5 w-3.5" />
                    引用
                  </button>
                )}
                {onSideAskTurn && (
                  <button
                    type="button"
                    onClick={() => onSideAskTurn(turn.id, finalAnswerText)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 hover:bg-surface-hover hover:text-foreground active:scale-[0.97] active:bg-surface-hover"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    侧边追问
                  </button>
                )}
                {onForkTurn && turn.status === "completed" && !turn.error && (
                  <ForkChatButton mobile onFork={() => onForkTurn(turn.id)} />
                )}
                {(answerTime || durationSec) && (
                  <span className="ml-auto inline-flex items-center gap-2 font-mono text-[11px] tabular-nums text-subtle">
                    {answerTime && (
                      <time dateTime={answerTime.iso} title={answerTime.full}>
                        {answerTime.short}
                      </time>
                    )}
                    {durationSec && <span>{durationSec}</span>}
                  </span>
                )}
              </div>
            )}

            {fileSummary && (
              <MobileTurnFileChangesCard
                summary={fileSummary}
                onOpenDiffSheet={onOpenDiffSheet}
                onOpenFile={onOpenFile}
              />
            )}
          </div>
        )}
      </div>
    );
  }
);
MobileTurnBlock.displayName = "MobileTurnBlock";

export const MobileChatStream: React.FC<MobileChatStreamProps> = ({
  turns,
  streamingDelta,
  agentKind,
  threadId,
  cwd = null,
  loadingThread = false,
  loadingMoreTurns = false,
  hasMoreTurns = false,
  hiddenTurnCount = 0,
  onLoadMoreTurns,
  onOpenDiffSheet,
  onOpenFile,
  onQuoteTurn,
  onSideAskTurn,
  onForkTurn,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);
  const scrollSignalRafRef = useRef(0);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [scrollSignal, setScrollSignal] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  const runningTurn = useMemo(
    () => [...turns].reverse().find((t) => t.status === "inProgress") ?? null,
    [turns]
  );
  const hasRunningTurn = Boolean(runningTurn) || Boolean(streamingDelta);
  const promptAnchors = useMemo(() => extractTurnPromptAnchors(turns), [turns]);
  const sessionFileSummary = useMemo(
    () => summarizeTurnsFileChanges(turns, cwd, threadId),
    [turns, cwd, threadId]
  );
  const lastTurnHasFiles = useMemo(() => {
    const last = turns[turns.length - 1];
    return Boolean(last && summarizeTurnFileChanges(last, cwd, threadId));
  }, [turns, cwd, threadId]);

  useEffect(() => {
    if (!runningTurn) {
      setElapsedSec(0);
      return;
    }
    const baseMs = runningTurn.startedAt ? runningTurn.startedAt * 1000 : Date.now();
    const update = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [runningTurn]);

  // 切换会话时自动滚到最底部
  const contentRef = useRef<HTMLDivElement | null>(null);
  const lastScrollTopRef = useRef(0);
  const lastScrollHeightRef = useRef(0);
  const programmaticUntilRef = useRef(0);
  const userUpAtRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);

  const pinMobileToBottom = (smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    programmaticUntilRef.current = Date.now() + (smooth ? 480 : 120);
    if (smooth && typeof el.scrollTo === "function") {
      el.scrollTo({ top: maxTop, behavior: "smooth" });
    } else {
      el.scrollTop = maxTop;
    }
    lastScrollTopRef.current = smooth ? el.scrollTop : maxTop;
    lastScrollHeightRef.current = el.scrollHeight;
  };

  useEffect(() => {
    pinnedRef.current = true;
    setShowJumpBottom(false);
    requestAnimationFrame(() => {
      if (pinnedRef.current) pinMobileToBottom(false);
    });
  }, [threadId]);

  // 有新消息或流式内容且当前贴底时自动滚动
  useEffect(() => {
    if (!pinnedRef.current) return;
    pinMobileToBottom(false);
  }, [turns, streamingDelta]);

  // 监听移动端内容与视口高度变化，防止新增工具/面板增高脱底
  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (!scroller || !content || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (pinnedRef.current) pinMobileToBottom(false);
    });
    ro.observe(content);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, [threadId]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    touchStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const startY = touchStartYRef.current;
    const curY = e.touches[0]?.clientY;
    if (startY === null || curY === undefined) return;
    // 手指向下拖动（页面向上看更早内容）时立刻解除贴底，不与手指抢滚动
    if (curY - startY > 4) {
      userUpAtRef.current = Date.now();
      programmaticUntilRef.current = 0;
      pinnedRef.current = false;
    }
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const prevTop = lastScrollTopRef.current;
    const prevHeight = lastScrollHeightRef.current;
    const curTop = el.scrollTop;
    const curHeight = el.scrollHeight;
    lastScrollTopRef.current = curTop;
    lastScrollHeightRef.current = curHeight;

    const now = Date.now();
    const maxTop = Math.max(0, curHeight - el.clientHeight);
    const dist = maxTop - curTop;
    // 排除 iOS 底部弹性越界回弹（prevTop > maxTop），避免拉到底后点输入框弹键盘时已失去贴底
    if (
      now > programmaticUntilRef.current &&
      curHeight >= prevHeight - 2 &&
      prevTop <= maxTop + 1 &&
      curTop < prevTop - 1
    ) {
      userUpAtRef.current = now;
      pinnedRef.current = false;
    } else if (dist <= 32 && curTop > prevTop && now - userUpAtRef.current > 250) {
      pinnedRef.current = true;
      setShowJumpBottom(false);
    }

    if (!pinnedRef.current && dist > 100) {
      setShowJumpBottom(true);
    } else if (dist <= 32) {
      setShowJumpBottom(false);
    }
    if (!scrollSignalRafRef.current) {
      scrollSignalRafRef.current = requestAnimationFrame(() => {
        scrollSignalRafRef.current = 0;
        setScrollSignal((n) => n + 1);
      });
    }
  };

  const scrollToBottom = () => {
    pinnedRef.current = true;
    setShowJumpBottom(false);
    pinMobileToBottom(true);
  };

  return (
    <div className="relative flex-1 min-h-0 min-w-0 max-w-full overflow-hidden">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        data-selection-quote-zone="对话内容"
        className={`h-full w-full overflow-y-auto overflow-x-hidden overscroll-contain py-4 pl-4 [overflow-anchor:none] ${
          promptAnchors.length >= 2 ? "pr-6" : "pr-4"
        }`}
        style={{ WebkitOverflowScrolling: "touch", WebkitTouchCallout: "none" }}
      >
        <div ref={contentRef} className="mx-auto min-w-0 max-w-2xl divide-y divide-border/35 pb-4">
          {hasMoreTurns && onLoadMoreTurns && (
            <div className="flex justify-center pb-4">
              <button
                type="button"
                disabled={loadingMoreTurns}
                onClick={onLoadMoreTurns}
                className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface px-4 py-1.5 text-xs font-medium text-muted shadow-2xs active:bg-surface-hover disabled:opacity-60"
              >
                {loadingMoreTurns && <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />}
                <span>
                  {loadingMoreTurns
                    ? "正在加载更早轮次…"
                    : hiddenTurnCount > 0
                      ? `加载更早消息（还有 ${hiddenTurnCount} 轮）`
                      : "加载更早消息"}
                </span>
              </button>
            </div>
          )}

          {loadingThread && turns.length === 0 && !streamingDelta && (
            <div className="flex flex-col items-center justify-center gap-2 py-20 text-xs text-muted">
              <Loader2 className="h-5 w-5 animate-spin text-accent" />
              <span>正在加密拉取会话记录…</span>
            </div>
          )}

          <ReplyImageScope turns={turns}>
          {turns.map((turn) => (
            <div
              key={`${threadId}:${turn.id}`}
              data-prompt-anchor={turn.id}
              data-turn-id={turn.id}
              className="min-w-0 max-w-full py-3.5 first:pt-0"
            >
              <MobileTurnBlock
                turn={turn}
                agentKind={agentKind}
                cwd={cwd}
                threadId={threadId}
                elapsedSec={turn.status === "inProgress" ? elapsedSec : 0}
                onOpenDiffSheet={onOpenDiffSheet}
                onOpenFile={onOpenFile}
                onQuoteTurn={onQuoteTurn}
                onSideAskTurn={onSideAskTurn}
                onForkTurn={
                  agentKind !== "codex" && (turn !== turns.at(-1) || hasRunningTurn)
                    ? undefined
                    : onForkTurn
                }
              />
            </div>
          ))}
          </ReplyImageScope>

          {streamingDelta && (
            <div className="space-y-1.5 pt-3">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-subtle">
                <AgentIcon
                  kind={agentKind}
                  className={`size-4 shrink-0 ${agentKind === "agy" ? "text-accent" : "text-codex"}`}
                />
                <span>{agentKind === "acp" ? "ACP 输出中…" : agentKind === "agy" ? "AGY 输出中…" : "Codex 输出中…"}</span>
              </div>
              <div className="fc-mobile-answer min-w-0 overflow-x-hidden text-[15px] leading-[1.72] text-foreground">
                <MarkdownRenderer content={streamingDelta} isStreaming onFileClick={onOpenFile} />
              </div>
            </div>
          )}

          {/* 当最新轮未改文件但本会话前序轮次有修改文件时，在末尾提供紧凑本会话修改汇总入口 */}
          {!hasRunningTurn && sessionFileSummary && !lastTurnHasFiles && (
            <div className="pt-3">
              <MobileTurnFileChangesCard
                summary={sessionFileSummary}
                onOpenDiffSheet={onOpenDiffSheet}
                onOpenFile={onOpenFile}
              />
            </div>
          )}
        </div>
      </div>

      <PromptJumpRail
        anchors={promptAnchors}
        scrollContainerRef={scrollRef}
        variant="mobile"
        scrollSignal={scrollSignal}
        onBeforeJump={() => {
          pinnedRef.current = false;
          setShowJumpBottom(true);
        }}
      />

      {showJumpBottom && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute right-6 bottom-3 inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface/95 px-3 py-1.5 text-xs font-medium text-foreground shadow-md backdrop-blur-sm active:scale-[0.97]"
        >
          {hasRunningTurn && (
            <span
              className={`fc-pulse-dot h-1.5 w-1.5 rounded-full ${
                agentKind === "agy" ? "bg-accent" : "bg-codex"
              }`}
            />
          )}
          <ArrowDown className="h-3.5 w-3.5" />
          回到底部
        </button>
      )}
    </div>
  );
};
