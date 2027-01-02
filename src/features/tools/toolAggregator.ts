import type { AgentKind, ThreadItem, TurnRecord } from "@/types/codex";

export type ToolCategory =
  | "read"
  | "search"
  | "command"
  | "fileChange"
  | "mcp"
  | "reasoning"
  | "subagent"
  | "other";

export interface ClassifiedToolItem {
  item: ThreadItem;
  category: ToolCategory;
  title: string;
  subtitle?: string;
  status: "running" | "completed" | "failed" | "declined";
  subagentIndex?: number;
}

export interface ToolActivityGroup {
  id: string;
  category: ToolCategory;
  summaryText: string;
  items: ClassifiedToolItem[];
  hasRunning: boolean;
  hasFailed: boolean;
}

export type TimelineSegment =
  | { kind: "userMessage"; item: ThreadItem }
  | { kind: "agentMessage"; item: ThreadItem }
  | { kind: "thought"; id: string; items: ThreadItem[]; isRunning: boolean }
  | { kind: "plan"; item: ThreadItem }
  | { kind: "compaction"; item: ThreadItem }
  | { kind: "activityRun"; id: string; groups: ToolActivityGroup[]; totalCount: number; hasRunning: boolean };

function normalizeStatus(status?: string): "running" | "completed" | "failed" | "declined" {
  if (!status) return "completed";
  const s = status.toLowerCase();
  if (s === "inprogress" || s === "in_progress" || s === "running") return "running";
  if (s === "failed" || s === "error") return "failed";
  if (s === "declined" || s === "cancelled") return "declined";
  return "completed";
}

export function classifyToolItem(item: ThreadItem): ClassifiedToolItem {
  const status = normalizeStatus(item.status);

  if (item.type === "reasoning") {
    const firstSummary = Array.isArray(item.summary) && item.summary.length > 0
      ? item.summary[0]
      : "推理摘要";
    return {
      item,
      category: "reasoning",
      title: "推理摘要",
      subtitle: firstSummary.slice(0, 80),
      status,
    };
  }

  if (item.type === "fileChange") {
    const count = item.changes?.length ?? 0;
    const firstPath = item.changes?.[0]?.path ?? "";
    return {
      item,
      category: "fileChange",
      title: count > 1 ? `修改 ${count} 个文件` : `修改文件 ${basename(firstPath)}`,
      subtitle: firstPath,
      status,
    };
  }

  if (item.type === "mcpToolCall") {
    return {
      item,
      category: "mcp",
      title: `MCP · ${item.server ?? "未知服务"} / ${item.tool ?? "工具"}`,
      subtitle: item.durationMs ? `${item.durationMs}ms` : undefined,
      status,
    };
  }

  if (item.type === "webSearch") {
    return {
      item,
      category: "search",
      title: "联网检索",
      subtitle: typeof item.query === "string" ? item.query : undefined,
      status,
    };
  }

  if (
    item.type === "collabAgentToolCall" ||
    item.type === "subAgentActivity" ||
    (item.type === "commandExecution" &&
      typeof item.command === "string" &&
      item.command.includes("invoke_subagent"))
  ) {
    const label =
      item.agentPath && item.agentPath !== "invoke_subagent"
        ? item.agentPath
        : item.kind && item.kind !== "other"
          ? item.kind
          : "子代理";
    return {
      item,
      category: "subagent",
      title: label === "子代理" ? "调用子代理" : `子代理 · ${label}`,
      subtitle: item.prompt ? String(item.prompt).slice(0, 64) : item.model ?? undefined,
      status,
    };
  }

  if (item.type === "commandExecution") {
    const actions = item.commandActions ?? [];
    if (actions.length > 0 && actions.every((a) => a.type === "read")) {
      const target = actions[0].path || actions[0].name || "";
      return {
        item,
        category: "read",
        title: `读取 ${basename(target)}`,
        subtitle: target,
        status,
      };
    }
    if (actions.length > 0 && actions.every((a) => a.type === "search" || a.type === "listFiles")) {
      const a = actions[0];
      return {
        item,
        category: "search",
        title: a.type === "listFiles" ? `浏览目录 ${basename(a.path || "")}` : `搜索 ${a.query || ""}`,
        subtitle: a.path || item.command,
        status,
      };
    }
    return {
      item,
      category: "command",
      title: item.toolSummary?.trim() || shortenCommand(item.command || "执行命令"),
      subtitle: item.cwd || (item.toolSummary && item.command && item.toolSummary !== item.command ? shortenCommand(item.command) : undefined),
      status,
    };
  }

  return {
    item,
    category: "other",
    title: item.type,
    status,
  };
}

