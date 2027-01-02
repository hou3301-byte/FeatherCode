import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCode2,
  FileText,
  Loader2,
  Pause,
  Play,
  Plug,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import type { ThreadItem } from "@/types/codex";
import type { ClassifiedToolItem, ToolActivityGroup, ToolCategory } from "./toolAggregator";

export interface TaskLogTailResult {
  path: string;
  content: string;
  totalBytes: number;
  truncated: boolean;
  modifiedAtMs: number | null;
  exists: boolean;
}

export type TaskLogTailFn = (logPath: string) => Promise<TaskLogTailResult | null>;

export interface SubagentEventEntry {
  kind: "thinking" | "tool" | "message" | string;
  title: string;
  detail?: string;
  time?: string;
}

export interface SubagentSnapshot {
  found: boolean;
  conversationId?: string | null;
  logPath?: string | null;
  role?: string | null;
  agentType?: string | null;
  model?: string | null;
  prompt?: string | null;
  status?: "running" | "completed" | "failed" | string;
  stepCount?: number;
  toolCallCount?: number;
  currentAction?: string | null;
  latestThinking?: string | null;
  latestOutput?: string | null;
  updatedAtMs?: number | null;
  recentEvents?: SubagentEventEntry[];
}

export type SubagentInspectFn = (params: {
  subagentId?: string | null;
  logPath?: string | null;
  subagentIndex?: number;
  roleHint?: string | null;
}) => Promise<SubagentSnapshot | null>;

const TaskLogTailContext = createContext<TaskLogTailFn | null>(null);
const SubagentInspectContext = createContext<SubagentInspectFn | null>(null);

export const TaskLogTailProvider: React.FC<{
  tailTaskLog?: TaskLogTailFn | null;
  inspectSubagent?: SubagentInspectFn | null;
  children: React.ReactNode;
}> = ({ tailTaskLog = null, inspectSubagent = null, children }) => (
  <TaskLogTailContext.Provider value={tailTaskLog}>
    <SubagentInspectContext.Provider value={inspectSubagent}>
      {children}
    </SubagentInspectContext.Provider>
  </TaskLogTailContext.Provider>
);

export interface BackgroundTaskInfo {
  taskId: string | null;
  logPath: string | null;
  running: boolean;
}

