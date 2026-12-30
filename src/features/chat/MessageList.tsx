import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  Copy,
  Feather,
  FileCode2,
  FileDiff,
  Loader2,
  Minimize2,
  RefreshCw,
  Settings,
  Sparkles,
  Terminal,
  XCircle,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import {
  extractUserMessageText,
  PromptJumpRail,
  type PromptAnchorItem,
} from "@/components/PromptJumpRail";
import { ThoughtBlock, ToolActivityBlock } from "@/features/tools/ToolActivityBlock";
import { buildTurnTimelineSegments, type TimelineSegment } from "@/features/tools/toolAggregator";
import { parseUnifiedDiff } from "@/features/diff/diffParser";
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
  activePlan: { explanation: string | null; steps: TurnPlanStep[] } | null;
  compactedAt: number | null;
  cwd: string | null;
  contentWidth?: ContentWidthMode;
  onReconnect: () => void;
  onOpenSettings: () => void;
  onOpenDiff: (diffText?: string) => void;
  onOpenFile: (path: string) => void;
  onQuickPrompt?: (text: string) => void;
  onSyncThread?: () => void;
}

interface TurnFileSummaryEntry {
  path: string;
  added: number;
  removed: number;
  status: "added" | "modified" | "deleted";
}

interface TurnFileSummary {
  files: TurnFileSummaryEntry[];
  totalAdded: number;
  totalRemoved: number;
  diffText: string;
}

type FlatRow =
  | {
      kind: "segment";
      key: string;
      turnId: string;
      turnStatus: string;
      turnDurationMs?: number | null;
      turnError?: string | null;
      segment: TimelineSegment;
      isLastTurn: boolean;
      isCommentary: boolean;
      showAnswerDivider: boolean;
    }
  | {
      kind: "turnSteps";
      key: string;
      turnId: string;
      plan: { explanation: string | null; steps: TurnPlanStep[] };
      isRunning: boolean;
    }
  | {
      kind: "turnFileSummary";
      key: string;
      turnId: string;
      summary: TurnFileSummary;
    };

function countDiffLines(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) added += 1;
    else if (line.startsWith("-")) removed += 1;
  }
  return { added, removed };
}

function summarizeTurnFileChanges(turn: TurnRecord): TurnFileSummary | null {
  const byPath = new Map<string, TurnFileSummaryEntry>();
  const diffChunks: string[] = [];

  if (turn.turnDiff?.trim()) {
    diffChunks.push(turn.turnDiff.trim());
    const parsed = parseUnifiedDiff(turn.turnDiff, "agentTurn");
    for (const f of parsed) {
      const path = f.path;
      const prev = byPath.get(path);
      if (prev) {
        prev.added += f.additions;
        prev.removed += f.deletions;
      } else {
        byPath.set(path, {
          path,
          added: f.additions,
          removed: f.deletions,
          status: f.status === "added" ? "added" : f.status === "deleted" ? "deleted" : "modified",
        });
      }
    }
  }

  for (const item of turn.items ?? []) {
    if (item.type !== "fileChange" || !Array.isArray(item.changes)) continue;
    for (const ch of item.changes) {
      if (!ch.path) continue;
      if (ch.diff?.trim() && !diffChunks.some((c) => c.includes(ch.diff.trim()))) {
        diffChunks.push(ch.diff.trim());
      }
      const normKey = ch.path.replace(/^\/+/, "");
      const existing = byPath.get(ch.path) ?? byPath.get(normKey);
      if (existing) {
        // 用真实绝对路径覆盖 diff header 剥离掉前导斜杠的路径，便于点击预览
        if (ch.path.startsWith("/") && !existing.path.startsWith("/")) {
          byPath.delete(existing.path);
          existing.path = ch.path;
          byPath.set(ch.path, existing);
        }
        continue;
      }
      const stats = ch.diff ? countDiffLines(ch.diff) : { added: 0, removed: 0 };
      const st =
        ch.kind?.type === "add" ? "added" : ch.kind?.type === "delete" ? "deleted" : "modified";
      byPath.set(ch.path, {
        path: ch.path,
        added: stats.added,
        removed: stats.removed,
        status: st,
      });
    }
  }

  const files = Array.from(byPath.values());
  if (files.length === 0) return null;
  let totalAdded = 0;
  let totalRemoved = 0;
  for (const f of files) {
    totalAdded += f.added;
    totalRemoved += f.removed;
  }
  return {
    files,
    totalAdded,
    totalRemoved,
    diffText: diffChunks.join("\n"),
  };
}

