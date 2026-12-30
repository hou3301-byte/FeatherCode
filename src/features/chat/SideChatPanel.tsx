import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  GitFork,
  Loader2,
  MessageSquarePlus,
  Quote,
  Sparkles,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { ThoughtBlock, ToolActivityBlock } from "@/features/tools/ToolActivityBlock";
import { buildTurnTimelineSegments } from "@/features/tools/toolAggregator";
import type { EnvProfile, TurnRecord } from "@/types/codex";

export interface SideChatQuote {
  id: number;
  text: string;
  source?: string;
}

interface SideChatPanelProps {
  profile: EnvProfile | null;
  connected: boolean;
  mainThreadId: string | null;
  sideThreadId: string | null;
  turns: TurnRecord[];
  quote: SideChatQuote | null;
  inheritContext: boolean;
  onInheritContextChange: (next: boolean) => void;
  onClearQuote: () => void;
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
  quote,
  inheritContext,
  onInheritContextChange,
  onClearQuote,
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
  const canToggleInherit = isCodex && Boolean(mainThreadId) && !sideThreadId;
  const isRunning = turns.some((t) => t.status === "inProgress");

  // 每次带入新划选片段时自动聚焦输入框
  useEffect(() => {
    if (quote) {
      inputRef.current?.focus();
    }
  }, [quote]);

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
    if ((!trimmed && !quote) || !connected || sending) return;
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
      {/* 顶部控制条：引擎标识 + Codex 继承上下文开关 + 新建/转主会话 */}
      <div className="shrink-0 space-y-2 border-b border-border bg-surface/60 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
            {isCodex ? (
              <Terminal className="h-3.5 w-3.5 shrink-0 text-codex" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" />
            )}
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

        {/* Codex 专属「继承主上下文」开关（仅在本次侧边会话尚未发起前可切换） */}
        {isCodex && mainThreadId && (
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
                继承主对话上下文
                <span className="ml-1 text-[10.5px] text-subtle">
                  {inheritContext ? "（fork 分支，不污染主会话）" : "（仅带划选片段，省额度）"}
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

        {!isCodex && profile && (
          <div className="text-[11px] text-subtle">
            AGY 侧边提问在独立并发会话中运行，自动带入划选片段，不打断主对话任务。
          </div>
        )}
      </div>

      {/* 侧边对话消息流 */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-3 py-3"
      >
        {turns.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl bg-surface-elevated text-accent">
              <Quote className="h-5 w-5" />
            </div>
            <div className="text-xs font-medium text-foreground">在不打断主对话的情况下随时追问</div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-subtle">
              在主对话或右侧代码中划选任意片段，点击「在侧边聊天中提问」，即可在这里独立讨论细节，不会污染主会话上下文。
            </p>
          </div>
        ) : (
          turns.map((turn, tIdx) => {
            const segs = buildTurnTimelineSegments(turn.id, turn.items ?? []);
            const turnRunning = turn.status === "inProgress";
            const isLast = tIdx === turns.length - 1;
            return (
              <div key={turn.id} className="min-w-0 max-w-full space-y-2">
                {segs.map((seg, sIdx) => {
                  if (seg.kind === "userMessage") {
                    const txt = (seg.item.content ?? [])
                      .filter((c) => c.type === "text" && c.text)
                      .map((c) => c.text ?? "")
                      .join("\n")
                      .trim();
                    if (!txt) return null;
                    return (
                      <div key={seg.item.id || sIdx} className="flex justify-end">
                        <div className="max-w-[92%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-border/70 bg-user-bubble px-3 py-2 text-xs leading-relaxed text-foreground">
                          {txt}
                        </div>
                      </div>
                    );
                  }
                  if (seg.kind === "thought") {
                    return (
                      <ThoughtBlock
                        key={seg.id}
                        items={seg.items}
                        isRunning={turnRunning && seg.isRunning}
                      />
                    );
                  }
                  if (seg.kind === "activityRun") {
                    return (
                      <ToolActivityBlock
                        key={seg.id}
                        groups={seg.groups}
                        totalCount={seg.totalCount}
                        hasRunning={turnRunning && seg.hasRunning}
                        onOpenFile={onOpenFile}
                      />
                    );
                  }
                  if (seg.kind === "agentMessage" && seg.item.text) {
                    return (
                      <div
                        key={seg.item.id || sIdx}
                        className="min-w-0 max-w-full text-[13px] leading-relaxed text-foreground"
                      >
                        <MarkdownRenderer
                          content={seg.item.text}
                          isStreaming={turnRunning && isLast}
                          onFileClick={onOpenFile}
                        />
                      </div>
                    );
                  }
                  return null;
                })}
              </div>
            );
          })
        )}

        {isRunning && (
          <div className="inline-flex items-center gap-1.5 text-xs text-accent">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>正在思考与回答…</span>
          </div>
        )}
      </div>

      {/* 底部划选引用卡片 + 输入框 */}
      <div className="shrink-0 border-t border-border bg-surface/70 p-2.5">
        {quote && (
          <div className="mb-2 flex items-start justify-between gap-2 rounded-xl border border-accent/30 bg-accent-subtle/50 px-2.5 py-2 text-[11.5px]">
            <div className="min-w-0 flex-1 border-l-2 border-accent pl-2">
              <div className="text-[10.5px] font-medium text-accent">
                引用自{quote.source ? ` ${quote.source}` : " 划选内容"}
              </div>
              <div className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words text-foreground/85">
                {quote.text}
              </div>
            </div>
            <button
              type="button"
              onClick={onClearQuote}
              className="shrink-0 rounded-md p-0.5 text-subtle hover:bg-surface-hover hover:text-foreground"
              title="移除引用"
            >
              <X className="h-3.5 w-3.5" />
            </button>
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
                : quote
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
              disabled={!connected || sending || (!input.trim() && !quote)}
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