export function extractBackgroundTaskInfo(item: ThreadItem): BackgroundTaskInfo | null {
  if (item.backgroundTask && (item.backgroundTask.taskId || item.backgroundTask.logPath)) {
    return {
      taskId: item.backgroundTask.taskId ?? null,
      logPath: item.backgroundTask.logPath ?? null,
      running: Boolean(item.backgroundTask.running),
    };
  }
  const text = item.aggregatedOutput;
  if (!text) return null;

  let taskId: string | null = null;
  let logPath: string | null = null;
  let running: boolean | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (!taskId) {
      const mId = /(?:task id:|Task:)\s*"?([^\s"]+)"?/i.exec(line);
      if (mId?.[1]) {
        taskId = mId[1];
        if (running === null) running = true;
      }
    }
    if (!logPath) {
      const mLog = /file:\/\/(\/[^\s"'(),;]+)/.exec(line);
      if (mLog?.[1]) {
        logPath = mLog[1];
      }
    }
    const lower = line.toLowerCase();
    if (lower.includes("status: running") || lower.includes("running as a background task")) {
      running = true;
    } else if (
      lower.includes("status: completed") ||
      lower.includes("status: failed") ||
      lower.includes("status: canceled") ||
      lower.includes("status: cancelled") ||
      lower.includes("was canceled") ||
      lower.includes("finished with result")
    ) {
      running = false;
    }
  }

  if (!taskId && !logPath) return null;
  return { taskId, logPath, running: running ?? false };
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function shortTaskId(id: string | null): string {
  if (!id) return "后台任务";
  const seg = id.split("/").pop() ?? id;
  return seg.length > 20 ? `${seg.slice(0, 19)}…` : seg;
}

/**
 * 思考过程展示组件：
 * - 单层折叠结构，避免重复标题嵌套；
 * - 思考中默认展开并按细左竖线流式展示；思考完成后自动收起为单行「已思考」，点击可随时回看。
 */
export const ThoughtBlock: React.FC<{
  items: ThreadItem[];
  isRunning: boolean;
  compact?: boolean;
}> = ({ items, isRunning, compact = false }) => {
  const [expanded, setExpanded] = useState(isRunning);
  const [userToggled, setUserToggled] = useState(false);

  useEffect(() => {
    if (!userToggled) {
      setExpanded(isRunning);
    }
  }, [isRunning, userToggled]);

  const paragraphs: string[] = [];
  for (const it of items) {
    if (Array.isArray(it.summary)) {
      for (const s of it.summary) {
        if (typeof s === "string" && s.trim()) paragraphs.push(s.trim());
      }
    }
  }

  if (paragraphs.length === 0 && !isRunning) return null;

  const firstLine = paragraphs[0]?.replace(/\s+/g, " ").trim() ?? "";
  const preview = firstLine.length > 72 ? `${firstLine.slice(0, 72)}…` : firstLine;

  return (
    <div className={compact ? "py-0.5" : "my-1"}>
      <button
        type="button"
        onClick={() => {
          setUserToggled(true);
          setExpanded((v) => !v);
        }}
        className="group inline-flex max-w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-[12px] transition-colors hover:bg-surface-hover/70"
      >
        {isRunning ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
        ) : (
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-subtle transition-colors group-hover:text-muted" />
        )}
        <span
          className={`shrink-0 font-medium ${
            isRunning ? "text-foreground" : "text-muted group-hover:text-foreground"
          }`}
        >
          {isRunning ? "正在思考…" : paragraphs.length > 1 ? `思考摘要 · ${paragraphs.length} 段` : "思考摘要"}
        </span>
        {!expanded && preview && (
          <span className="min-w-0 truncate text-[11.5px] text-subtle">{preview}</span>
        )}
        <ChevronRight
          className={`h-3 w-3 shrink-0 text-subtle motion-safe:transition-transform ${
            expanded ? "rotate-90" : ""
          }`}
        />
      </button>

      {expanded && paragraphs.length > 0 && (
        <div className="mt-1 ml-2.5 space-y-2 border-l border-border-strong/80 py-0.5 pl-3 text-[12.5px] leading-relaxed text-muted">
          {paragraphs.map((p, idx) => (
            <p key={idx} className="whitespace-pre-wrap break-words">
              {p}
            </p>
          ))}
        </div>
      )}
    </div>
  );
};

interface ToolActivityBlockProps {
  groups: ToolActivityGroup[];
  totalCount: number;
  hasRunning: boolean;
  defaultExpanded?: boolean;
  /** 扁平模式：用于统一执行面板内部，去掉外层边框避免框套框 */
  flat?: boolean;
  onOpenDiff?: () => void;
  onOpenFile?: (path: string) => void;
}

function CategoryIcon({ category, className }: { category: ToolCategory; className?: string }) {
  switch (category) {
    case "read":
      return <FileText className={className} />;
    case "search":
      return <Search className={className} />;
    case "command":
      return <Terminal className={className} />;
    case "fileChange":
      return <FileCode2 className={className} />;
    case "mcp":
      return <Plug className={className} />;
    case "subagent":
      return <Bot className={className} />;
    default:
      return <Wrench className={className} />;
  }
}

const MiniCopyButton: React.FC<{ text: string; label?: string }> = ({ text, label = "复制" }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
      title={copied ? "已复制" : label}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
    >
      {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
      <span>{copied ? "已复制" : label}</span>
    </button>
  );
};

function formatStructuredPayload(val: unknown): string {
  if (typeof val === "string") return val;
  try {
    const raw = JSON.stringify(val, null, 2);
    return raw.length > 4000 ? `${raw.slice(0, 4000)}\n…(已截断)` : raw;
  } catch {
    return String(val);
  }
}

/**
 * 实时脚本输出与后台任务 Live Tail 终端视图：
 * - 运行中的前台命令输出自动跟底滚动，上滑自动释放并显示「最新输出」按钮；
 * - 后台任务自动通过安全 `tailTaskLog` 按 1.5s 周期拉取磁盘最新日志，支持暂停/恢复/手动刷新与一键打开完整日志。
 */
