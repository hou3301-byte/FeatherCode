import { ForkChatButton } from "./ForkChatButton";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Eye,
  Feather,
  FileDiff,
  Loader2,
  Minimize2,
  MessageSquarePlus,
  Quote,
  RefreshCw,
  Settings,
} from "lucide-react";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { MarkdownRenderer, ReplyImageScope } from "@/components/MarkdownRenderer";
import {
  extractUserMessageText,
  PromptJumpRail,
  type PromptAnchorItem,
} from "@/components/PromptJumpRail";
import { TurnExecutionPanel } from "@/features/tools/TurnExecutionPanel";
import { buildTurnRenderBlocks } from "@/features/tools/toolAggregator";
import {
  summarizeTurnFileChanges,
  type TurnFileSummary,
} from "@/features/diff/fileChangesSummary";
import { formatMessageTime, resolveTurnTimestamps } from "@/i18n/zhCN";
import type {
  ConnectionState,
  ContentWidthMode,
  EnvProfile,
  ThreadItem,
  TransportExitEvent,
  TurnPlanStep,
  TurnRecord,
} from "@/types/codex";

interface MessageListProps {
  viewKey?: string;
  profile: EnvProfile | null;
  connectionState: ConnectionState;
  connectionDetail: string | null;
  lastExitEvent: TransportExitEvent | null;
  turns: TurnRecord[];
  waitingForInput?: boolean;
  activePlan: { turnId?: string | null; explanation: string | null; steps: TurnPlanStep[] } | null;
  compactedAt: number | null;
  cwd: string | null;
  threadId?: string | null;
  contentWidth?: ContentWidthMode;
  onReconnect: () => void;
  onOpenSettings: () => void;
  onOpenDiff: (diffText?: string, opts?: { filePath?: string; label?: string }) => void;
  onOpenFile: (path: string) => void;
  onSyncThread?: () => void;
  onForkTurn?: (turnId: string) => Promise<void>;
  onQuoteTurn?: (turnId: string, text: string, side: boolean) => void;
}

function getRunningPhaseText(turn: TurnRecord, agentKind?: "codex" | "agy" | "acp"): string {
  const engine = agentKind === "acp" ? "ACP" : agentKind === "agy" ? "AGY" : "Codex";
  const lastItem = turn.items[turn.items.length - 1];
  if (!lastItem || lastItem.type === "userMessage") return `${engine} 正在思考…`;
  if (lastItem.status === "completed") return `${engine} 正在处理…`;
  if (lastItem.type === "reasoning") return `${engine} 正在深度思考…`;
  if (lastItem.type === "commandExecution") return `${engine} 正在执行命令或检索…`;
  if (lastItem.type === "mcpToolCall") return `${engine} 正在调用 MCP 工具…`;
  if (lastItem.type === "fileChange") return `${engine} 正在写入文件改动…`;
  if (lastItem.type === "agentMessage") return `${engine} 正在生成回复…`;
  return `${engine} 正在执行任务…`;
}

const FILE_STATUS_STYLE: Record<
  TurnFileSummary["files"][number]["status"],
  { label: string; badge: string }
> = {
  added: { label: "新增", badge: "bg-success/12 text-success" },
  modified: { label: "修改", badge: "bg-accent-subtle text-accent" },
  deleted: { label: "删除", badge: "bg-danger/12 text-danger" },
};

