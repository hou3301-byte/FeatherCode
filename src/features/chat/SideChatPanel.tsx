import { AgentIcon } from "@/components/AgentIcon";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  GitFork,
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
import type { EnvProfile, TurnRecord } from "@/types/codex";

export interface SideChatQuote {
  id: number;
  text: string;
  source?: string;
  turnId?: string;
}

interface SideChatPanelProps {
  profile: EnvProfile | null;
  connected: boolean;
  mainThreadId: string | null;
  sideThreadId: string | null;
  turns: TurnRecord[];
  quotes: SideChatQuote[];
  inheritContext: boolean;
  onInheritContextChange: (next: boolean) => void;
  onRemoveQuote: (id: number) => void;
  onClearAllQuotes: () => void;
  onSend: (text: string) => Promise<void>;
  onInterrupt: () => Promise<void>;
  onNewSideChat: () => void;
  onPromoteToMain: () => void;
  onOpenFile: (targetPath: string) => void;
}

export const SideChatPanel: React.FC<SideChatPanelProps> = ({
  profile,
  connected,
  mainThreadId,
  sideThreadId,
  turns,
  quotes,
  inheritContext,
  onInheritContextChange,
  onRemoveQuote,
  onClearAllQuotes,
  onSend,
  onInterrupt,
  onNewSideChat,
  onPromoteToMain,
  onOpenFile,
}) => {
  const [input, setInput] = useState("");
  const [isComposing, setIsComposing] = useState(false);
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const isCodex = profile?.agentKind === "codex";
  const canToggleInherit = Boolean(mainThreadId) && !sideThreadId;
  const isRunning = turns.some((t) => t.status === "inProgress");

  // 每次新增划选片段时自动聚焦输入框
  const latestQuoteId = quotes[quotes.length - 1]?.id ?? null;
  useEffect(() => {
    if (latestQuoteId !== null) {
      inputRef.current?.focus();
    }
  }, [latestQuoteId]);

  // 自动滚动到最新回复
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
      ),
    [turns]
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [turns.length, contentFootprint, sideThreadId]);

  const handleSubmit = async () => {
    const trimmed = input.trim();
    if ((!trimmed && quotes.length === 0) || !connected || sending) return;
    setSending(true);
    setInput("");
    try {
      await onSend(trimmed);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* 顶部控制条：引擎标识 + 上下文开关 + 新建/转主会话 */}
      <div className="shrink-0 space-y-2 border-b border-border bg-surface/60 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
            <AgentIcon kind={isCodex ? "codex" : "agy"} className={`size-4 shrink-0 ${isCodex ? "text-codex" : "text-accent"}`} />
            <span className="truncate">
              {profile ? `${isCodex ? "Codex" : "AGY"} 侧边提问` : "侧边提问"}
            </span>
            {sideThreadId && (
              <span className="rounded-full bg-surface-elevated px-1.5 py-0.2 text-[10px] text-subtle">
                独立分支
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {sideThreadId && (
              <button
                type="button"
                onClick={onPromoteToMain}
                title="将此侧边会话转入左侧主会话列表并打开"
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <ArrowUpRight className="h-3 w-3" />
                转为主会话
              </button>
            )}
            <button
              type="button"
              onClick={onNewSideChat}
              title="开启新的侧边提问"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              <MessageSquarePlus className="h-3 w-3" />
              新提问
            </button>
          </div>
        </div>

        {/* 双引擎上下文继承开关：Codex 用 thread/fork 继承完整主会话；AGY 附带划选所在轮次的完整问答背景 */}
        {mainThreadId && profile && (
          <label
            className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11.5px] transition-colors ${
              inheritContext
                ? "border-accent/40 bg-accent-subtle/60 text-foreground"
                : "border-border bg-background/70 text-muted"
            } ${canToggleInherit ? "cursor-pointer" : "opacity-65"}`}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <GitFork className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span className="truncate">
                {isCodex ? "继承主对话上下文" : "附带所在轮次上下文"}
                <span className="ml-1 text-[10.5px] text-subtle">
                  {inheritContext
                    ? isCodex
                      ? "（fork 分支，不污染主会话）"
                      : "（带入当前轮次问答，更准确）"
                    : "（仅发划选片段，省额度）"}
                </span>
              </span>
            </span>
            <input
              type="checkbox"
              disabled={!canToggleInherit}
              checked={inheritContext}
              onChange={(e) => onInheritContextChange(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--fc-accent)]"
            />
          </label>
        )}
      </div>

      {/* 侧边对话消息流 */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-3 py-3"
      >
        <ReplyImageScope key={sideThreadId} turns={turns}>
        {turns.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl bg-surface-elevated text-accent">
              <Quote className="h-5 w-5" />
            </div>
            <div className="text-xs font-medium text-foreground">在不打断主对话的情况下随时追问</div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-subtle">
              支持连续划选多处片段加入提问；可随时切换是否附带主对话上下文，所有追问均不会污染主会话。
            </p>
          </div>
        ) : (
          turns.map((turn, tIdx) => {
            const { blocks, hasFinalAnswer } = buildTurnRenderBlocks(turn, profile?.agentKind);
            const turnRunning = turn.status === "inProgress";
            const isLast = tIdx === turns.length - 1;
            const collapsibleSummary =
              turn.status === "completed" && !turn.error && hasFinalAnswer;
            const { startedAtMs, completedAtMs } = resolveTurnTimestamps(turn);
            return (
              <div key={`${sideThreadId}:${turn.id}`} className="min-w-0 max-w-full space-y-2">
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
                        <div className="max-w-[92%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-border/70 bg-user-bubble px-3 py-2 text-xs leading-relaxed text-foreground">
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
                        isRunning={turnRunning && block.isPrimary}
                        collapsibleSummary={collapsibleSummary}
                        variant="desktop"
                        agentKind={profile?.agentKind}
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
                        className="min-w-0 max-w-full text-[13px] leading-relaxed text-foreground"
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
                            className="mt-1.5 inline-block font-mono text-[10.5px] tabular-nums text-subtle/80"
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
      </div>

      {/* 底部多条划选引用卡片 + 输入框 */}
      <div className="shrink-0 border-t border-border bg-surface/70 p-2.5">
        {quotes.length > 0 && (
          <div className="mb-2 space-y-1.5">
            {quotes.length > 1 && (
              <div className="flex items-center justify-between px-1 text-[10.5px] text-subtle">
                <span>已引用 {quotes.length} 处片段（可继续划选添加）</span>
                <button
                  type="button"
                  onClick={onClearAllQuotes}
                  className="text-muted hover:text-danger"
                >
                  清空全部
                </button>
              </div>
            )}
            <div className="max-h-36 space-y-1.5 overflow-y-auto">
              {quotes.map((q, idx) => (
                <div
                  key={q.id}
                  className="flex items-start justify-between gap-2 rounded-xl border border-accent/25 bg-accent-subtle/50 px-2.5 py-1.5 text-[11.5px]"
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
                    className="shrink-0 rounded-md p-0.5 text-subtle hover:bg-surface-hover hover:text-foreground"
                    title="移除该引用"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-end gap-1.5 rounded-2xl border border-border-strong bg-background px-2.5 py-1.5">
          <textarea
            ref={inputRef}
            rows={2}
            disabled={!connected}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
            onKeyDown={(e) => {
              if (isComposing || e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={
              !connected
                ? "请先连接当前环境…"
                : quotes.length > 0
                  ? "针对上述引用内容提问（Enter 发送）…"
                  : "在侧边提问，不污染主对话（Enter 发送）…"
            }
            className="max-h-28 min-h-[40px] flex-1 resize-none bg-transparent py-1 text-xs leading-relaxed text-foreground outline-none placeholder:text-subtle"
          />
          {isRunning ? (
            <button
              type="button"
              onClick={() => void onInterrupt()}
              className="mb-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-danger text-white transition-opacity hover:opacity-90"
              title="中断回答"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!connected || sending || (!input.trim() && quotes.length === 0)}
              onClick={() => void handleSubmit()}
              className="mb-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-fg transition-opacity hover:bg-accent-hover disabled:opacity-40"
              title="发送"
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ArrowUp className="h-4 w-4" />
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