const LiveCommandOutputBox: React.FC<{
  item: ThreadItem;
  isRunning: boolean;
  bg: BackgroundTaskInfo | null;
  onOpenFile?: (path: string) => void;
}> = ({ item, isRunning, bg, onOpenFile }) => {
  const tailTaskLog = useContext(TaskLogTailContext);
  const logPath = bg?.logPath ?? null;
  const canTail = Boolean(logPath && tailTaskLog);

  const [following, setFollowing] = useState<boolean>(Boolean(bg?.running && canTail));
  const [tailData, setTailData] = useState<TaskLogTailResult | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [autoPinBottom, setAutoPinBottom] = useState(true);
  const preRef = useRef<HTMLPreElement | null>(null);
  const autoPinRef = useRef(true);

  const fetchTail = useCallback(async () => {
    if (!logPath || !tailTaskLog) return;
    setRefreshing(true);
    try {
      const res = await tailTaskLog(logPath);
      if (res) setTailData(res);
    } catch {
      // ignore transient read errors
    } finally {
      setRefreshing(false);
    }
  }, [logPath, tailTaskLog]);

  // 后台任务状态切换时自动同步默认跟踪态
  useEffect(() => {
    if (!canTail) {
      setFollowing(false);
      return;
    }
    if (bg?.running) {
      setFollowing(true);
    } else if (bg && !bg.running) {
      // 刚结束时抓最后一次完整末尾日志并停止自动轮询
      void fetchTail();
      setFollowing(false);
    }
  }, [bg?.running, bg, canTail, fetchTail]);

  const fetchedOnceRef = useRef(false);
  // 初始展开有 logPath 时抓取一次最新日志；following 开启时每 1.5s 轮询
  useEffect(() => {
    if (!canTail) return;
    if (!fetchedOnceRef.current) {
      fetchedOnceRef.current = true;
      void fetchTail();
    }
    if (!following) return;
    const timer = window.setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void fetchTail();
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [canTail, following, fetchTail]);

  const displayOutput = useMemo(() => {
    if (tailData?.exists && tailData.content.trim().length > 0) {
      return tailData.content;
    }
    return item.aggregatedOutput ?? "";
  }, [tailData, item.aggregatedOutput]);

  useEffect(() => {
    const el = preRef.current;
    if (!el || !autoPinRef.current) return;
    if (isRunning || following || Boolean(bg?.running)) {
      el.scrollTop = el.scrollHeight;
    }
  }, [displayOutput, isRunning, following, bg?.running]);

  const handleScroll = () => {
    const el = preRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
    autoPinRef.current = atBottom;
    setAutoPinBottom(atBottom);
  };

  const jumpToBottom = () => {
    const el = preRef.current;
    if (!el) return;
    autoPinRef.current = true;
    setAutoPinBottom(true);
    el.scrollTop = el.scrollHeight;
  };

  if (!displayOutput && !isRunning && !bg) return null;

  const isLiveActive = isRunning || following || Boolean(bg?.running);
  const updatedTimeLabel = tailData?.modifiedAtMs
    ? new Date(tailData.modifiedAtMs).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      })
    : null;

  return (
    <div className="relative overflow-hidden rounded-lg bg-surface/90 ring-1 ring-border/75">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-surface-elevated/45 px-2.5 py-1 text-[10.5px] text-subtle">
        <div className="flex min-w-0 items-center gap-1.5">
          {isLiveActive ? (
            <span className="fc-pulse-dot h-1.5 w-1.5 shrink-0 rounded-full bg-codex" />
          ) : (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-border-strong" />
          )}
          <span className="font-mono font-medium text-foreground/85">
            {bg ? `后台日志 · ${shortTaskId(bg.taskId)}` : isRunning ? "实时输出" : "输出"}
          </span>
          {tailData?.exists && tailData.totalBytes > 0 && (
            <span className="font-mono tabular-nums text-subtle">
              {formatByteSize(tailData.totalBytes)}
              {tailData.truncated ? "（末尾）" : ""}
            </span>
          )}
          {updatedTimeLabel && (
            <span className="font-mono tabular-nums text-subtle">· {updatedTimeLabel}</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {canTail && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setFollowing((v) => !v);
                }}
                title={following ? "暂停实时日志跟踪" : "开启后台日志实时跟踪"}
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] transition-colors ${
                  following
                    ? "bg-codex-subtle font-medium text-codex"
                    : "text-subtle hover:bg-surface-hover hover:text-foreground"
                }`}
              >
                {following ? <Pause className="h-2.5 w-2.5" /> : <Play className="h-2.5 w-2.5" />}
                <span>{following ? "实时跟踪" : "继续跟踪"}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void fetchTail();
                }}
                title="立即刷新最新日志"
                className="inline-flex items-center rounded-md p-1 text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin text-codex" : ""}`} />
              </button>
            </>
          )}
          {logPath && onOpenFile && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenFile(logPath);
              }}
              title={`在右侧预览完整日志：${logPath}`}
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10.5px] text-codex transition-colors hover:bg-codex-subtle"
            >
              <ExternalLink className="h-2.5 w-2.5" />
              <span>完整日志</span>
            </button>
          )}
          {displayOutput && <MiniCopyButton text={displayOutput} />}
        </div>
      </div>

      <pre
        ref={preRef}
        onScroll={handleScroll}
        className="max-h-56 max-w-full overflow-auto px-2.5 py-2 font-mono text-[11.5px] leading-snug text-muted [overflow-anchor:none]"
      >
        {displayOutput || (isLiveActive ? "等待脚本输出…" : "暂无输出内容")}
      </pre>

      {isLiveActive && !autoPinBottom && (
        <button
          type="button"
          onClick={jumpToBottom}
          className="absolute right-2.5 bottom-2 inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface/95 px-2 py-0.5 text-[10.5px] font-medium text-foreground shadow-sm backdrop-blur-xs hover:bg-surface-hover"
        >
          <ArrowDown className="h-2.5 w-2.5" />
          <span>最新输出</span>
        </button>
      )}
    </div>
  );
};

