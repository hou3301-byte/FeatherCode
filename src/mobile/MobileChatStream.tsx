import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  FileDiff,
  Loader2,
  MessageSquarePlus,
  Quote,
  Sparkles,
  Terminal,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { extractTurnPromptAnchors, PromptJumpRail } from "@/components/PromptJumpRail";
import { ThoughtBlock, ToolActivityBlock } from "@/features/tools/ToolActivityBlock";
import { buildTurnTimelineSegments } from "@/features/tools/toolAggregator";
import type { AgentKind, ThreadItem, TurnPlanStep, TurnRecord } from "@/types/codex";

interface MobileChatStreamProps {
  turns: TurnRecord[];
  streamingDelta: string;
  agentKind: AgentKind;
  threadId: string | null;
  loadingThread?: boolean;
  loadingMoreTurns?: boolean;
  hasMoreTurns?: boolean;
  hiddenTurnCount?: number;
  onLoadMoreTurns?: () => void;
  onOpenDiffSheet: (turnDiff?: string) => void;
  onOpenFile: (path: string) => void;
  onQuoteTurn?: (turnId: string, answerText: string) => void;
  onSideAskTurn?: (turnId: string, answerText: string) => void;
  onOpenDrawer: () => void;
  onNewThread: () => void;
  isConnected: boolean;
}

function summarizeTurnDiff(turn: TurnRecord): { files: number; add: number; del: number; raw: string } {
  const chunks: string[] = [];
  const filePaths = new Set<string>();
  for (const it of turn.items ?? []) {
    if (it.type === "fileChange" && Array.isArray(it.changes)) {
      for (const ch of it.changes) {
        if (ch.path) filePaths.add(ch.path);
        if (ch.diff) chunks.push(ch.diff);
      }
    }
  }
  const raw = (turn.turnDiff && turn.turnDiff.trim()) ? turn.turnDiff : chunks.join("\n");
  if (!raw.trim() && filePaths.size === 0) {
    return { files: 0, add: 0, del: 0, raw: "" };
  }
  let add = 0;
  let del = 0;
  for (const line of raw.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) add++;
    else if (line.startsWith("-") && !line.startsWith("---")) del++;
  }
  return {
    files: Math.max(filePaths.size, raw.trim() ? 1 : 0),
    add,
    del,
    raw,
  };
}

