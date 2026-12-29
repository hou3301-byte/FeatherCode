import type { ThreadItem } from "@/types/codex";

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

  if (item.type === "collabAgentToolCall" || item.type === "subAgentActivity") {
    return {
      item,
      category: "subagent",
      title: `子任务 · ${item.agentPath || item.tool || "Subagent"}`,
      subtitle: item.prompt ? String(item.prompt).slice(0, 60) : undefined,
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
      title: shortenCommand(item.command || "执行命令"),
      subtitle: item.cwd,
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
      pendingTools.push(classifyToolItem(item));
    }
  }
  flushThoughts();
  flushTools();
  return segments;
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
