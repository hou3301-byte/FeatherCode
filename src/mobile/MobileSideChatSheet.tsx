import { AgentIcon } from "@/components/AgentIcon";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  CornerDownLeft,
  GitFork,
  ListPlus,
  Loader2,
  MessageSquarePlus,
  Quote,
  Square,
  X,
} from "lucide-react";
import { MarkdownRenderer, ReplyImageScope } from "@/components/MarkdownRenderer";
import { TurnExecutionPanel } from "@/features/tools/TurnExecutionPanel";
import { buildTurnRenderBlocks } from "@/features/tools/toolAggregator";
import { formatMessageTime, resolveTurnTimestamps } from "@/i18n/zhCN";
import type { AgentKind, TurnRecord } from "@/types/codex";

export interface MobileQuoteItem {
  id: number;
  text: string;
  source?: string;
  turnId?: string;
}

export function formatQuotesForPrompt(
  quotes: MobileQuoteItem[],
  userText: string,
  contextPrefix?: string
): string {
  const formattedQuote =
    quotes.length === 0
      ? ""
      : quotes.length === 1
        ? quotes[0].text
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n")
        : quotes
            .map((q, idx) => {
              const quotedLines = q.text
                .split("\n")
                .map((line) => `> ${line}`)
                .join("\n");
              return `引用 ${idx + 1}${q.source ? `（${q.source}）` : ""}：\n${quotedLines}`;
            })
            .join("\n\n");

  return [contextPrefix?.trim() || "", formattedQuote, userText.trim()]
    .filter(Boolean)
    .join("\n\n");
}

interface MobileSideChatSheetProps {
  open: boolean;
  onClose: () => void;
  agentKind: AgentKind;
  connected: boolean;
  mainThreadId: string | null;
  sideThreadId: string | null;
  turns: TurnRecord[];
  streamingDelta: string;
  quotes: MobileQuoteItem[];
  inheritContext: boolean;
  sending: boolean;
  onInheritContextChange: (next: boolean) => void;
  onRemoveQuote: (id: number) => void;
  onClearAllQuotes: () => void;
  onSend: (text: string, mode?: "auto" | "steer" | "queue") => Promise<void>;
  queuedCount?: number;
  onInterrupt: () => Promise<void>;
  onNewSideChat: () => void;
  onPromoteToMain: () => void;
  onOpenFile: (path: string) => void;
}