const TurnStepsCard: React.FC<{
  plan: { explanation: string | null; steps: TurnPlanStep[] };
  isRunning: boolean;
}> = ({ plan, isRunning }) => {
  const [expanded, setExpanded] = useState(true);
  const doneCount = plan.steps.filter((s) => s.status === "completed").length;
  const totalCount = plan.steps.length;
  const allDone = totalCount > 0 && doneCount === totalCount;

  return (
    <div className="my-2.5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-elevated/80 px-3 py-1 text-xs font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-hover"
      >
        {isRunning && !allDone ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
        ) : allDone ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-success" />
        ) : (
          <Circle className="h-3.5 w-3.5 text-muted" />
        )}
        <span className="font-mono">
          {doneCount}/{totalCount} steps
        </span>
        {expanded ? (
          <ChevronDown className="h-3 w-3 text-subtle" />
        ) : (
          <ChevronRight className="h-3 w-3 text-subtle" />
        )}
      </button>

      {expanded && (
        <div className="mt-2 rounded-2xl border border-border/80 bg-surface-elevated/55 px-4 py-3">
          {plan.explanation && (
            <p className="mb-2 text-xs text-muted">{plan.explanation}</p>
          )}
          <ul className="space-y-1.5">
            {plan.steps.map((st, idx) => (
              <li key={idx} className="flex items-start gap-2.5 text-[13px] leading-snug">
                {st.status === "completed" ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                ) : st.status === "inProgress" ? (
                  <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                ) : st.status === "failed" ? (
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
                ) : (
                  <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-border-strong" />
                )}
                <span className={st.status === "completed" ? "text-foreground/85" : "text-foreground"}>
                  {st.step}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

const TurnFileChangesBar: React.FC<{
  summary: TurnFileSummary;
  onOpenDiff: (diffText?: string) => void;
  onOpenFile: (path: string) => void;
}> = ({ summary, onOpenDiff, onOpenFile }) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="my-2.5 overflow-hidden rounded-2xl border border-border/90 bg-surface-elevated/60">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left transition-colors hover:text-foreground"
        >
          <FileDiff className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="font-medium text-foreground">
            已更改 {summary.files.length} 个文件
          </span>
          {summary.totalAdded > 0 && (
            <span className="font-mono text-[11.5px] font-medium text-success">
              +{summary.totalAdded}
            </span>
          )}
          {summary.totalRemoved > 0 && (
            <span className="font-mono text-[11.5px] font-medium text-danger">
              -{summary.totalRemoved}
            </span>
          )}
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-subtle" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-subtle" />
          )}
        </button>
        <button
          type="button"
          onClick={() => onOpenDiff(summary.diffText || undefined)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-border bg-surface px-2.5 py-1 text-[11.5px] font-medium text-foreground shadow-2xs transition-colors hover:border-border-strong hover:bg-surface-hover"
        >
          <FileDiff className="h-3.5 w-3.5 text-accent" />
          <span>审查</span>
        </button>
      </div>

      {expanded && (
        <div className="border-t border-border/75 bg-surface/70 px-2 py-1.5">
          {summary.files.map((f) => {
            const fileName = f.path.split("/").pop() || f.path;
            return (
              <div
                key={f.path}
                className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-xs transition-colors hover:bg-surface-hover/80"
              >
                <button
                  type="button"
                  onClick={() => onOpenFile(f.path)}
                  title={f.path}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-accent/80" />
                  <span className="truncate font-medium text-foreground hover:text-accent hover:underline">
                    {fileName}
                  </span>
                  <span className="hidden truncate font-mono text-[10.5px] text-subtle sm:inline">
                    {f.path}
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                  {f.status === "added" && (
                    <span className="rounded bg-success/12 px-1.5 py-0.5 text-[10px] text-success">
                      新增
                    </span>
                  )}
                  {f.added > 0 && <span className="text-success">+{f.added}</span>}
                  {f.removed > 0 && <span className="text-danger">-{f.removed}</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

function extractUserText(item: ThreadItem): { text: string; chips: string[] } {
  const parts: string[] = [];
  const chips: string[] = [];
  for (const c of item.content ?? []) {
    if (c.type === "text" && c.text) parts.push(c.text);
    else if (c.type === "mention" && (c.name || c.path)) chips.push(`@${c.name || c.path}`);
    else if (c.type === "skill" && c.name) chips.push(`/${c.name}`);
    else if (c.type === "localImage" && c.path) chips.push(`图片: ${c.path.split("/").pop()}`);
    else if (c.type === "image") chips.push("图片附件");
  }
  return { text: parts.join("\n"), chips };
}

const LONG_MSG_THRESHOLD = 1200;

const UserMessageRow: React.FC<{ item: ThreadItem }> = ({ item }) => {
  const { text, chips } = useMemo(() => extractUserText(item), [item]);
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(text.length <= LONG_MSG_THRESHOLD);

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
    <div className="group flex justify-end py-2.5">
      <div className="relative max-w-[82%] rounded-2xl rounded-tr-sm bg-user-bubble px-4 py-3 text-foreground">
        {chips.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {chips.map((c, idx) => (
              <span
                key={idx}
                className="rounded-full bg-accent-subtle px-2 py-0.5 font-mono text-[11px] text-accent"
              >
                {c}
              </span>
            ))}
          </div>
        )}
        <div className="whitespace-pre-wrap break-words text-[var(--fc-font-size)] leading-relaxed">
          {display}
        </div>
        <div className="mt-1.5 flex items-center justify-end gap-2">
          {text.length > LONG_MSG_THRESHOLD && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-0.5 text-[11px] text-muted hover:text-foreground"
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
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-subtle opacity-0 transition-opacity hover:bg-surface-hover hover:text-foreground group-hover:opacity-100"
          >
            {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? "已复制" : "复制"}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

const AgentMessageRow: React.FC<{
  item: ThreadItem;
  agentKind?: "codex" | "agy";
  isStreaming: boolean;
  isCommentary: boolean;
  showAnswerDivider: boolean;
  durationMs?: number | null;
  onOpenFile: (path: string) => void;
}> = ({ item, agentKind = "codex", isStreaming, isCommentary, showAnswerDivider, durationMs, onOpenFile }) => {
  const [copied, setCopied] = useState(false);
  const text = item.text ?? "";
  const isAgy = agentKind === "agy";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  // 中间过程解说（Codex commentary）：轻盈次级时间线样式，不与最终回答抢视觉重点
  if (isCommentary) {
    return (
      <div className="my-1.5 border-l-2 border-border-strong/70 pl-3 text-[13px] leading-relaxed text-muted">
        <MarkdownRenderer content={text} isStreaming={isStreaming} onFileClick={onOpenFile} />
      </div>
    );
  }

  return (
    <div className="group py-2.5">
      {showAnswerDivider && (
        <div className="mb-2.5 flex items-center gap-2 text-[11px] font-medium text-subtle">
          <span className={`h-1.5 w-1.5 rounded-full ${isAgy ? "bg-accent" : "bg-codex"}`} />
          <span className={isAgy ? "text-accent" : "text-codex"}>
            {isAgy ? "AGY 答复" : "Codex 答复"}
          </span>
          <span className="h-px flex-1 bg-border/70" />
        </div>
      )}
      <div className="text-foreground">
        <MarkdownRenderer content={text} isStreaming={isStreaming} onFileClick={onOpenFile} />
      </div>
      {!isStreaming && text.trim() && (
        <div className="mt-2 flex items-center gap-3 text-[11px] text-subtle">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 opacity-0 transition-opacity hover:bg-surface-hover hover:text-foreground group-hover:opacity-100"
          >
            {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? "已复制" : "复制回复"}</span>
          </button>
          {durationMs != null && durationMs > 0 && (
            <span className="font-mono">耗时 {(durationMs / 1000).toFixed(1)}s</span>
          )}
        </div>
      )}
    </div>
  );
};

export const MessageList: React.FC<MessageListProps> = ({
  viewKey = "default",
  profile,
  connectionState,
  connectionDetail,
  lastExitEvent,
  turns,
  activePlan,
  compactedAt,
  cwd,
  contentWidth = "comfortable",
  onReconnect,
  onOpenSettings,
  onOpenDiff,
  onOpenFile,
  onQuickPrompt,
  onSyncThread,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastScrollTopRef = useRef(0);
  const scrollSignalRafRef = useRef(0);
  const [autoScroll, setAutoScroll] = useState(true);
  const [scrollSignal, setScrollSignal] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  // 超长会话默认渲染最新 120 行，用户可向上点击展开更早记录；始终使用浏览器原生文档流，杜绝任何定位重叠
  const [visibleLimit, setVisibleLimit] = useState(120);

  const widthClass =
    contentWidth === "full"
      ? "max-w-none"
      : contentWidth === "wide"
        ? "max-w-5xl"
        : "max-w-3xl";

  const flatRows = useMemo<FlatRow[]>(() => {
    const out: FlatRow[] = [];
    turns.forEach((turn, tIdx) => {
      const isLastTurn = tIdx === turns.length - 1;
      const segs = buildTurnTimelineSegments(turn.id, turn.items ?? []);
      const turnPlan =
        turn.plan && turn.plan.steps.length > 0
          ? turn.plan
          : isLastTurn && activePlan && activePlan.steps.length > 0
            ? activePlan
            : null;
      const fileSummary = summarizeTurnFileChanges(turn);

      // 找到本轮最后一条 agentMessage，用于区分过程解说与最终答复
      let lastAgentIdx = -1;
      let hadActivityBefore = false;
      let insertedPlan = false;
      segs.forEach((s, i) => {
        if (s.kind === "agentMessage") lastAgentIdx = i;
      });
      segs.forEach((segment, sIdx) => {
        // 将本轮步骤卡紧接在用户消息之后、过程与回答之前展示
        if (turnPlan && !insertedPlan && segment.kind !== "userMessage") {
          out.push({
            kind: "turnSteps",
            key: `${turn.id}-steps`,
            turnId: turn.id,
            plan: turnPlan,
            isRunning: turn.status === "inProgress",
          });
          insertedPlan = true;
        }
        if (segment.kind === "activityRun" || segment.kind === "thought") {
          hadActivityBefore = true;
        }
        const isCommentary =
          segment.kind === "agentMessage" &&
          (segment.item.phase === "commentary" ||
            (sIdx !== lastAgentIdx && segment.item.phase !== "final_answer"));
        const showAnswerDivider =
          segment.kind === "agentMessage" &&
          !isCommentary &&
          sIdx === lastAgentIdx &&
          (hadActivityBefore || Boolean(turnPlan));
        out.push({
          kind: "segment",
          key: `${turn.id}-${sIdx}-${
            segment.kind === "activityRun" || segment.kind === "thought"
              ? segment.id
              : segment.item.id
          }`,
          turnId: turn.id,
          turnStatus: turn.status,
          turnDurationMs: turn.durationMs,
          turnError: turn.error?.message ?? null,
          segment,
          isLastTurn,
          isCommentary,
          showAnswerDivider,
        });
      });

      if (turnPlan && !insertedPlan) {
        out.push({
          kind: "turnSteps",
          key: `${turn.id}-steps`,
          turnId: turn.id,
          plan: turnPlan,
          isRunning: turn.status === "inProgress",
        });
      }

      if (fileSummary) {
        out.push({
          kind: "turnFileSummary",
          key: `${turn.id}-files`,
          turnId: turn.id,
          summary: fileSummary,
        });
      }
    });
    return out;
  }, [turns, activePlan]);

  const hiddenCount = Math.max(0, flatRows.length - visibleLimit);
  const visibleRows = useMemo(
    () => (hiddenCount > 0 ? flatRows.slice(hiddenCount) : flatRows),
    [flatRows, hiddenCount]
  );

  // 提取全部用户提问锚点，供右侧圆点导航快速跳转（支持自动展开更早折叠消息）
  const promptAnchors = useMemo<PromptAnchorItem[]>(() => {
    const items: PromptAnchorItem[] = [];
    for (const row of flatRows) {
      if (row.kind !== "segment" || row.segment.kind !== "userMessage") continue;
      const text = extractUserMessageText(row.segment.item);
      if (!text) continue;
      const singleLine = text.replace(/\s+/g, " ").trim();
      items.push({
        anchorId: row.key,
        index: items.length + 1,
        preview: singleLine.length > 96 ? `${singleLine.slice(0, 96)}…` : singleLine,
        isLong: text.length >= 60 || text.includes("\n"),
      });
    }
    return items;
  }, [flatRows]);

  const handleBeforePromptJump = (anchorId: string) => {
    setAutoScroll(false);
    const targetIdx = flatRows.findIndex((r) => r.key === anchorId);
    if (targetIdx >= 0 && targetIdx < hiddenCount) {
      setVisibleLimit(flatRows.length - targetIdx + 20);
    }
  };

  // 监测用户主动向上翻阅：仅当 scrollTop 主动减小且离开底部 > 80px 时暂停自动跟随
  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const prevTop = lastScrollTopRef.current;
    const curTop = el.scrollTop;
    lastScrollTopRef.current = curTop;
    const distanceFromBottom = el.scrollHeight - curTop - el.clientHeight;
    if (distanceFromBottom < 60) {
      setAutoScroll(true);
    } else if (curTop < prevTop - 4) {
      setAutoScroll(false);
    }
    if (!scrollSignalRafRef.current) {
      scrollSignalRafRef.current = requestAnimationFrame(() => {
        scrollSignalRafRef.current = 0;
        setScrollSignal((n) => n + 1);
      });
    }
  };

  // 流式输出或新增消息时自动滚动到底部（含思考摘要长度，避免流式思考时丢失跟随）
  const lastTurnTextLen = useMemo(() => {
    const last = turns[turns.length - 1];
    if (!last) return 0;
    return last.items.reduce(
      (acc, it) =>
        acc +
        (it.text?.length ?? 0) +
        (it.aggregatedOutput?.length ?? 0) +
        (Array.isArray(it.summary) ? it.summary.join("").length : 0),
      0
    );
  }, [turns]);

  // 每次进入/切换会话或 Agent 时：强制恢复自动跟随并稳稳贴底
  useEffect(() => {
    setAutoScroll(true);
    const snapBottom = () => {
      const el = scrollRef.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
    };
    snapBottom();
    const t1 = setTimeout(snapBottom, 40);
    const t2 = setTimeout(snapBottom, 160);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [viewKey]);

  useEffect(() => {
    if (!autoScroll || flatRows.length === 0) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
  }, [autoScroll, flatRows.length, lastTurnTextLen]);

  const scrollToBottom = () => {
    setAutoScroll(true);
    const el = scrollRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      lastScrollTopRef.current = el.scrollHeight;
    }
  };

  const runningTurn = useMemo(
    () => [...turns].reverse().find((t) => t.status === "inProgress") ?? null,
    [turns]
  );
  const isRunning = Boolean(runningTurn);

  // 实时执行耗时秒表（清晰反馈后台仍在工作而非假死）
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

  const runningPhaseText = useMemo(() => {
    if (!runningTurn) return "";
    const engine = profile?.agentKind === "agy" ? "AGY" : "Codex";
    const lastItem = runningTurn.items[runningTurn.items.length - 1];
    if (!lastItem) return `${engine} 正在思考中…`;
    if (lastItem.type === "reasoning") return `${engine} 正在深度思考…`;
    if (lastItem.type === "commandExecution") return `${engine} 正在执行命令或检索…`;
    if (lastItem.type === "mcpToolCall") return `${engine} 正在调用 MCP 工具…`;
    if (lastItem.type === "fileChange") return `${engine} 正在写入文件改动…`;
    if (lastItem.type === "agentMessage") return `${engine} 正在生成回复…`;
    return `${engine} 正在执行任务…`;
  }, [runningTurn, profile?.agentKind]);

  // 连接错误态或空白首页
  if (turns.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="w-full max-w-xl space-y-5">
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
            <div className="space-y-5 py-8">
              <div
                className={`mx-auto flex h-12 w-12 items-center justify-center rounded-2xl ${
                  profile?.agentKind === "agy"
                    ? "bg-accent-subtle text-accent"
                    : "bg-codex-subtle text-codex"
                }`}
              >
                {profile?.agentKind === "agy" ? (
                  <Sparkles className="h-6 w-6" strokeWidth={1.8} />
                ) : profile ? (
                  <Terminal className="h-6 w-6" strokeWidth={1.8} />
                ) : (
                  <Feather className="h-6 w-6" strokeWidth={1.8} />
                )}
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                      profile?.agentKind === "agy"
                        ? "bg-accent-subtle text-accent"
                        : "bg-codex-subtle text-codex"
                    }`}
                  >
                    {profile?.agentKind === "agy" ? "AGY" : "Codex"}
                  </span>
                </div>
                <h2 className="font-editorial text-2xl font-medium tracking-tight text-foreground">
                  今天想一起构建什么？
                </h2>
                <p className="text-xs text-muted">
                  {profile?.name ?? "未选择环境"}
                  {cwd ? ` · ${cwd}` : ""}
                </p>
              </div>
              {onQuickPrompt && connectionState === "connected" && (
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  {[
                    "概览当前项目的目录结构与核心模块",
                    "检查当前 Git 工作区状态与近期改动",
                    "帮我分析一个报错或代码设计问题",
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => onQuickPrompt(prompt)}
                      className="rounded-full border border-border/90 bg-surface px-4 py-2 text-xs text-muted shadow-2xs transition-all hover:border-border-strong hover:bg-surface-hover hover:text-foreground"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex-1 overflow-hidden">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        data-selection-quote-zone="对话内容"
        className="h-full overflow-y-auto px-4 py-3"
      >
        <div className={`mx-auto w-full ${widthClass}`}>
          {hiddenCount > 0 && (
            <div className="mb-3 flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + 120)}
                className="rounded-full border border-border bg-surface px-3.5 py-1 text-xs text-muted shadow-2xs transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                加载更早消息（还有 {hiddenCount} 条）
              </button>
            </div>
          )}

          {/* 原生文档流消息列表（零 position:absolute，物理级杜绝动态高度/折行/缩放引起的重叠错位） */}
          <div className="flex flex-col">
            {visibleRows.map((row) => (
              <div
                key={row.key}
                data-turn-id={row.turnId}
                data-prompt-anchor={
                  row.kind === "segment" && row.segment.kind === "userMessage"
                    ? row.key
                    : undefined
                }
                className="w-full"
              >
                  {row.kind === "turnSteps" && (
                    <TurnStepsCard plan={row.plan} isRunning={row.isRunning} />
                  )}
                  {row.kind === "turnFileSummary" && (
                    <TurnFileChangesBar
                      summary={row.summary}
                      onOpenDiff={onOpenDiff}
                      onOpenFile={onOpenFile}
                    />
                  )}
                  {row.kind === "segment" && (
                    <>
                      {row.segment.kind === "userMessage" && (
                        <UserMessageRow item={row.segment.item} />
                      )}
                      {row.segment.kind === "agentMessage" && (
                        <AgentMessageRow
                          item={row.segment.item}
                          agentKind={profile?.agentKind}
                          isStreaming={row.turnStatus === "inProgress" && row.isLastTurn}
                          isCommentary={row.isCommentary}
                          showAnswerDivider={row.showAnswerDivider}
                          durationMs={row.turnDurationMs}
                          onOpenFile={onOpenFile}
                        />
                      )}
                      {row.segment.kind === "thought" && (
                        <ThoughtBlock
                          items={row.segment.items}
                          isRunning={row.segment.isRunning && row.turnStatus === "inProgress"}
                        />
                      )}
                      {row.segment.kind === "activityRun" && (
                        <ToolActivityBlock
                          groups={row.segment.groups}
                          totalCount={row.segment.totalCount}
                          hasRunning={row.segment.hasRunning && row.turnStatus === "inProgress"}
                          defaultExpanded={false}
                          onOpenDiff={() => onOpenDiff()}
                          onOpenFile={onOpenFile}
                        />
                      )}
                      {row.segment.kind === "plan" && (
                        <div className="my-2 rounded-2xl border border-border bg-surface p-3.5">
                          <div className="mb-1.5 text-xs font-semibold text-foreground">
                            执行计划
                          </div>
                          <MarkdownRenderer
                            content={row.segment.item.text ?? ""}
                            isStreaming={row.turnStatus === "inProgress" && row.isLastTurn}
                            onFileClick={onOpenFile}
                          />
                        </div>
                      )}
                      {row.segment.kind === "compaction" && (
                        <div className="my-2 flex items-center justify-center gap-1.5 py-1 text-[11px] text-subtle">
                          <Minimize2 className="h-3 w-3" />
                          <span>已执行上下文压缩</span>
                        </div>
                      )}
                    </>
                  )}
              </div>
            ))}
          </div>

          {/* 轮次错误提示 */}
          {turns.length > 0 && (() => {
            const last = turns[turns.length - 1];
            return (
              <div className="space-y-2 pb-4">
                {last.error?.message && (
                  <div className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{last.error.message}</span>
                  </div>
                )}
                {last.status === "interrupted" && (
                  <div className="text-xs text-subtle">本轮任务已由用户中断。</div>
                )}
              </div>
            );
          })()}

          {compactedAt && (
            <div className="pb-2 text-center text-[11px] text-subtle">
              上下文已于 {new Date(compactedAt).toLocaleTimeString()} 完成压缩
            </div>
          )}

          {isRunning && (
            <div className="flex items-center justify-between gap-2 pb-4 pt-1 text-xs text-muted">
              <div className="flex items-center gap-2">
                <Loader2
                  className={`h-3.5 w-3.5 animate-spin ${
                    profile?.agentKind === "agy" ? "text-accent" : "text-codex"
                  }`}
                />
                <span className="font-medium text-foreground/85">{runningPhaseText}</span>
                {elapsedSec > 0 && (
                  <span className="font-mono text-[11px] text-subtle">
                    {elapsedSec >= 60
                      ? `${Math.floor(elapsedSec / 60)}m ${elapsedSec % 60}s`
                      : `${elapsedSec}s`}
                  </span>
                )}
              </div>
              {onSyncThread && (
                <button
                  type="button"
                  onClick={onSyncThread}
                  title="从服务端同步当前会话最新状态"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>同步状态</span>
                </button>
              )}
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
      {!autoScroll && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute right-10 bottom-4 inline-flex items-center gap-1 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground shadow-md transition-colors hover:bg-surface-hover"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          <span>回到最新消息</span>
        </button>
      )}
    </div>
  );
};