function buildGroupSummary(category: ToolCategory, items: ClassifiedToolItem[]): string {
  const n = items.length;
  switch (category) {
    case "read":
      return `已读取 ${n} 个文件`;
    case "search":
      return `已检索 ${n} 次目录或内容`;
    case "command":
      return `已执行 ${n} 条命令`;
    case "fileChange": {
      const fileCount = items.reduce((acc, it) => acc + (it.item.changes?.length || 1), 0);
      return `已修改 ${fileCount} 个文件`;
    }
    case "mcp":
      return `已调用 ${n} 次 MCP 工具`;
    case "reasoning":
      return n > 1 ? `推理摘要（${n} 段）` : "推理摘要";
    case "subagent":
      return `已调度 ${n} 个子任务`;
    default:
      return `其他工具调用（${n}）`;
  }
}

/**
 * 将一个 Turn 内的 items 拆分为用户消息、聚合工具过程段、计划段、最终回答段，
 * 避免一次任务产生大量碎裂重复的小卡片。
 */
export function buildTurnTimelineSegments(turnId: string, items: ThreadItem[]): TimelineSegment[] {
  const segments: TimelineSegment[] = [];
  let pendingTools: ClassifiedToolItem[] = [];
  let pendingThoughts: ThreadItem[] = [];
  let runSeq = 0;
  let thoughtSeq = 0;
  let subagentSeq = 0;

  const flushThoughts = () => {
    if (pendingThoughts.length === 0) return;
    segments.push({
      kind: "thought",
      id: `${turnId}-thought-${thoughtSeq++}`,
      items: pendingThoughts,
      isRunning: pendingThoughts.some((t) => normalizeStatus(t.status) === "running"),
    });
    pendingThoughts = [];
  };

  const flushTools = () => {
    if (pendingTools.length === 0) return;
    // 相同 category 聚合在一起（保留首次出现顺序）
    const groupMap = new Map<ToolCategory, ClassifiedToolItem[]>();
    const order: ToolCategory[] = [];
    for (const t of pendingTools) {
      if (!groupMap.has(t.category)) {
        groupMap.set(t.category, []);
        order.push(t.category);
      }
      groupMap.get(t.category)!.push(t);
    }
    const groups: ToolActivityGroup[] = order.map((cat) => {
      const list = groupMap.get(cat)!;
      return {
        id: `${turnId}-grp-${runSeq}-${cat}`,
        category: cat,
        summaryText: buildGroupSummary(cat, list),
        items: list,
        hasRunning: list.some((x) => x.status === "running"),
        hasFailed: list.some((x) => x.status === "failed" || x.status === "declined"),
      };
    });
    segments.push({
      kind: "activityRun",
      id: `${turnId}-run-${runSeq++}`,
      groups,
      totalCount: pendingTools.length,
      hasRunning: pendingTools.some((x) => x.status === "running"),
    });
    pendingTools = [];
  };

  for (const item of items) {
    if (item.type === "userMessage") {
      flushThoughts();
      flushTools();
      segments.push({ kind: "userMessage", item });
    } else if (item.type === "agentMessage") {
      flushThoughts();
      flushTools();
      segments.push({ kind: "agentMessage", item });
    } else if (item.type === "reasoning") {
      flushTools();
      pendingThoughts.push(item);
    } else if (item.type === "plan") {
      flushThoughts();
      flushTools();
      segments.push({ kind: "plan", item });
    } else if (item.type === "contextCompaction") {
      flushThoughts();
      flushTools();
      segments.push({ kind: "compaction", item });
    } else {
      flushThoughts();
      const classified = classifyToolItem(item);
      if (classified.category === "subagent") {
        classified.subagentIndex = subagentSeq++;
      }
      pendingTools.push(classified);
    }
  }
  flushThoughts();
  flushTools();
  return segments;
}