const TurnFileChangesBar: React.FC<{
  summary: TurnFileSummary;
  onOpenDiff: (diffText?: string, opts?: { filePath?: string; label?: string }) => void;
  onOpenFile: (path: string) => void;
}> = ({ summary, onOpenDiff, onOpenFile }) => {
  // 与 AGY 桌面端一致：少量文件（≤ 5）默认展开展示清晰清单，一眼看到改了哪些文件；较多文件默认收起可一键展开
  const [expanded, setExpanded] = useState(summary.files.length <= 5);

  return (
    <div
      data-turn-file-changes="true"
      className="my-2.5 overflow-hidden rounded-xl border border-border/80 bg-surface-elevated/50"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-2 text-left transition-colors hover:text-foreground"
        >
          <FileDiff className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="shrink-0 font-medium text-foreground">
            已修改 {summary.files.length} 个文件
          </span>
          {summary.totalAdded > 0 && (
            <span className="shrink-0 font-mono text-[11.5px] font-medium tabular-nums text-success">
              +{summary.totalAdded}
            </span>
          )}
          {summary.totalRemoved > 0 && (
            <span className="shrink-0 font-mono text-[11.5px] font-medium tabular-nums text-danger">
              -{summary.totalRemoved}
            </span>
          )}
          {!expanded && (
            <span className="hidden min-w-0 truncate font-mono text-[11px] text-subtle sm:inline">
              {summary.files
                .slice(0, 3)
                .map((f) => f.fileName)
                .join(" · ")}
              {summary.files.length > 3 ? ` 等` : ""}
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
          onClick={() =>
            onOpenDiff(summary.diffText || undefined, {
              label: `本轮修改（${summary.files.length} 个文件）`,
            })
          }
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 text-[11.5px] font-medium text-foreground shadow-2xs transition-colors hover:border-border-strong hover:bg-surface-hover active:scale-[0.98]"
        >
          <FileDiff className="h-3.5 w-3.5 text-accent" />
          <span>审查</span>
        </button>
      </div>

      {expanded && (
        <div className="max-h-56 overflow-y-auto border-t border-border/70 bg-surface/65 px-1.5 py-1">
          {summary.files.map((f) => {
            const st = FILE_STATUS_STYLE[f.status];
            const dirPart = f.displayPath.includes("/")
              ? f.displayPath.slice(0, f.displayPath.lastIndexOf("/"))
              : "";
            return (
              <div
                key={f.displayPath}
                className="group flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs transition-colors hover:bg-surface-hover/80"
              >
                <button
                  type="button"
                  onClick={() =>
                    onOpenDiff(summary.diffText || undefined, {
                      filePath: f.path,
                      label: `本轮修改（${summary.files.length} 个文件）`,
                    })
                  }
                  title={`点击查看 ${f.displayPath} 的代码差异`}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.2 text-[10px] font-medium ${st.badge}`}
                  >
                    {st.label}
                  </span>
                  <FileTypeIcon path={f.path} className="h-3.5 w-3.5 shrink-0" />
                  <span className="shrink-0 font-medium text-foreground group-hover:text-accent">
                    {f.fileName}
                  </span>
                  {dirPart && (
                    <span className="hidden min-w-0 truncate font-mono text-[10.5px] text-subtle sm:inline">
                      {dirPart}
                    </span>
                  )}
                </button>
                <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                  {f.added > 0 && <span className="text-success">+{f.added}</span>}
                  {f.removed > 0 && <span className="text-danger">-{f.removed}</span>}
                  <button
                    type="button"
                    onClick={() => onOpenFile(f.path)}
                    title={`查看原文件：${f.path}`}
                    className="rounded p-0.5 text-subtle opacity-0 transition-opacity hover:bg-surface hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                    aria-label={`查看原文件 ${f.fileName}`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

function extractUserContent(item: ThreadItem): {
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
  return { text: parts.join("\n"), chips, images };
}

const LONG_MSG_THRESHOLD = 1200;

const UserMessageRow: React.FC<{
  item: ThreadItem;
  anchorId?: string;
  timestampMs?: number | null;
}> = ({ item, anchorId, timestampMs }) => {
  const { text, chips, images } = useMemo(() => extractUserContent(item), [item]);
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(text.length <= LONG_MSG_THRESHOLD);
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const timeInfo = useMemo(
    () => formatMessageTime(item.startedAtMs ?? item.completedAtMs ?? timestampMs),
    [item.startedAtMs, item.completedAtMs, timestampMs]
  );

  const display = expanded ? text : `${text.slice(0, LONG_MSG_THRESHOLD)}…`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div data-prompt-anchor={anchorId} className="group flex flex-col items-end pb-5 pt-1">
      <div className="relative min-w-0 max-w-[88%] rounded-[16px] rounded-tr-md bg-user-bubble px-4 py-2.5 [overflow-wrap:anywhere] text-foreground">
        {images.length > 0 && (
          <div className={`flex flex-wrap gap-2 ${text || chips.length > 0 ? "mb-2" : ""}`}>
            {images.map((src, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setPreviewImg(src)}
                className="cursor-zoom-in overflow-hidden rounded-xl border border-border/80 bg-surface transition-opacity hover:opacity-90"
                title="点击放大查看图片"
              >
                <img
                  src={src}
                  alt={`用户图片 ${idx + 1}`}
                  className="block max-h-48 max-w-[min(240px,100%)] object-cover"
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
        {text && (
          <div className="whitespace-pre-wrap break-words text-[length:var(--fc-font-size)] leading-relaxed">
            {display}
          </div>
        )}
        <div className="flex items-center justify-end gap-2">
          {text.length > LONG_MSG_THRESHOLD && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-1 inline-flex items-center gap-0.5 text-[11px] text-muted hover:text-foreground"
            >
              {expanded ? (
                <>
                  <ChevronUp className="h-3 w-3" /> 收起
                </>
              ) : (
                <>
                  <ChevronDown className="h-3 w-3" /> 展开全文 ({text.length} 字)
                </>
              )}
            </button>
          )}
          {text && (
            <button
              type="button"
              onClick={handleCopy}
              title={copied ? "已复制" : "复制问题"}
              aria-label={copied ? "已复制" : "复制问题"}
              className="absolute top-1/2 right-full mr-1.5 -translate-y-1/2 rounded-lg p-1.5 text-subtle opacity-0 transition-opacity hover:bg-surface-hover hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
            >
              {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="size-3.5" />}
            </button>
          )}
        </div>
      </div>
      {timeInfo && (
        <time
          dateTime={timeInfo.iso}
          title={timeInfo.full}
          className="mt-1 px-1 font-mono text-[11px] tabular-nums text-subtle/80"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-xs"
        >
          <img
            src={previewImg}
            alt="放大预览"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[86vh] max-w-[86vw] rounded-2xl border border-white/15 object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};

const AgentAnswerRow: React.FC<{
  item: ThreadItem;
  isStreaming: boolean;
  durationMs?: number | null;
  timestampMs?: number | null;
  onFork?: () => Promise<void>;
  onQuote?: (side: boolean) => void;
  onOpenFile: (path: string) => void;
}> = ({ item, isStreaming, durationMs, timestampMs, onFork, onQuote, onOpenFile }) => {
  const [copied, setCopied] = useState(false);
  const text = item.text ?? "";
  const timeInfo = useMemo(
    () => formatMessageTime(item.completedAtMs ?? timestampMs),
    [item.completedAtMs, timestampMs]
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div className="fc-answer py-2" aria-busy={isStreaming}>
      <div className="text-foreground">
        <MarkdownRenderer content={text} isStreaming={isStreaming} onFileClick={onOpenFile} />
      </div>
      {!isStreaming && text.trim() && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-subtle">
          <div className="fc-answer-actions flex items-center gap-1 transition-opacity">
            <button
              type="button"
              onClick={handleCopy}
              title={copied ? "已复制" : "复制回复"}
              aria-label={copied ? "已复制" : "复制回复"}
              className="-ml-1 inline-flex items-center rounded-md p-1 transition-colors hover:bg-surface-hover hover:text-foreground active:scale-[0.96]"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="size-3.5" />}
            </button>
            {onQuote && (
              <>
                <button type="button" title="引用回复" aria-label="引用回复" onClick={() => onQuote(false)}
                  className="rounded-md p-1 hover:bg-surface-hover hover:text-foreground"><Quote className="size-3.5" /></button>
                <button type="button" title="在侧边聊天中提问" aria-label="在侧边聊天中提问" onClick={() => onQuote(true)}
                  className="rounded-md p-1 hover:bg-surface-hover hover:text-foreground"><MessageSquarePlus className="size-3.5" /></button>
              </>
            )}
            {onFork && <ForkChatButton onFork={onFork} />}
          </div>
          {timeInfo && (
            <time
              dateTime={timeInfo.iso}
              title={timeInfo.full}
              className="font-mono text-[11.5px] tabular-nums text-subtle/85"
            >
              {timeInfo.short}
            </time>
          )}
          {durationMs != null && durationMs > 0 && (
            <span className="font-mono text-[11.5px] tabular-nums text-subtle/80">
              用时 {(durationMs / 1000).toFixed(1)} 秒
            </span>
          )}
        </div>
      )}
    </div>
  );
};

const DesktopTurnSection: React.FC<{
  turn: TurnRecord;
  isLastTurn: boolean;
  waitingForInput?: boolean;
  agentKind?: "codex" | "agy" | "acp";
  cwd: string | null;
  threadId?: string | null;
  boundPlan: { explanation: string | null; steps: TurnPlanStep[] } | null;
  elapsedSec: number;
  onOpenDiff: (diffText?: string, opts?: { filePath?: string; label?: string }) => void;
  onOpenFile: (path: string) => void;
  onSyncThread?: () => void;
  onForkTurn?: (turnId: string) => Promise<void>;
  onQuoteTurn?: (turnId: string, text: string, side: boolean) => void;
}> = React.memo(
  ({
    turn,
    isLastTurn,
    waitingForInput,
    agentKind,
    cwd,
    threadId,
    boundPlan,
    elapsedSec,
    onOpenDiff,
    onOpenFile,
    onSyncThread,
    onForkTurn,
    onQuoteTurn,
  }) => {
    const isRunning = turn.status === "inProgress";
    const { blocks, hasFinalAnswer } = useMemo(
      () => buildTurnRenderBlocks(turn, agentKind, boundPlan),
      [turn, agentKind, boundPlan]
    );
    const fileSummary = useMemo(
      () => summarizeTurnFileChanges(turn, cwd, threadId),
      [turn, cwd, threadId]
    );
    const runningPhaseText = useMemo(
      () => (isRunning ? getRunningPhaseText(turn, agentKind) : ""),
      [isRunning, turn, agentKind]
    );
    const streamingAnswer = isRunning && blocks.at(-1)?.kind === "answer";
    const collapsibleSummary = !turn.error && hasFinalAnswer && (turn.status === "completed" || streamingAnswer);
    const hasProcess = blocks.some((b) => b.kind === "execution" && (b.plan || b.segments.length));
    const canForkBase =
      turn.status === "completed" && !turn.error && (agentKind === "codex" || isLastTurn);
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

    return (
      <article
        data-turn-id={turn.id}
        className={`w-full py-3 first:pt-2 ${isRunning ? "fc-turn-live" : ""}`}
      >
        {blocks.map((block) => {
          if (block.kind === "userMessage") {
            return (
              <UserMessageRow
                key={block.key}
                item={block.item}
                anchorId={block.key}
                timestampMs={startedAtMs}
              />
            );
          }
          if (block.kind === "execution") {
            return (
              <TurnExecutionPanel
                key={block.key}
                plan={block.plan}
                processSegments={block.segments}
                isRunning={isRunning && !streamingAnswer && block.isPrimary}
                collapsibleSummary={collapsibleSummary}
                variant="desktop"
                agentKind={agentKind}
                durationMs={block.isPrimary ? turn.durationMs : null}
                elapsedSec={elapsedSec}
                runningPhaseText={waitingForInput ? "等待你的回应" : runningPhaseText}
                onSyncThread={isRunning && block.isPrimary ? onSyncThread : undefined}
                onOpenFile={onOpenFile}
                onOpenDiff={() => onOpenDiff()}
              />
            );
          }
          if (block.kind === "planDoc") {
            return (
              <div
                key={block.key}
                className="my-2.5 rounded-2xl border border-border/80 bg-surface p-4"
              >
                <div className="mb-2 text-xs font-semibold text-foreground">执行计划</div>
                <MarkdownRenderer
                  content={block.item.text ?? ""}
                  isStreaming={isRunning && isLastTurn}
                  onFileClick={onOpenFile}
                />
              </div>
            );
          }
          if (block.kind === "compaction") {
            return (
              <div
                key={block.key}
                className="my-3 flex items-center justify-center gap-1.5 py-1 text-[11px] text-subtle"
              >
                <Minimize2 className="h-3 w-3" />
                <span>已执行上下文压缩</span>
              </div>
            );
          }
          if (block.kind === "answer") {
            return (
              <AgentAnswerRow
                key={block.key}
                item={block.item}
                isStreaming={streamingAnswer && block.isLastAnswer}
                durationMs={block.isLastAnswer && !hasProcess ? turn.durationMs : null}
                timestampMs={completedAtMs}
                onQuote={onQuoteTurn ? (side) => onQuoteTurn(turn.id, block.item.text ?? "", side) : undefined}
                onFork={
                  block.isLastAnswer && canForkBase && onForkTurn
                    ? () => onForkTurn(turn.id)
                    : undefined
                }
                onOpenFile={onOpenFile}
              />
            );
          }
          return null;
        })}

        {fileSummary && (
          <TurnFileChangesBar
            summary={fileSummary}
            onOpenDiff={onOpenDiff}
            onOpenFile={onOpenFile}
          />
        )}

        {turn.error?.message && (
          <div className="mt-2 flex items-start gap-2 rounded-xl border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{turn.error.message}</span>
          </div>
        )}

        {turn.status === "interrupted" && (
          <div className="mt-1.5 text-xs text-subtle">本轮任务已由用户中断。</div>
        )}
      </article>
    );
  }
);
DesktopTurnSection.displayName = "DesktopTurnSection";

export const MessageList: React.FC<MessageListProps> = ({
  viewKey = "default",
  profile,
  connectionState,
  connectionDetail,
  lastExitEvent,
  turns,
  waitingForInput,
  activePlan,
  compactedAt,
  cwd,
  threadId = null,
  contentWidth = "comfortable",
  onReconnect,
  onOpenSettings,
  onOpenDiff,
  onOpenFile,
  onSyncThread,
  onForkTurn,
  onQuoteTurn,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const lastScrollTopRef = useRef(0);
  const lastScrollHeightRef = useRef(0);
  const autoScrollRef = useRef(true);
  const programmaticScrollUntilRef = useRef(0);
  const userScrolledUpAtRef = useRef(0);
  const scrollSignalRafRef = useRef(0);
  const pinRafRef = useRef(0);
  const [autoScroll, setAutoScroll] = useState(true);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [scrollSignal, setScrollSignal] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [visibleTurnLimit, setVisibleTurnLimit] = useState(60);

  const setAutoScrollSafe = (next: boolean) => {
    autoScrollRef.current = next;
    setAutoScroll((prev) => (prev === next ? prev : next));
    if (next) {
      setShowJumpBottom(false);
    }
  };

  const releaseAutoScroll = () => {
    userScrolledUpAtRef.current = Date.now();
    programmaticScrollUntilRef.current = 0;
    if (pinRafRef.current) {
      cancelAnimationFrame(pinRafRef.current);
      pinRafRef.current = 0;
    }
    setAutoScrollSafe(false);
  };

  const pinScrollToBottom = (smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    if (smooth && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) smooth = false;
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    programmaticScrollUntilRef.current = Date.now() + (smooth ? 480 : 80);
    if (smooth && typeof el.scrollTo === "function") {
      el.scrollTo({ top: maxTop, behavior: "smooth" });
    } else {
      el.scrollTop = maxTop;
    }
    lastScrollTopRef.current = smooth ? el.scrollTop : maxTop;
    lastScrollHeightRef.current = el.scrollHeight;
  };

  const widthClass =
    contentWidth === "full"
      ? "max-w-none"
      : contentWidth === "wide"
        ? "max-w-5xl"
        : "max-w-3xl";

  const hiddenTurnCount = Math.max(0, turns.length - visibleTurnLimit);
  const visibleTurns = useMemo(
    () => (hiddenTurnCount > 0 ? turns.slice(hiddenTurnCount) : turns),
    [turns, hiddenTurnCount]
  );

  // 提取全部用户提问锚点（按 Turn 内部 userMessage block key 生成），供右侧圆点导航快速跳转
  const promptAnchors = useMemo<PromptAnchorItem[]>(() => {
    const items: PromptAnchorItem[] = [];
    for (const turn of turns) {
      const { blocks } = buildTurnRenderBlocks(turn, profile?.agentKind);
      for (const block of blocks) {
        if (block.kind !== "userMessage") continue;
        const text = extractUserMessageText(block.item);
        if (!text) continue;
        const singleLine = text.replace(/\s+/g, " ").trim();
        items.push({
          anchorId: block.key,
          index: items.length + 1,
          preview: singleLine.length > 96 ? `${singleLine.slice(0, 96)}…` : singleLine,
          isLong: text.length >= 60 || text.includes("\n"),
        });
      }
    }
    return items;
  }, [turns, profile?.agentKind]);

  const handleBeforePromptJump = (anchorId: string) => {
    releaseAutoScroll();
    const targetTurnIdx = turns.findIndex((t) => anchorId.startsWith(`${t.id}-u-`));
    if (targetTurnIdx >= 0 && targetTurnIdx < hiddenTurnCount) {
      setVisibleTurnLimit(turns.length - targetTurnIdx + 10);
    }
  };

  // 用户在主对话区主动向上滚轮时第 0ms 无条件解除贴底；仅在明确向下滚到底部时恢复贴底
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const innerProcess = target?.closest?.("[data-process-scroll-area='true']") as HTMLElement | null;

    if (e.deltaY < 0) {
      // 若滚轮发生在内部独立过程滚动区且该过程区仍可向上滚，不误关外层主对话贴底
      if (innerProcess && innerProcess.scrollTop > 0) return;
      releaseAutoScroll();
      return;
    }

    if (e.deltaY > 0) {
      const el = scrollRef.current;
      if (!el) return;
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distanceFromBottom <= 24) {
        setAutoScrollSafe(true);
      }
    }
  };

  // 监测滚动：向上翻阅立即解除贴底（不论距底部多近），仅明确向下滑回底部（<= 24px）才恢复贴底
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
    const distanceFromBottom = maxTop - curTop;
    const inProgrammatic = now <= programmaticScrollUntilRef.current;

    // 排除底部弹性越界回弹（prevTop > maxTop）：避免拉到底松手回弹误关自动贴底；正常向上滚仍立即释放
    if (
      !inProgrammatic &&
      curHeight >= prevHeight - 2 &&
      prevTop <= maxTop + 1 &&
      curTop < prevTop - 1
    ) {
      releaseAutoScroll();
    } else if (
      distanceFromBottom <= 24 &&
      curTop > prevTop &&
      now - userScrolledUpAtRef.current > 250
    ) {
      setAutoScrollSafe(true);
    }

    if (!autoScrollRef.current && distanceFromBottom > 100) {
      setShowJumpBottom(true);
    } else if (distanceFromBottom <= 24) {
      setShowJumpBottom(false);
    }

    if (!scrollSignalRafRef.current) {
      scrollSignalRafRef.current = requestAnimationFrame(() => {
        scrollSignalRafRef.current = 0;
        setScrollSignal((n) => n + 1);
      });
    }
  };

  // 覆盖最后一轮的全部结构与内容变化（含新增工具、命令、文件改动、状态、输出与步骤）
  const lastTurnFootprint = useMemo(() => {
    const last = turns[turns.length - 1];
    if (!last) return "";
    const planStepsSig = (last.plan?.steps ?? []).map((s) => `${s.status}:${s.step.length}`).join(",");
    const itemsSig = last.items.reduce(
      (acc, it) =>
        acc +
        17 +
        (it.text?.length ?? 0) +
        (it.command?.length ?? 0) +
        (it.aggregatedOutput?.length ?? 0) +
        (it.changes?.length ?? 0) * 31 +
        (it.status?.length ?? 0) * 7 +
        (it.error ? 13 : 0) +
        (Array.isArray(it.summary) ? it.summary.join("").length : 0),
      0
    );
    return `${last.id}:${last.status}:${last.items.length}:${itemsSig}:${planStepsSig}:${last.turnDiff?.length ?? 0}`;
  }, [turns]);

  useEffect(() => {
    setAutoScrollSafe(true);
    pinScrollToBottom(false);
    const t1 = setTimeout(() => {
      if (autoScrollRef.current) pinScrollToBottom(false);
    }, 40);
    const t2 = setTimeout(() => {
      if (autoScrollRef.current) pinScrollToBottom(false);
    }, 160);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [viewKey]);

  useEffect(() => {
    if (!autoScrollRef.current || turns.length === 0) return;
    pinScrollToBottom(false);
  }, [autoScroll, turns.length, lastTurnFootprint]);

  const hasTurns = turns.length > 0;

  // 监听内容高度与容器视口高度变化（如工具展开、步骤变化、底部变更条显隐），贴底态下始终牢牢锁在底部
  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (!scroller || !content || typeof ResizeObserver === "undefined") return;
    const schedulePin = () => {
      if (!autoScrollRef.current) return;
      if (pinRafRef.current) return;
      pinRafRef.current = requestAnimationFrame(() => {
        pinRafRef.current = 0;
        if (autoScrollRef.current) pinScrollToBottom(false);
      });
    };
    const ro = new ResizeObserver(schedulePin);
    ro.observe(content);
    ro.observe(scroller);
    return () => {
      ro.disconnect();
      if (pinRafRef.current) {
        cancelAnimationFrame(pinRafRef.current);
        pinRafRef.current = 0;
      }
    };
  }, [viewKey, hasTurns]);

  const scrollToBottom = () => {
    setAutoScrollSafe(true);
    pinScrollToBottom(true);
  };

  const runningTurn = useMemo(
    () => [...turns].reverse().find((t) => t.status === "inProgress") ?? null,
    [turns]
  );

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

  // 连接错误态或空白首页
  if (turns.length === 0) {
    if (connectionState === "connected") return null;
    return (
      <div className="fc-agent-view flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 text-center">
        <div className="my-auto w-full max-w-xl space-y-5">
          {connectionState === "error" || (connectionState === "disconnected" && lastExitEvent) ? (
            <div className="fc-composer-card rounded-2xl border border-danger/35 bg-surface p-5 text-left">
              <div className="flex items-start gap-3">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                <div className="space-y-1.5">
                  <div className="text-sm font-semibold text-foreground">
                    无法连接到 {profile?.name ?? "Codex 环境"}
                  </div>
                  <p className="text-xs leading-relaxed text-muted">
                    {lastExitEvent?.detail || connectionDetail || "请检查环境配置或 SSH 连通性"}
                  </p>
                  {lastExitEvent?.taskMayContinueRemotely && (
                    <p className="text-xs text-accent">
                      已启用官方 Daemon 代理模式：远程任务可能仍在后台执行，重连后可恢复会话。
                    </p>
                  )}
                  <div className="flex items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={onReconnect}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-1.5 text-xs font-medium text-accent-fg hover:bg-accent-hover"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      重试连接
                    </button>
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-surface-hover"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      检查环境配置
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : connectionState === "connecting" ? (
            <div className="flex flex-col items-center gap-3 py-10 text-muted">
              <Loader2 className="h-5 w-5 animate-spin text-accent" />
              <div className="font-editorial text-lg font-medium text-foreground">
                正在连接 {profile?.name ?? "Codex"}...
              </div>
              <div className="text-xs text-subtle">正在探测 Codex CLI 版本并完成官方协议握手</div>
            </div>
          ) : (
            <div className="space-y-2.5 py-8">
              <Feather className="mx-auto mb-4 size-9 text-accent" strokeWidth={1.5} />
              <h2 className="text-[24px] font-semibold tracking-tight text-foreground">
                今天想一起构建什么？
              </h2>
              <p className="truncate text-[13px] text-muted" title={cwd ?? undefined}>
                {profile?.name ?? "未选择环境"}
                {cwd && ` · ${cwd}`}
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="fc-agent-view relative min-h-0 flex-1 overflow-hidden">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onWheel={handleWheel}
        data-selection-quote-zone="对话内容"
        className="h-full overflow-y-auto px-7 py-4 [overflow-anchor:none]"
      >
        <div ref={contentRef} className={`mx-auto w-full ${widthClass} pb-4`}>
          {hiddenTurnCount > 0 && (
            <div className="mb-4 flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleTurnLimit((n) => n + 40)}
                className="rounded-full border border-border bg-surface px-3.5 py-1 text-xs text-muted shadow-2xs transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                加载更早轮次（还有 {hiddenTurnCount} 轮）
              </button>
            </div>
          )}

          {/* 以 Turn 为语义单元的文档流，彻底杜绝步骤错位与跨轮次串扰 */}
          <div className="flex flex-col gap-2">
            <ReplyImageScope turns={turns}>
            {visibleTurns.map((turn, idx) => {
              const isLastTurn = hiddenTurnCount + idx === turns.length - 1;
              // 严格校验 plan 归属：只使用本轮自己的 turn.plan，或 turnId 精确匹配的 activePlan（杜绝旧提问步骤在后续提问中残留）
              const boundPlan =
                turn.plan && turn.plan.steps.length > 0
                  ? turn.plan
                  : activePlan &&
                      activePlan.steps.length > 0 &&
                      (activePlan.turnId === turn.id ||
                        (!activePlan.turnId && isLastTurn && turn.status === "inProgress"))
                    ? { explanation: activePlan.explanation, steps: activePlan.steps }
                    : null;

              return (
                <DesktopTurnSection
                  key={turn.id}
                  turn={turn}
                  isLastTurn={isLastTurn}
                  waitingForInput={waitingForInput && isLastTurn}
                  agentKind={profile?.agentKind}
                  cwd={cwd}
                  threadId={threadId}
                  boundPlan={boundPlan}
                  elapsedSec={turn.status === "inProgress" ? elapsedSec : 0}
                  onOpenDiff={onOpenDiff}
                  onOpenFile={onOpenFile}
                  onSyncThread={onSyncThread}
                  onForkTurn={onForkTurn}
                  onQuoteTurn={onQuoteTurn}
                />
              );
            })}
            </ReplyImageScope>
          </div>

          {compactedAt && (
            <div className="pt-2 text-center text-[11px] text-subtle">
              上下文已于 {new Date(compactedAt).toLocaleTimeString()} 完成压缩
            </div>
          )}
        </div>
      </div>

      {/* 右侧会话问题快速跳转圆点轨 */}
      <PromptJumpRail
        anchors={promptAnchors}
        scrollContainerRef={scrollRef}
        variant="desktop"
        scrollSignal={scrollSignal}
        onBeforeJump={handleBeforePromptJump}
      />

      {/* 向上阅读时浮现“回到底部”按钮 */}
      {!autoScroll && showJumpBottom && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="fc-reveal absolute right-10 bottom-4 inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface/95 px-3 py-1.5 text-xs font-medium text-foreground shadow-md backdrop-blur-xs transition-colors hover:bg-surface-hover active:scale-[0.98]"
        >
          {runningTurn && (
            <span
              className={`fc-pulse-dot h-1.5 w-1.5 rounded-full ${
                profile?.agentKind === "agy" ? "bg-accent" : "bg-codex"
              }`}
            />
          )}
          <ArrowDown className="h-3.5 w-3.5" />
          <span>回到最新消息</span>
        </button>
      )}
    </div>
  );
};