export const MobileSideChatSheet: React.FC<MobileSideChatSheetProps> = ({
  open,
  onClose,
  agentKind,
  connected,
  mainThreadId,
  sideThreadId,
  turns,
  streamingDelta,
  quotes,
  inheritContext,
  sending,
  onInheritContextChange,
  onRemoveQuote,
  onClearAllQuotes,
  onSend,
  queuedCount = 0,
  onInterrupt,
  onNewSideChat,
  onPromoteToMain,
  onOpenFile,
}) => {
  const [input, setInput] = useState("");
  const isComposingRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const isCodex = agentKind === "codex";
  const canSteer = agentKind !== "acp";
  const canToggleInherit = Boolean(mainThreadId) && !sideThreadId;
  const isRunning = turns.some((t) => t.status === "inProgress") || Boolean(streamingDelta);

  const contentFootprint = useMemo(
    () =>
      turns.reduce(
        (acc, t) =>
          acc +
          (t.items ?? []).reduce(
            (s, it) => s + (it.text?.length ?? 0) + (it.aggregatedOutput?.length ?? 0),
            0
          ),
        0
      ) + streamingDelta.length,
    [turns, streamingDelta]
  );

  useEffect(() => {
    if (!open) return;
    const el = scrollRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, [open, turns.length, contentFootprint, sideThreadId]);

  if (!open) return null;

  const handleSubmit = async (mode: "auto" | "steer" | "queue" = "auto") => {
    const trimmed = input.trim();
    if ((!trimmed && quotes.length === 0) || !connected || sending) return;
    setInput("");
    if (inputRef.current) {
      inputRef.current.style.height = "auto";
    }
    try {
      await onSend(trimmed, mode);
    } catch {
      setInput(trimmed);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      {/* 遮罩 */}
      <div
        className="fc-scrim-in fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* 底部滑出抽屉 */}
      <section className="fc-sheet-up relative z-10 flex h-[84dvh] max-h-[84dvh] w-full flex-col overflow-hidden rounded-t-3xl border-t border-border bg-background shadow-2xl">
        {/* 顶部拖拽指示条 */}
        <div className="flex shrink-0 justify-center pt-2 pb-1">
          <span className="h-1 w-9 rounded-full bg-border-strong/80" />
        </div>

        {/* 抽屉顶栏 */}
        <div className="shrink-0 space-y-2 border-b border-border bg-surface/60 px-4 pt-1 pb-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-[14px] font-semibold text-foreground">
              <AgentIcon kind={agentKind} className={`size-4 shrink-0 ${isCodex ? "text-codex" : "text-accent"}`} />
              <span className="truncate">
                {isCodex ? "Codex 侧边追问" : "AGY 侧边追问"}
              </span>
              {sideThreadId && (
                <span className="rounded-full bg-surface-elevated px-2 py-0.5 text-[10.5px] font-medium text-subtle">
                  独立分支
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {sideThreadId && (
                <button
                  type="button"
                  onClick={onPromoteToMain}
                  className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-[11.5px] font-medium text-muted active:bg-surface-hover active:text-foreground"
                >
                  <ArrowUpRight className="h-3.5 w-3.5" />
                  转主会话
                </button>
              )}
              <button
                type="button"
                onClick={onNewSideChat}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-muted active:bg-surface-hover active:text-foreground"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                新提问
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-muted active:bg-surface-hover active:text-foreground"
                aria-label="关闭侧边追问"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* 上下文开关条 */}
          {mainThreadId && (
            <label
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[12px] transition-colors ${
                inheritContext
                  ? "border-accent/40 bg-accent-subtle/60 text-foreground"
                  : "border-border bg-background/80 text-muted"
              } ${canToggleInherit ? "" : "opacity-65"}`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <GitFork className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span className="truncate">
                  {isCodex ? "继承主对话上下文" : "附带所在轮次上下文"}
                  <span className="ml-1 text-[11px] text-subtle">
                    {inheritContext
                      ? isCodex
                        ? "（fork 分支）"
                        : "（原问答背景）"
                      : "（仅发划选片段）"}
                  </span>
                </span>
              </span>
              <input
                type="checkbox"
                disabled={!canToggleInherit}
                checked={inheritContext}
                onChange={(e) => onInheritContextChange(e.target.checked)}
                className="h-4 w-4 shrink-0 accent-[var(--fc-accent)]"
              />
            </label>
          )}
        </div>

        {/* 独立对话流 */}
        <div
          ref={scrollRef}
          className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-4 py-3.5"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
          <ReplyImageScope key={sideThreadId} turns={turns}>
          {turns.length === 0 && !streamingDelta ? (
            <div className="flex h-full flex-col items-center justify-center px-5 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-elevated text-accent">
                <Quote className="h-5 w-5" />
              </div>
              <div className="text-[13.5px] font-semibold text-foreground">
                在不打断主对话的情况下随时追问
              </div>
              <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-subtle">
                支持关闭本抽屉后在主对话继续划选追加多条引用；所有侧边追问均不会污染主会话与左侧历史列表。
              </p>
            </div>
          ) : (
            turns.map((turn, tIdx) => {
              const { blocks, hasFinalAnswer } = buildTurnRenderBlocks(turn, agentKind);
              const turnRunning = turn.status === "inProgress";
              const isLast = tIdx === turns.length - 1;
              const streamingAnswer = turnRunning && blocks.at(-1)?.kind === "answer";
              const collapsibleSummary =
                !turn.error && hasFinalAnswer && (turn.status === "completed" || streamingAnswer);
              const { startedAtMs, completedAtMs } = resolveTurnTimestamps(turn);
              return (
                <div
                  key={`${sideThreadId}:${turn.id}`}
                  className="min-w-0 max-w-full space-y-2 overflow-x-hidden"
                >
                  {blocks.map((block) => {
                    if (block.kind === "userMessage") {
                      const txt = (block.item.content ?? [])
                        .filter((c) => c.type === "text" && c.text)
                        .map((c) => c.text ?? "")
                        .join("\n")
                        .trim();
                      if (!txt) return null;
                      const userTime = formatMessageTime(
                        block.item.startedAtMs ?? block.item.completedAtMs ?? startedAtMs
                      );
                      return (
                        <div key={block.key} className="flex flex-col items-end">
                          <div className="max-w-[90%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-border/70 bg-user-bubble px-3.5 py-2 text-[14px] leading-relaxed text-foreground">
                            {txt}
                          </div>
                          {userTime && (
                            <time
                              dateTime={userTime.iso}
                              title={userTime.full}
                              className="mt-1 px-1 font-mono text-[10.5px] tabular-nums text-subtle/80"
                            >
                              {userTime.short}
                            </time>
                          )}
                        </div>
                      );
                    }
                    if (block.kind === "execution") {
                      return (
                        <TurnExecutionPanel
                          key={block.key}
                          plan={block.plan}
                          processSegments={block.segments}
                          isRunning={turnRunning && !streamingAnswer && block.isPrimary}
                          collapsibleSummary={collapsibleSummary}
                          variant="mobile"
                          agentKind={agentKind}
                          durationMs={turn.durationMs}
                          onOpenFile={onOpenFile}
                        />
                      );
                    }
                    if (block.kind === "answer" && block.item.text) {
                      const answerTime =
                        !(turnRunning && isLast)
                          ? formatMessageTime(block.item.completedAtMs ?? completedAtMs)
                          : null;
                      return (
                        <div
                          key={block.key}
                          className="min-w-0 max-w-full overflow-x-hidden text-[14.5px] leading-[1.7] text-foreground"
                        >
                          <MarkdownRenderer
                            content={block.item.text}
                            isStreaming={turnRunning && isLast}
                            onFileClick={onOpenFile}
                          />
                          {answerTime && (
                            <time
                              dateTime={answerTime.iso}
                              title={answerTime.full}
                              className="mt-1 inline-block font-mono text-[10.5px] tabular-nums text-subtle/80"
                            >
                              {answerTime.short}
                            </time>
                          )}
                        </div>
                      );
                    }
                    return null;
                  })}
                </div>
              );
            })
          )}
          </ReplyImageScope>

          {streamingDelta && (
            <div className="min-w-0 max-w-full overflow-x-hidden text-[14.5px] leading-[1.7] text-foreground">
              <MarkdownRenderer
                content={streamingDelta}
                isStreaming
                onFileClick={onOpenFile}
              />
            </div>
          )}
        </div>

        {/* 底部多条引用芯片 + 输入框 */}
        <div
          className="shrink-0 border-t border-border bg-surface/80 px-3 pt-2"
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 10px)" }}
        >
          {quotes.length > 0 && (
            <div className="mb-2 space-y-1.5">
              {quotes.length > 1 && (
                <div className="flex items-center justify-between px-1 text-[11px] text-subtle">
                  <span>已引用 {quotes.length} 处片段（可关闭抽屉继续划选添加）</span>
                  <button
                    type="button"
                    onClick={onClearAllQuotes}
                    className="font-medium text-muted active:text-danger"
                  >
                    清空全部
                  </button>
                </div>
              )}
              <div className="max-h-32 space-y-1.5 overflow-y-auto">
                {quotes.map((q, idx) => (
                  <div
                    key={q.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-accent/25 bg-accent-subtle/50 px-2.5 py-1.5 text-[12px]"
                  >
                    <div className="min-w-0 flex-1 border-l-2 border-accent pl-2">
                      <div className="text-[10.5px] font-medium text-accent">
                        {quotes.length > 1 ? `引用 ${idx + 1}` : "引用片段"}
                        {q.source ? ` · ${q.source}` : ""}
                      </div>
                      <div className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-foreground/85">
                        {q.text}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveQuote(q.id)}
                      className="shrink-0 rounded-md p-1 text-subtle active:bg-surface-hover active:text-foreground"
                      aria-label="移除该引用"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {queuedCount > 0 && (
            <div className="mb-1.5 flex items-center gap-1.5 rounded-xl bg-surface-elevated/80 px-2.5 py-1 text-[11px] text-muted">
              <ListPlus className="size-3.5 text-accent" />
              <span>待发送队列 · {queuedCount} 条（当前轮次结束后自动发送）</span>
            </div>
          )}

          <div className="flex items-end gap-1.5 rounded-2xl border border-border-strong bg-background px-3 py-1.5">
            <textarea
              ref={inputRef}
              rows={1}
              disabled={!connected}
              value={input}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
              }}
              onChange={(e) => {
                setInput(e.target.value);
                const el = e.target;
                el.style.height = "auto";
                el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !isComposingRef.current && e.keyCode !== 229) {
                  e.preventDefault();
                  void handleSubmit(isRunning && !canSteer ? "queue" : "auto");
                }
              }}
              placeholder={
                !connected
                  ? "请先连接当前环境…"
                  : isRunning
                    ? canSteer
                      ? "实时追加指令，改变当前执行…"
                      : "输入下一条追问，完成后自动发送…"
                    : quotes.length > 0
                      ? "针对上述引用追问…"
                      : "在侧边追问，不污染主对话…"
              }
              className="max-h-28 min-h-[36px] flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-relaxed text-foreground outline-none placeholder:text-subtle disabled:opacity-50"
            />
            {isRunning && (
              <button
                type="button"
                onClick={() => void onInterrupt()}
                className="mb-1 inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full bg-danger/12 px-2.5 text-xs font-semibold text-danger active:opacity-80"
                aria-label="中断回答"
              >
                <Square className="h-3 w-3 fill-current" />
                {!(input.trim() || quotes.length > 0) && <span>停止</span>}
              </button>
            )}
            {(!isRunning || Boolean(input.trim() || quotes.length > 0)) && (
              <button
                type="button"
                disabled={!connected || sending || (!input.trim() && quotes.length === 0)}
                onClick={() => void handleSubmit(isRunning && !canSteer ? "queue" : "auto")}
                className={`mb-1 inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full bg-accent text-xs font-semibold text-accent-fg transition-opacity active:opacity-85 disabled:opacity-35 ${
                  isRunning ? "px-2.5" : "w-8"
                }`}
                aria-label={isRunning ? (canSteer ? "追加" : "排队") : "发送"}
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : isRunning ? (
                  canSteer ? (
                    <>
                      <CornerDownLeft className="h-3.5 w-3.5" />
                      <span>追加</span>
                    </>
                  ) : (
                    <>
                      <ListPlus className="h-3.5 w-3.5" />
                      <span>排队</span>
                    </>
                  )
                ) : (
                  <ArrowUp className="h-4 w-4 stroke-[2.5]" />
                )}
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