type ProcessPart = Extract<TimelineSegment, { kind: "thought" | "activityRun" | "agentMessage" }>;

export interface TurnProcess {
  kind: "process";
  id: string;
  parts: ProcessPart[];
}

export type DisplaySegment = TimelineSegment | TurnProcess;

export type TurnRenderBlock =
  | { kind: "userMessage"; key: string; item: ThreadItem }
  | {
      kind: "execution";
      key: string;
      /** 仅本轮首个执行块携带本轮专属步骤计划（固定在提问下方、回答顶部） */
      plan: { explanation: string | null; steps: import("@/types/codex").TurnPlanStep[] } | null;
      segments: Array<
        Extract<DisplaySegment, { kind: "thought" | "activityRun" | "agentMessage" | "process" }>
      >;
      isPrimary: boolean;
    }
  | { kind: "planDoc"; key: string; item: ThreadItem }
  | { kind: "compaction"; key: string; item: ThreadItem }
  | { kind: "answer"; key: string; item: ThreadItem; isLastAnswer: boolean };

/**
 * 将单个 Turn 的时间线组织为清晰的渲染块：
 * 1. 本轮开头的用户提问永远在最上方；
 * 2. 紧接在本次提问下方，放置本轮主执行工作区（固定步骤列表 + 独立过程滚动区）；
 * 3. 中间若出现追加提问、计划文档或上下文压缩，严格保持时序；
 * 4. 最终正文回答清晰呈现于执行工作区下方。
 */
export function buildTurnRenderBlocks(
  turn: TurnRecord,
  agentKind?: AgentKind,
  boundPlan?: { explanation: string | null; steps: import("@/types/codex").TurnPlanStep[] } | null
): { blocks: TurnRenderBlock[]; hasFinalAnswer: boolean } {
  const displaySegments = buildDisplayTimeline(turn, agentKind);
  const plan =
    boundPlan && boundPlan.steps.length > 0
      ? boundPlan
      : turn.plan && turn.plan.steps.length > 0
        ? turn.plan
        : null;

  const isCompletedClean = turn.status === "completed" && !turn.error;

  // 找出最后一条非 userMessage 的位置，以及最后一个过程项（thought / activityRun / process）的位置
  let lastProcessLikeIdx = -1;
  let lastAnswerIdx = -1;
  displaySegments.forEach((seg, idx) => {
    if (seg.kind === "thought" || seg.kind === "activityRun" || seg.kind === "process") {
      lastProcessLikeIdx = idx;
    }
    if (seg.kind === "agentMessage" && seg.item.text?.trim() && seg.item.phase !== "commentary") {
      lastAnswerIdx = idx;
    }
  });

  const isFinalAnswerSegment = (seg: DisplaySegment, idx: number): boolean => {
    if (seg.kind !== "agentMessage") return false;
    if (!seg.item.text?.trim()) return false;
    if (seg.item.phase === "commentary") return false;
    if (isCompletedClean) {
      // buildDisplayTimeline 已将非最终答复折叠进 process，剩余顶层 agentMessage 均为正式答复
      return true;
    }
    // 执行中 / 失败 / 中断：显式 final_answer 或位于全部过程项之后的非 commentary 消息作为正文答复
    if (agentKind !== "agy" && seg.item.phase === "final_answer") return true;
    return idx > lastProcessLikeIdx && idx === lastAnswerIdx;
  };

  const blocks: TurnRenderBlock[] = [];
  let primaryInserted = false;
  let pendingProcess: Array<
    Extract<DisplaySegment, { kind: "thought" | "activityRun" | "agentMessage" | "process" }>
  > = [];

  const flushPendingProcess = (forcePrimary: boolean) => {
    if (pendingProcess.length === 0 && !(forcePrimary && !primaryInserted && (plan || turn.status === "inProgress"))) {
      return;
    }
    const isPrimary = !primaryInserted;
    if (isPrimary) primaryInserted = true;
    blocks.push({
      kind: "execution",
      key: `${turn.id}-exec-${blocks.length}`,
      plan: isPrimary ? plan : null,
      segments: pendingProcess,
      isPrimary,
    });
    pendingProcess = [];
  };

  // 先处理开头连续的用户消息（确保提问永远在步骤与过程上方）
  let startIdx = 0;
  while (startIdx < displaySegments.length && displaySegments[startIdx].kind === "userMessage") {
    const seg = displaySegments[startIdx];
    if (seg.kind === "userMessage") {
      blocks.push({
        kind: "userMessage",
        key: `${turn.id}-u-${startIdx}-${seg.item.id}`,
        item: seg.item,
      });
    }
    startIdx += 1;
  }

  for (let i = startIdx; i < displaySegments.length; i += 1) {
    const seg = displaySegments[i];
    if (seg.kind === "userMessage") {
      flushPendingProcess(true);
      blocks.push({
        kind: "userMessage",
        key: `${turn.id}-u-${i}-${seg.item.id}`,
        item: seg.item,
      });
      continue;
    }
    if (seg.kind === "plan") {
      flushPendingProcess(true);
      blocks.push({
        kind: "planDoc",
        key: `${turn.id}-plandoc-${i}-${seg.item.id}`,
        item: seg.item,
      });
      continue;
    }
    if (seg.kind === "compaction") {
      flushPendingProcess(true);
      blocks.push({
        kind: "compaction",
        key: `${turn.id}-compact-${i}-${seg.item.id}`,
        item: seg.item,
      });
      continue;
    }
    if (isFinalAnswerSegment(seg, i) && seg.kind === "agentMessage") {
      flushPendingProcess(true);
      blocks.push({
        kind: "answer",
        key: `${turn.id}-ans-${i}-${seg.item.id}`,
        item: seg.item,
        isLastAnswer: i === lastAnswerIdx,
      });
      continue;
    }
    if (seg.kind === "agentMessage" && !seg.item.text?.trim()) {
      continue;
    }
    if (
      seg.kind === "thought" ||
      seg.kind === "activityRun" ||
      seg.kind === "agentMessage" ||
      seg.kind === "process"
    ) {
      pendingProcess.push(seg);
    }
  }

  // 兜底冲刷剩余过程块（如果本轮仅发了提问 + plan 或正在启动中，也在此插入主执行区，位于提问正下方）
  flushPendingProcess(true);

  const hasFinalAnswer = blocks.some((b) => b.kind === "answer");
  return { blocks, hasFinalAnswer };
}