const MobileStepsCard: React.FC<{ steps: TurnPlanStep[] }> = ({ steps }) => {
  const doneCount = steps.filter((s) => s.status === "completed").length;
  const allDone = doneCount === steps.length && steps.length > 0;
  const [expanded, setExpanded] = useState(!allDone);

  return (
    <div className="my-2 overflow-hidden rounded-2xl border border-border bg-surface">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs"
      >
        <span className="inline-flex items-center gap-2 font-semibold text-foreground">
          {allDone ? (
            <CheckCircle2 className="h-4 w-4 text-success" />
          ) : (
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
          )}
          <span>
            {doneCount}/{steps.length} steps
          </span>
        </span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 text-subtle" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-subtle" />
        )}
      </button>

      {expanded && (
        <div className="space-y-1.5 border-t border-border/70 px-3.5 py-2.5">
          {steps.map((s, idx) => (
            <div key={idx} className="flex items-start gap-2 text-[13px] leading-snug">
              {s.status === "completed" ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
              ) : s.status === "inProgress" ? (
                <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
              ) : (
                <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-subtle/60" />
              )}
              <span
                className={
                  s.status === "completed"
                    ? "text-muted"
                    : s.status === "inProgress"
                      ? "font-medium text-foreground"
                      : "text-subtle"
                }
              >
                {s.step}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const MobileUserBubble: React.FC<{ item: ThreadItem }> = ({ item }) => {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = (item.content ?? [])
    .filter((c) => c.type === "text" && c.text)
    .map((c) => c.text)
    .join("\n")
    .trim();

  if (!text) return null;
  const isLong = text.length > 420;
  const shown = isLong && !expanded ? `${text.slice(0, 420)}…` : text;

  return (
    <div className="flex justify-end">
      <div className="max-w-[88%] rounded-2xl rounded-br-md border border-border/70 bg-user-bubble px-3.5 py-2.5 text-[14.5px] leading-relaxed text-foreground">
        <div className="whitespace-pre-wrap break-words">{shown}</div>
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
    </div>
  );
};

const MobileTurnBlock: React.FC<{
  turn: TurnRecord;
  agentKind: AgentKind;
  onOpenDiffSheet: (turnDiff?: string) => void;
  onOpenFile: (path: string) => void;
  onQuoteTurn?: (turnId: string, answerText: string) => void;
  onSideAskTurn?: (turnId: string, answerText: string) => void;
}> = React.memo(({ turn, agentKind, onOpenDiffSheet, onOpenFile, onQuoteTurn, onSideAskTurn }) => {
  const [copiedAnswer, setCopiedAnswer] = useState(false);
  const isRunning = turn.status === "inProgress";
  const segments = useMemo(
    () => buildTurnTimelineSegments(turn.id, turn.items ?? []),
    [turn.id, turn.items]
  );
  const diffMeta = useMemo(() => summarizeTurnDiff(turn), [turn]);

  const finalAnswerText = useMemo(() => {
    const agentMsgs = (turn.items ?? []).filter(
      (it) => it.type === "agentMessage" && typeof it.text === "string" && it.text.trim()
    );
    return agentMsgs.map((m) => m.text ?? "").join("\n\n");
  }, [turn.items]);

  const durationSec =
    typeof turn.durationMs === "number" && turn.durationMs > 0
      ? `${(turn.durationMs / 1000).toFixed(1)}s`
      : null;

  return (
    <div className="min-w-0 max-w-full space-y-2.5 overflow-x-hidden">
      {turn.plan && turn.plan.steps.length > 0 && <MobileStepsCard steps={turn.plan.steps} />}

      {segments.map((seg, idx) => {
        if (seg.kind === "userMessage") {
          return <MobileUserBubble key={seg.item.id || idx} item={seg.item} />;
        }

        if (seg.kind === "thought") {
          return (
            <ThoughtBlock
              key={seg.id}
              items={seg.items}
              isRunning={isRunning && seg.isRunning}
            />
          );
        }

        if (seg.kind === "activityRun") {
          return (
            <ToolActivityBlock
              key={seg.id}
              groups={seg.groups}
              totalCount={seg.totalCount}
              hasRunning={isRunning && seg.hasRunning}
              onOpenFile={onOpenFile}
            />
          );
        }

        if (seg.kind === "agentMessage" && seg.item.text) {
          const isCommentary = seg.item.phase === "commentary";
          if (isCommentary) {
            return (
              <div
                key={seg.item.id || idx}
                className="border-l-2 border-border-strong/70 pl-3 text-[13.5px] leading-relaxed text-muted"
              >
                <MarkdownRenderer
                  content={seg.item.text}
                  isStreaming={isRunning}
                  onFileClick={onOpenFile}
                />
              </div>
            );
          }

          return (
            <div key={seg.item.id || idx} className="space-y-1.5 pt-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-subtle">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    agentKind === "agy" ? "bg-accent" : "bg-codex"
                  }`}
                />
                <span>{agentKind === "agy" ? "AGY 答复" : "Codex 答复"}</span>
              </div>
              <div className="min-w-0 overflow-x-hidden text-[15px] leading-[1.72] text-foreground">
                <MarkdownRenderer
                  content={seg.item.text}
                  isStreaming={isRunning}
                  onFileClick={onOpenFile}
                />
              </div>
            </div>
          );
        }

        return null;
      })}

      {/* 轮次底部操作行 + 文件修改汇总卡 */}
      {!isRunning && (finalAnswerText || diffMeta.files > 0) && (
        <div className="space-y-2 pt-1">
          {finalAnswerText && (
            <div className="flex items-center gap-3 text-[11.5px] text-subtle">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(finalAnswerText);
                  setCopiedAnswer(true);
                  setTimeout(() => setCopiedAnswer(false), 1600);
                }}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-surface-hover hover:text-foreground"
              >
                {copiedAnswer ? (
                  <Check className="h-3.5 w-3.5 text-success" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedAnswer ? "已复制" : "复制回复"}
              </button>
              {onQuoteTurn && (
                <button
                  type="button"
                  onClick={() => onQuoteTurn(turn.id, finalAnswerText)}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-surface-hover hover:text-foreground active:bg-surface-hover"
                >
                  <Quote className="h-3.5 w-3.5" />
                  引用
                </button>
              )}
              {onSideAskTurn && (
                <button
                  type="button"
                  onClick={() => onSideAskTurn(turn.id, finalAnswerText)}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-surface-hover hover:text-foreground active:bg-surface-hover"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  侧边追问
                </button>
              )}
              {durationSec && <span>耗时 {durationSec}</span>}
            </div>
          )}

          {diffMeta.files > 0 && (
            <button
              type="button"
              onClick={() => onOpenDiffSheet(diffMeta.raw)}
              className="flex w-full items-center justify-between rounded-xl border border-border bg-surface px-3.5 py-2.5 text-xs transition-colors active:bg-surface-hover"
            >
              <span className="inline-flex min-w-0 items-center gap-2 font-medium text-foreground">
                <FileDiff className="h-4 w-4 shrink-0 text-accent" />
                <span className="truncate">已更改 {diffMeta.files} 个文件</span>
                <span className="shrink-0 font-mono text-[11.5px] text-success">+{diffMeta.add}</span>
                <span className="shrink-0 font-mono text-[11.5px] text-danger">-{diffMeta.del}</span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-muted">
                审查
                <ChevronRight className="h-3.5 w-3.5" />
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});

export const MobileChatStream: React.FC<MobileChatStreamProps> = ({
  turns,
  streamingDelta,
  agentKind,
  threadId,
  loadingThread = false,
  loadingMoreTurns = false,
  hasMoreTurns = false,
  hiddenTurnCount = 0,
  onLoadMoreTurns,
  onOpenDiffSheet,
  onOpenFile,
  onQuoteTurn,
  onSideAskTurn,
  onOpenDrawer,
  onNewThread,
  isConnected,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);
  const scrollSignalRafRef = useRef(0);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [scrollSignal, setScrollSignal] = useState(0);

  const hasRunningTurn = turns.some((t) => t.status === "inProgress") || Boolean(streamingDelta);
  const promptAnchors = useMemo(() => extractTurnPromptAnchors(turns), [turns]);

  // 切换会话时自动滚到最底部
  useEffect(() => {
    pinnedRef.current = true;
    setShowJumpBottom(false);
    const el = scrollRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, [threadId]);

  // 有新消息或流式内容且当前贴底时自动滚动
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !pinnedRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [turns, streamingDelta]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isNearBottom = dist < 80;
    pinnedRef.current = isNearBottom;
    setShowJumpBottom(!isNearBottom);
    if (!scrollSignalRafRef.current) {
      scrollSignalRafRef.current = requestAnimationFrame(() => {
        scrollSignalRafRef.current = 0;
        setScrollSignal((n) => n + 1);
      });
    }
  };

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    pinnedRef.current = true;
    setShowJumpBottom(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  if (!threadId) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-7 text-center">
        <img
          src="./assets/logo.png"
          alt="FeatherCode"
          className="mb-4 h-14 w-14 rounded-2xl shadow-sm ring-1 ring-border"
        />
        <h2 className="text-lg font-semibold tracking-tight text-foreground">
          随时随地继续你的工程任务
        </h2>
        <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-muted">
          点击左上角打开项目与会话列表，或直接开启一个新任务。支持实时流式阅读、步骤进度与权限审批。
        </p>
        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenDrawer}
            className="rounded-xl border border-border-strong bg-surface px-4 py-2 text-xs font-semibold text-foreground"
          >
            查看历史会话
          </button>
          {isConnected && (
            <button
              type="button"
              onClick={onNewThread}
              className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-fg"
            >
              + 新建会话
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex-1 min-h-0 min-w-0 max-w-full overflow-hidden">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        data-selection-quote-zone="对话内容"
        className={`h-full w-full overflow-y-auto overflow-x-hidden overscroll-contain py-4 pl-4 ${
          promptAnchors.length >= 2 ? "pr-6" : "pr-4"
        }`}
        style={{ WebkitOverflowScrolling: "touch", WebkitTouchCallout: "none" }}
      >
        <div className="mx-auto min-w-0 max-w-2xl space-y-6 pb-4">
          {hasMoreTurns && onLoadMoreTurns && (
            <div className="flex justify-center">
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

          {!loadingThread && turns.length === 0 && !streamingDelta && (
            <div className="py-16 text-center text-xs text-subtle">
              在下方输入任务指令开始对话…
            </div>
          )}

          {turns.map((turn) => (
            <div
              key={turn.id}
              data-prompt-anchor={turn.id}
              data-turn-id={turn.id}
              className="min-w-0 max-w-full"
            >
              <MobileTurnBlock
                turn={turn}
                agentKind={agentKind}
                onOpenDiffSheet={onOpenDiffSheet}
                onOpenFile={onOpenFile}
                onQuoteTurn={onQuoteTurn}
                onSideAskTurn={onSideAskTurn}
              />
            </div>
          ))}

          {streamingDelta && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-subtle">
                {agentKind === "agy" ? (
                  <Sparkles className="h-3 w-3 text-accent" />
                ) : (
                  <Terminal className="h-3 w-3 text-codex" />
                )}
                <span>{agentKind === "agy" ? "AGY 输出中…" : "Codex 输出中…"}</span>
              </div>
              <div className="min-w-0 overflow-x-hidden text-[15px] leading-[1.72] text-foreground">
                <MarkdownRenderer
                  content={streamingDelta}
                  isStreaming
                  onFileClick={onOpenFile}
                />
              </div>
            </div>
          )}

          {hasRunningTurn && (
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs text-accent">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>{agentKind === "agy" ? "AGY" : "Codex"} 正在执行任务…</span>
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
          className="absolute right-6 bottom-3 inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface/95 px-3 py-1.5 text-xs font-medium text-foreground shadow-md backdrop-blur-sm"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          回到底部
        </button>
      )}
    </div>
  );
};