function resolveSubagentThreadId(item: ThreadItem): string | null {
  if (typeof item.agentThreadId === "string" && item.agentThreadId.trim()) {
    return item.agentThreadId.trim();
  }
  if (Array.isArray(item.receiverThreadIds)) {
    const first = item.receiverThreadIds.find((id) => typeof id === "string" && id.trim());
    if (first) return first.trim();
  }
  return null;
}

const SubagentMonitorCard: React.FC<{
  item: ThreadItem;
  snapshot: SubagentSnapshot | null;
  following: boolean;
  refreshing: boolean;
  onToggleFollow: () => void;
  onRefresh: () => void;
  onOpenFile?: (path: string) => void;
}> = ({ item, snapshot, following, refreshing, onToggleFollow, onRefresh, onOpenFile }) => {
  const role = snapshot?.role || (item.agentPath && item.agentPath !== "invoke_subagent" ? item.agentPath : null);
  const agentType = snapshot?.agentType || item.kind || null;
  const model = snapshot?.model || item.model || null;
  const prompt = snapshot?.prompt || item.prompt || null;
  const logPath = snapshot?.logPath || item.logPath || null;
  const status = snapshot?.status || (item.status === "inProgress" ? "running" : "completed");
  const isLive = status === "running" || following;
  const events = snapshot?.recentEvents ?? [];
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el && isLive) {
      el.scrollTop = el.scrollHeight;
    }
  }, [events.length, snapshot?.currentAction, isLive]);

  return (
    <div className="overflow-hidden rounded-lg bg-surface/90 ring-1 ring-border/75">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-surface-elevated/45 px-2.5 py-1.5 text-[10.5px] text-subtle">
        <div className="flex min-w-0 items-center gap-1.5">
          {status === "running" ? (
            <span className="fc-pulse-dot h-1.5 w-1.5 shrink-0 rounded-full bg-codex" />
          ) : status === "failed" ? (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-danger" />
          ) : (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
          )}
          <span className="font-medium text-foreground/90">
            {role ? `子代理 · ${role}` : "子代理执行进度"}
          </span>
          {agentType && (
            <span className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-muted">
              {agentType}
            </span>
          )}
          {model && (
            <span className="truncate font-mono text-[10px] text-subtle">{model}</span>
          )}
          {(snapshot?.stepCount ?? 0) > 0 && (
            <span className="font-mono tabular-nums text-subtle">
              · {snapshot?.stepCount} 步 / {snapshot?.toolCallCount ?? 0} 工具
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFollow();
            }}
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] transition-colors ${
              following
                ? "bg-codex-subtle font-medium text-codex"
                : "text-subtle hover:bg-surface-hover hover:text-foreground"
            }`}
          >
            {following ? <Pause className="h-2.5 w-2.5" /> : <Play className="h-2.5 w-2.5" />}
            <span>{following ? "实时跟踪" : "继续跟踪"}</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRefresh();
            }}
            title="立即刷新子代理进度"
            className="inline-flex items-center rounded-md p-1 text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin text-codex" : ""}`} />
          </button>
          {logPath && onOpenFile && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenFile(logPath);
              }}
              title={`在右侧预览子代理日志：${logPath}`}
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10.5px] text-codex transition-colors hover:bg-codex-subtle"
            >
              <ExternalLink className="h-2.5 w-2.5" />
              <span>完整日志</span>
            </button>
          )}
        </div>
      </div>

      <div className="space-y-2 px-2.5 py-2 text-[11.5px]">
        {prompt && (
          <div className="rounded-md bg-surface-elevated/55 px-2 py-1.5 text-muted">
            <span className="mr-1.5 font-medium text-foreground/80">委派任务：</span>
            <span className="line-clamp-2 whitespace-pre-wrap break-words">{prompt}</span>
          </div>
        )}

        {snapshot?.currentAction && status === "running" && (
          <div className="flex items-center gap-1.5 rounded-md bg-codex-subtle/70 px-2 py-1 text-codex">
            <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
            <span className="truncate font-medium">{snapshot.currentAction}</span>
          </div>
        )}

        {events.length > 0 ? (
          <div
            ref={listRef}
            className="max-h-44 space-y-1 overflow-y-auto pr-1 [overflow-anchor:none]"
          >
            {events.map((ev, idx) => (
              <div key={idx} className="flex items-start gap-1.5 leading-snug">
                <span className="mt-0.5 shrink-0 font-mono text-[10px] tabular-nums text-subtle">
                  {ev.time || `#${idx + 1}`}
                </span>
                <span
                  className={`shrink-0 rounded px-1 py-0.2 text-[9.5px] font-medium ${
                    ev.kind === "tool"
                      ? "bg-codex-subtle text-codex"
                      : ev.kind === "message"
                        ? "bg-success/15 text-success"
                        : "bg-surface-elevated text-subtle"
                  }`}
                >
                  {ev.kind === "tool" ? "工具" : ev.kind === "message" ? "汇报" : "思考"}
                </span>
                <span className="min-w-0 flex-1 break-words text-foreground/85">
                  {ev.title}
                  {ev.detail ? <span className="text-muted"> · {ev.detail}</span> : null}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-subtle">
            {status === "running"
              ? "子代理已启动，正在等待实时步骤输出…"
              : item.aggregatedOutput || "暂无更多子代理日志"}
          </div>
        )}

        {snapshot?.latestOutput && (
          <div className="rounded-md border border-border/70 bg-surface-elevated/40 p-2">
            <div className="mb-1 flex items-center justify-between text-[10.5px] text-subtle">
              <span className="font-medium text-foreground/80">最新汇报内容</span>
              <MiniCopyButton text={snapshot.latestOutput} />
            </div>
            <div className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words leading-relaxed text-foreground/90">
              {snapshot.latestOutput}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const ToolDetailBody: React.FC<{
  item: ThreadItem;
  category: ToolCategory;
  isRunning: boolean;
  bg: BackgroundTaskInfo | null;
  subagentSnapshot?: SubagentSnapshot | null;
  subagentFollowing?: boolean;
  subagentRefreshing?: boolean;
  onToggleSubagentFollow?: () => void;
  onRefreshSubagent?: () => void;
  onOpenDiff?: () => void;
  onOpenFile?: (path: string) => void;
}> = ({
  item,
  category,
  isRunning,
  bg,
  subagentSnapshot = null,
  subagentFollowing = false,
  subagentRefreshing = false,
  onToggleSubagentFollow,
  onRefreshSubagent,
  onOpenDiff,
  onOpenFile,
}) => (
  <div className="mt-1 ml-3 min-w-0 max-w-full space-y-2 overflow-hidden border-l border-border-strong/70 py-1 pl-3 text-xs">
    {category === "subagent" && (
      <SubagentMonitorCard
        item={item}
        snapshot={subagentSnapshot}
        following={subagentFollowing}
        refreshing={subagentRefreshing}
        onToggleFollow={() => onToggleSubagentFollow?.()}
        onRefresh={() => onRefreshSubagent?.()}
        onOpenFile={onOpenFile}
      />
    )}

    {category !== "subagent" && item.type === "commandExecution" && (
      <>
        {item.command && (
          <div className="overflow-hidden rounded-lg bg-surface/85 ring-1 ring-border/70">
            <div className="flex items-center justify-between border-b border-border/60 px-2.5 py-1 text-[10.5px] text-subtle">
              <span className="font-mono">命令</span>
              <MiniCopyButton text={item.command} />
            </div>
            <div className="max-w-full overflow-x-auto whitespace-pre-wrap break-all px-2.5 py-1.5 font-mono text-[11.5px] text-foreground">
              $ {item.command}
            </div>
          </div>
        )}
        <LiveCommandOutputBox
          item={item}
          isRunning={isRunning}
          bg={bg}
          onOpenFile={onOpenFile}
        />
      </>
    )}

    {item.type === "fileChange" && Array.isArray(item.changes) && (
      <div className="space-y-1">
        {item.changes.map((ch, idx) => (
          <div
            key={idx}
            className="flex items-center justify-between gap-2 rounded-lg bg-surface/85 px-2.5 py-1.5 font-mono text-[11.5px] ring-1 ring-border/70"
          >
            <button
              type="button"
              onClick={() => onOpenFile?.(ch.path)}
              className="flex min-w-0 items-center gap-1.5 truncate text-left text-foreground hover:text-accent hover:underline"
            >
              <FileTypeIcon path={ch.path} className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{ch.path}</span>
            </button>
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-[10px] uppercase text-subtle">{ch.kind?.type}</span>
              {onOpenDiff && (
                <button
                  type="button"
                  onClick={onOpenDiff}
                  className="text-[11px] font-medium text-accent hover:underline"
                >
                  查看 Diff
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    )}

    {item.type === "mcpToolCall" && (
      <div className="min-w-0 max-w-full space-y-1.5">
        {item.arguments !== undefined && (
          <pre className="max-h-36 max-w-full overflow-auto rounded-lg bg-surface/85 px-2.5 py-2 font-mono text-[11px] text-muted ring-1 ring-border/70">
            {formatStructuredPayload(item.arguments)}
          </pre>
        )}
        {item.result !== undefined && item.result !== null && (
          <pre className="max-h-40 max-w-full overflow-auto rounded-lg bg-surface/85 px-2.5 py-2 font-mono text-[11px] text-foreground/85 ring-1 ring-border/70">
            {formatStructuredPayload(item.result)}
          </pre>
        )}
        {item.error !== undefined && item.error !== null && (
          <div className="break-words rounded-lg bg-danger/10 p-2 text-danger ring-1 ring-danger/30">
            {typeof item.error === "string" ? item.error : JSON.stringify(item.error)}
          </div>
        )}
      </div>
    )}
  </div>
);

const SingleToolRow: React.FC<{
  entry: ClassifiedToolItem;
  standalone?: boolean;
  onOpenDiff?: () => void;
  onOpenFile?: (path: string) => void;
}> = ({ entry, standalone = false, onOpenDiff, onOpenFile }) => {
  const { item } = entry;
  const isSubagent = entry.category === "subagent";
  const inspectSubagent = useContext(SubagentInspectContext);

  const [subSnapshot, setSubSnapshot] = useState<SubagentSnapshot | null>(null);
  const [subFollowing, setSubFollowing] = useState<boolean>(isSubagent);
  const [subRefreshing, setSubRefreshing] = useState<boolean>(false);

  const fetchSubagent = useCallback(async () => {
    if (!isSubagent || !inspectSubagent) return;
    setSubRefreshing(true);
    try {
      const res = await inspectSubagent({
        subagentId: resolveSubagentThreadId(item),
        logPath: item.logPath ?? null,
        subagentIndex: entry.subagentIndex ?? 0,
        roleHint: item.agentPath && item.agentPath !== "invoke_subagent" ? item.agentPath : null,
      });
      if (res) {
        setSubSnapshot(res);
        if (res.found && res.status && res.status !== "running") {
          setSubFollowing(false);
        }
      }
    } catch {
      // ignore transient errors
    } finally {
      setSubRefreshing(false);
    }
  }, [isSubagent, inspectSubagent, item, entry.subagentIndex]);

  const subFetchedOnceRef = useRef(false);
  useEffect(() => {
    if (!isSubagent || !inspectSubagent) return;
    if (!subFetchedOnceRef.current) {
      subFetchedOnceRef.current = true;
      void fetchSubagent();
    }
    if (!subFollowing) return;
    const timer = window.setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void fetchSubagent();
      }
    }, 1800);
    return () => window.clearInterval(timer);
  }, [isSubagent, inspectSubagent, subFollowing, fetchSubagent]);

  const bg = useMemo(
    () => (!isSubagent && item.type === "commandExecution" ? extractBackgroundTaskInfo(item) : null),
    [item, isSubagent]
  );
  const isSubRunning = isSubagent && (subSnapshot?.status === "running" || entry.status === "running");
  const isCommandRunning = !isSubagent && entry.status === "running" && item.type === "commandExecution";
  const shouldAutoOpen =
    entry.status === "failed" ||
    Boolean(bg?.running) ||
    isSubRunning ||
    (isCommandRunning && Boolean(item.aggregatedOutput || item.command));

  const [open, setOpen] = useState(shouldAutoOpen);
  const [userToggled, setUserToggled] = useState(false);

  useEffect(() => {
    if (!userToggled && shouldAutoOpen) {
      setOpen(true);
    }
  }, [shouldAutoOpen, userToggled]);

  const hasDetail = Boolean(
    isSubagent ||
      item.command ||
      item.aggregatedOutput ||
      bg ||
      (item.changes && item.changes.length > 0) ||
      item.arguments !== undefined ||
      (item.result !== undefined && item.result !== null) ||
      (item.error !== undefined && item.error !== null)
  );

  // 文件读取类工具点击路径可直接预览
  const readPath =
    entry.category === "read" && item.commandActions?.[0]?.path
      ? item.commandActions[0].path
      : null;

  const displayTitle = isSubagent && subSnapshot?.role
    ? `子代理 · ${subSnapshot.role}`
    : entry.title;

  return (
    <div className="min-w-0 max-w-full overflow-hidden">
      <div className="flex min-w-0 max-w-full items-center gap-1">
        <button
          type="button"
          onClick={() => {
            if (!hasDetail) return;
            setUserToggled(true);
            setOpen((v) => !v);
          }}
          className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left text-[12px] transition-colors ${
            standalone ? "px-1.5 py-1" : "px-2 py-1"
          } ${hasDetail ? "hover:bg-surface-hover/70" : "cursor-default"}`}
        >
          {entry.status === "running" || bg?.running || isSubRunning ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
          ) : entry.status === "failed" || entry.status === "declined" || subSnapshot?.status === "failed" ? (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-danger" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success/80" />
          )}

          <CategoryIcon category={entry.category} className="h-3.5 w-3.5 shrink-0 text-subtle" />
          <span className="truncate font-medium text-foreground/90">{displayTitle}</span>
          {isSubagent && (
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                isSubRunning
                  ? "bg-codex-subtle text-codex"
                  : subSnapshot?.status === "failed"
                    ? "bg-danger/12 text-danger"
                    : "bg-surface-elevated text-subtle"
              }`}
            >
              <span>
                {isSubRunning
                  ? subSnapshot?.stepCount
                    ? `运行中 · 第 ${subSnapshot.stepCount} 步`
                    : "运行中"
                  : subSnapshot?.stepCount
                    ? `已完成 · ${subSnapshot.stepCount} 步`
                    : "子代理"}
              </span>
            </span>
          )}
          {bg && (
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                bg.running
                  ? "bg-codex-subtle text-codex"
                  : "bg-surface-elevated text-subtle"
              }`}
            >
              <Radio className="h-2.5 w-2.5" />
              <span>{bg.running ? "后台运行中" : "后台任务"}</span>
            </span>
          )}
          {entry.subtitle && !isSubagent && (
            <span className="min-w-0 truncate font-mono text-[11px] text-subtle">
              {entry.subtitle}
            </span>
          )}
          {isSubagent && subSnapshot?.currentAction && !open && (
            <span className="min-w-0 truncate text-[11px] text-subtle">
              {subSnapshot.currentAction}
            </span>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums text-subtle">
            {item.durationMs != null ? `${(item.durationMs / 1000).toFixed(1)}s` : ""}
            {item.exitCode != null && item.exitCode !== 0 ? ` · exit ${item.exitCode}` : ""}
            {hasDetail && (
              <ChevronRight
                className={`h-3 w-3 text-subtle motion-safe:transition-transform ${
                  open ? "rotate-90" : ""
                }`}
              />
            )}
          </span>
        </button>

        {readPath && onOpenFile && (
          <button
            type="button"
            onClick={() => onOpenFile(readPath)}
            className="mr-1 shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-accent transition-colors hover:bg-accent-subtle"
          >
            预览
          </button>
        )}
      </div>

      {open && hasDetail && (
        <div className={standalone ? "pb-1" : "px-1 pb-1.5"}>
          <ToolDetailBody
            item={item}
            category={entry.category}
            isRunning={entry.status === "running"}
            bg={bg}
            subagentSnapshot={subSnapshot}
            subagentFollowing={subFollowing}
            subagentRefreshing={subRefreshing}
            onToggleSubagentFollow={() => setSubFollowing((v) => !v)}
            onRefreshSubagent={() => void fetchSubagent()}
            onOpenDiff={onOpenDiff}
            onOpenFile={onOpenFile}
          />
        </div>
      )}
    </div>
  );
};

export const ToolActivityBlock: React.FC<ToolActivityBlockProps> = ({
  groups,
  totalCount,
  hasRunning,
  defaultExpanded = false,
  flat = false,
  onOpenDiff,
  onOpenFile,
}) => {
  const hasRunningBackground = groups.some((g) =>
    g.items.some((e) => e.item.type === "commandExecution" && extractBackgroundTaskInfo(e.item)?.running)
  );
  const [expanded, setExpanded] = useState(defaultExpanded || hasRunning || hasRunningBackground);

  useEffect(() => {
    if (hasRunning || hasRunningBackground) setExpanded(true);
  }, [hasRunning, hasRunningBackground]);

  // 单步工具彻底去套娃：直接渲染扁平单行
  if (totalCount === 1 && groups.length === 1 && groups[0].items.length === 1) {
    return (
      <SingleToolRow
        entry={groups[0].items[0]}
        standalone
        onOpenDiff={onOpenDiff}
        onOpenFile={onOpenFile}
      />
    );
  }

  const summaryParts = groups.map((g) => g.summaryText);
  const hasFailed = groups.some((g) => g.hasFailed);

  if (flat) {
    return (
      <div className="min-w-0 max-w-full">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[12px] text-muted transition-colors hover:bg-surface-hover/70"
        >
          {hasRunning || hasRunningBackground ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
          ) : hasFailed ? (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-warning" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success/80" />
          )}
          <span className="truncate font-medium text-foreground/90">
            {summaryParts.join(" · ")}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-subtle">
            <span>{hasRunning || hasRunningBackground ? "执行中" : `${totalCount} 步`}</span>
            {expanded ? (
              <ChevronDown className="h-3 w-3 text-subtle" />
            ) : (
              <ChevronRight className="h-3 w-3 text-subtle" />
            )}
          </span>
        </button>

        {expanded && (
          <div className="mt-0.5 ml-3 space-y-0.5 border-l border-border/80 pl-2">
            {groups.map((group) => (
              <div key={group.id} className="space-y-0.5">
                {groups.length > 1 && (
                  <div className="flex items-center gap-1.5 px-2 pt-1 text-[10.5px] font-medium text-subtle">
                    <CategoryIcon category={group.category} className="h-3 w-3" />
                    <span>{group.summaryText}</span>
                  </div>
                )}
                {group.items.map((entry) => (
                  <SingleToolRow
                    key={entry.item.id}
                    entry={entry}
                    onOpenDiff={onOpenDiff}
                    onOpenFile={onOpenFile}
                  />
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="my-1.5 min-w-0 max-w-full overflow-hidden rounded-xl border border-border/75 bg-surface-elevated/45">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-muted transition-colors hover:bg-surface-hover/65"
      >
        {hasRunning || hasRunningBackground ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
        ) : hasFailed ? (
          <XCircle className="h-3.5 w-3.5 shrink-0 text-warning" />
        ) : (
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success/80" />
        )}
        <span className="truncate font-medium text-foreground/90">
          {summaryParts.join(" · ")}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-subtle">
          <span>{hasRunning || hasRunningBackground ? "执行中" : `共 ${totalCount} 步`}</span>
          {expanded ? (
            <ChevronDown className="h-3 w-3 text-subtle" />
          ) : (
            <ChevronRight className="h-3 w-3 text-subtle" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-border/65 bg-surface/40 px-1 py-1">
          {groups.map((group) => (
            <div key={group.id}>
              {groups.length > 1 && (
                <div className="flex items-center gap-1.5 px-2.5 py-1 text-[10.5px] font-medium text-subtle">
                  <CategoryIcon category={group.category} className="h-3 w-3" />
                  <span>{group.summaryText}</span>
                </div>
              )}
              {group.items.map((entry) => (
                <SingleToolRow
                  key={entry.item.id}
                  entry={entry}
                  onOpenDiff={onOpenDiff}
                  onOpenFile={onOpenFile}
                />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