// 仅在展示层收起已答复的过程。保留原始 items，供回放、导出和 Diff 审查使用。
export function buildDisplayTimeline(turn: TurnRecord, agentKind?: AgentKind): DisplaySegment[] {
  const segments = buildTurnTimelineSegments(turn.id, turn.items ?? []);
  if (turn.status !== "completed" || turn.error) return segments;

  // AGY 回放会给每段消息都标 final_answer，实时流与旧会话也可能没有 phase。
  // Codex 明确标出的多段最终答复则全部保留。
  const lastAnswer = segments.filter(
    (s) => s.kind === "agentMessage" && s.item.phase !== "commentary" && s.item.text?.trim()
  ).at(-1);
  if (!lastAnswer) return segments;

  const result: DisplaySegment[] = [];
  let process: TurnProcess | undefined;
  for (const segment of segments) {
    if (segment.kind === "userMessage" || segment.kind === "plan" || segment.kind === "compaction") {
      process = undefined;
      result.push(segment);
      continue;
    }
    if (segment.kind === "agentMessage") {
      if (!segment.item.text?.trim()) continue;
      if (segment === lastAnswer || (agentKind !== "agy" && segment.item.phase === "final_answer")) {
        result.push(segment);
        continue;
      }
    }
    if (
      segment.kind === "thought" &&
      !segment.items.some((it) => it.summary?.some((s) => typeof s === "string" && s.trim()))
    ) {
      continue;
    }
    if (!process) {
      process = { kind: "process", id: `${turn.id}-process-${result.length}`, parts: [] };
      result.push(process);
    }
    process.parts.push(segment);
  }
  return result;
}

function basename(path: string): string {
  if (!path) return "";
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || path;
}

function shortenCommand(cmd: string): string {
  const single = cmd.replace(/\s+/g, " ").trim();
  return single.length > 72 ? `${single.slice(0, 72)}…` : single;
}
