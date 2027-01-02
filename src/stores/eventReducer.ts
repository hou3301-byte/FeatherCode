import type {
  AccountPayload,
  AppEvent,
  CodexModel,
  ConnectionState,
  PendingServerRequest,
  RateLimitsPayload,
  ServerCapabilities,
  ThreadItem,
  ThreadSummary,
  ThreadTokenUsage,
  TransportExitEvent,
  TurnPlanStep,
  TurnRecord,
} from "@/types/codex";

export interface EnvRuntimeState {
  fileRevision?: number;
  envId: string;
  connectionState: ConnectionState;
  connectionDetail: string | null;
  lastExitEvent: TransportExitEvent | null;
  resolvedCodexPath: string | null;
  capabilities: ServerCapabilities | null;
  account: AccountPayload | null;
  rateLimits: RateLimitsPayload | null;
  models: CodexModel[];
  config: Record<string, unknown> | null;
  threads: ThreadSummary[];
  activeThreadId: string | null;
  turnsByThread: Record<string, TurnRecord[]>;
  tokenUsageByThread: Record<string, ThreadTokenUsage>;
  planByThread: Record<
    string,
    { turnId: string | null; explanation: string | null; steps: TurnPlanStep[] }
  >;
  compactedNoticeByThread: Record<string, number>;
  pendingRequests: PendingServerRequest[];
  unknownEventCounts: Record<string, number>;
  // 追踪某个会话中曾由 Agent 改动过的文件路径（用于严格区分修改归属）
  agentModifiedPathsByThread: Record<string, string[]>;
}

export function createEmptyEnvRuntimeState(envId: string): EnvRuntimeState {
  return {
    envId,
    connectionState: "disconnected",
    connectionDetail: null,
    lastExitEvent: null,
    resolvedCodexPath: null,
    capabilities: null,
    account: null,
    rateLimits: null,
    models: [],
    config: null,
    threads: [],
    activeThreadId: null,
    turnsByThread: {},
    tokenUsageByThread: {},
    planByThread: {},
    compactedNoticeByThread: {},
    pendingRequests: [],
    unknownEventCounts: {},
    agentModifiedPathsByThread: {},
  };
}

function ensureTurn(
  turnsByThread: Record<string, TurnRecord[]>,
  threadId: string,
  turnId: string
): { map: Record<string, TurnRecord[]>; turnIndex: number } {
  const existing = turnsByThread[threadId] ? [...turnsByThread[threadId]] : [];
  let idx = existing.findIndex((t) => t.id === turnId);
  if (idx === -1) {
    existing.push({
      id: turnId,
      items: [],
      status: "inProgress",
      startedAt: Math.floor(Date.now() / 1000),
    });
    idx = existing.length - 1;
  }
  return {
    map: { ...turnsByThread, [threadId]: existing },
    turnIndex: idx,
  };
}

function finalizeInProgressReasoning(
  turnsByThread: Record<string, TurnRecord[]>,
  threadId: string,
  turnId: string
): Record<string, TurnRecord[]> {
  const list = turnsByThread[threadId];
  if (!list) return turnsByThread;
  const tIdx = list.findIndex((t) => t.id === turnId);
  if (tIdx === -1) return turnsByThread;
  const turn = list[tIdx];
  const hasRunningReason = turn.items.some(
    (it) => it.type === "reasoning" && it.status === "inProgress"
  );
  if (!hasRunningReason) return turnsByThread;
  const nextTurns = [...list];
  nextTurns[tIdx] = {
    ...turn,
    items: turn.items.map((it) =>
      it.type === "reasoning" && it.status === "inProgress"
        ? { ...it, status: "completed" }
        : it
    ),
  };
  return { ...turnsByThread, [threadId]: nextTurns };
}

function upsertItemInTurn(
  turnsByThread: Record<string, TurnRecord[]>,
  threadId: string,
  turnId: string,
  item: ThreadItem
): Record<string, TurnRecord[]> {
  const { map, turnIndex } = ensureTurn(turnsByThread, threadId, turnId);
  const turns = [...map[threadId]];
  const turn = { ...turns[turnIndex], items: [...turns[turnIndex].items] };
  const idx = turn.items.findIndex((it) => it.id === item.id);
  if (idx === -1) {
    turn.items.push(item);
  } else {
    const prev = turn.items[idx];
    const merged: ThreadItem = { ...prev };
    for (const [key, val] of Object.entries(item)) {
      if (val === undefined || val === null) continue;
      if (
        typeof val === "string" &&
        val.length === 0 &&
        (key === "command" || key === "toolSummary" || key === "aggregatedOutput")
      ) {
        continue;
      }
      if (key === "backgroundTask" && typeof val === "object" && prev.backgroundTask) {
        const nextBg = val as NonNullable<ThreadItem["backgroundTask"]>;
        merged.backgroundTask = {
          taskId: nextBg.taskId ?? prev.backgroundTask.taskId,
          logPath: nextBg.logPath ?? prev.backgroundTask.logPath,
          running: nextBg.running ?? prev.backgroundTask.running,
        };
        continue;
      }
      merged[key] = val;
    }
    merged.startedAtMs = prev.startedAtMs ?? item.startedAtMs;
    merged.completedAtMs = item.completedAtMs ?? prev.completedAtMs;
    turn.items[idx] = merged;
  }
  if (item.backgroundTask?.taskId && item.backgroundTask.running === false) {
    const doneTaskId = item.backgroundTask.taskId;
    turn.items = turn.items.map((it) =>
      it.backgroundTask?.taskId === doneTaskId && it.backgroundTask.running
        ? { ...it, backgroundTask: { ...it.backgroundTask, running: false } }
        : it
    );
  }
  turns[turnIndex] = turn;
  return { ...map, [threadId]: turns };
}

function appendDeltaToItem(
  turnsByThread: Record<string, TurnRecord[]>,
  threadId: string,
  turnId: string,
  itemId: string,
  itemType: string,
  field: "text" | "aggregatedOutput" | "reasoningSummary",
  delta: string,
  summaryIndex = 0
): Record<string, TurnRecord[]> {
  const { map, turnIndex } = ensureTurn(turnsByThread, threadId, turnId);
  const turns = [...map[threadId]];
  const turn = { ...turns[turnIndex], items: [...turns[turnIndex].items] };
  let idx = turn.items.findIndex((it) => it.id === itemId);
  if (idx === -1) {
    turn.items.push({
      id: itemId,
      type: itemType,
      status: "inProgress",
      text: field === "text" ? "" : undefined,
      aggregatedOutput: field === "aggregatedOutput" ? "" : undefined,
      summary: field === "reasoningSummary" ? [] : undefined,
    });
    idx = turn.items.length - 1;
  }

  const current = { ...turn.items[idx] };
  if (field === "text") {
    current.text = (current.text ?? "") + delta;
  } else if (field === "aggregatedOutput") {
    current.aggregatedOutput = (current.aggregatedOutput ?? "") + delta;
  } else if (field === "reasoningSummary") {
    const arr = Array.isArray(current.summary) ? [...current.summary] : [];
    while (arr.length <= summaryIndex) arr.push("");
    arr[summaryIndex] = (arr[summaryIndex] ?? "") + delta;
    current.summary = arr;
  }
  turn.items[idx] = current;
  turns[turnIndex] = turn;
  return { ...map, [threadId]: turns };
}

/**
 * 纯函数事件归约器：将单个标准化 AppEvent 应用于指定环境状态
 */
export function reduceAppEvent(state: EnvRuntimeState, event: AppEvent): EnvRuntimeState {
  if (event.envId !== state.envId) return state;

  if (event.kind === "terminalOutput" || event.kind === "terminalExited") {
    return state;
  }

  if (event.kind === "connectionStateChanged") {
    return {
      ...state,
      connectionState: event.state,
      connectionDetail: event.detail,
      lastExitEvent: event.exitEvent ?? (event.state === "connected" ? null : state.lastExitEvent),
      // 断线时清理未响应的旧连接审批，避免悬挂
      pendingRequests: event.state === "disconnected" ? [] : state.pendingRequests,
    };
  }

  if (event.kind === "unknownProtocolEvent") {
    return {
      ...state,
      unknownEventCounts: {
        ...state.unknownEventCounts,
        [event.method]: (state.unknownEventCounts[event.method] ?? 0) + 1,
      },
    };
  }

  if (event.kind === "serverRequest") {
    const key = `${event.envId}:${JSON.stringify(event.requestId)}`;
    const params = event.params ?? {};
    const exists = state.pendingRequests.some((r) => r.id === key);
    if (exists) return state;
    const req: PendingServerRequest = {
      id: key,
      rawId: event.requestId,
      envId: event.envId,
      method: event.method,
      threadId: typeof params.threadId === "string" ? params.threadId : typeof params.sessionId === "string" ? params.sessionId : undefined,
      turnId: typeof params.turnId === "string" ? params.turnId : undefined,
      itemId: typeof params.itemId === "string" ? params.itemId : undefined,
      params,
      receivedAt: Date.now(),
    };
    return {
      ...state,
      pendingRequests: [...state.pendingRequests, req],
    };
  }

  // Notification 归约
  const { method, params } = event;

  if (method === "turn/completed" || method === "fs/changed" ||
      (method === "item/completed" && (params.item as ThreadItem | undefined)?.type === "fileChange")) {
    state = { ...state, fileRevision: (state.fileRevision ?? 0) + 1 };
  }
  switch (method) {
    case "account/updated": {
      const incoming = params as {
        account?: AccountPayload["account"];
        planType?: string | null;
        authMode?: string | null;
      };
      if (incoming.account) {
        return { ...state, account: incoming as unknown as AccountPayload };
      }
      if (!state.account) return state;
      return {
        ...state,
        account: {
          ...state.account,
          account: {
            ...(state.account.account ?? {}),
            ...(incoming.planType ? { planType: incoming.planType } : {}),
            ...(incoming.authMode ? { type: incoming.authMode } : {}),
          },
        },
      };
    }
    case "account/rateLimits/updated": {
      return {
        ...state,
        rateLimits: {
          ...(state.rateLimits ?? {}),
          ...(params as unknown as RateLimitsPayload),
        },
      };
    }
    case "serverRequest/resolved": {
      const reqId = params.requestId;
      const key = `${event.envId}:${JSON.stringify(reqId)}`;
      return {
        ...state,
        pendingRequests: state.pendingRequests.filter((r) => r.id !== key),
      };
    }
    case "thread/started": {
      const thread = params.thread as ThreadSummary | undefined;
      if (!thread?.id) return state;
      const exists = state.threads.some((t) => t.id === thread.id);
      const nextThreads = exists
        ? state.threads.map((t) => (t.id === thread.id ? { ...t, ...thread } : t))
        : [thread, ...state.threads];
      return { ...state, threads: nextThreads };
    }
    case "thread/status/changed": {
      const threadId = String(params.threadId ?? "");
      const status = params.status as ThreadSummary["status"];
      if (!threadId) return state;
      return {
        ...state,
        threads: state.threads.map((t) =>
          t.id === threadId ? { ...t, status, updatedAt: Math.floor(Date.now() / 1000) } : t
        ),
      };
    }
    case "thread/name/updated": {
      const threadId = String(params.threadId ?? "");
      const name = typeof params.threadName === "string" ? params.threadName : (params.name as string | null);
      if (!threadId) return state;
      return {
        ...state,
        threads: state.threads.map((t) => (t.id === threadId ? { ...t, name: name ?? t.name } : t)),
      };
    }
    case "thread/archived": {
      const threadId = String(params.threadId ?? "");
      return {
        ...state,
        threads: state.threads.map((t) => (t.id === threadId ? { ...t, archived: true } : t)),
      };
    }
    case "thread/unarchived": {
      const threadId = String(params.threadId ?? "");
      return {
        ...state,
        threads: state.threads.map((t) => (t.id === threadId ? { ...t, archived: false } : t)),
      };
    }
    case "thread/tokenUsage/updated": {
      const threadId = String(params.threadId ?? "");
      const tokenUsage = params.tokenUsage as ThreadTokenUsage | undefined;
      if (!threadId || !tokenUsage) return state;
      return {
        ...state,
        tokenUsageByThread: { ...state.tokenUsageByThread, [threadId]: tokenUsage },
      };
    }
    case "thread/compacted": {
      const threadId = String(params.threadId ?? "");
      if (!threadId) return state;
      return {
        ...state,
        compactedNoticeByThread: { ...state.compactedNoticeByThread, [threadId]: Date.now() },
      };
    }
    case "turn/started": {
      const threadId = String(params.threadId ?? "");
      const turn = params.turn as TurnRecord | undefined;
      if (!threadId || !turn?.id) return state;
      const nowSec = Math.floor(Date.now() / 1000);
      const existing = state.turnsByThread[threadId] ?? [];
      const idx = existing.findIndex((t) => t.id === turn.id);
      const nextList =
        idx === -1
          ? [
              ...existing,
              {
                ...turn,
                items: turn.items ?? [],
                status: "inProgress",
                startedAt: turn.startedAt ?? nowSec,
              },
            ]
          : existing.map((t, i) =>
              i === idx
                ? {
                    ...t,
                    ...turn,
                    status: "inProgress",
                    startedAt: turn.startedAt ?? t.startedAt ?? nowSec,
                  }
                : t
            );
      // 新轮次开启时，清除上一轮遗留的线程级步骤计划，彻底杜绝旧步骤在后续提问中残留显示
      let nextPlanByThread = state.planByThread;
      const existingPlan = state.planByThread[threadId];
      if (existingPlan && existingPlan.turnId !== turn.id) {
        const rest = { ...state.planByThread };
        delete rest[threadId];
        nextPlanByThread = rest;
      }
      return {
        ...state,
        turnsByThread: { ...state.turnsByThread, [threadId]: nextList },
        planByThread: nextPlanByThread,
        threads: state.threads.map((t) =>
          t.id === threadId
            ? { ...t, status: { type: "active" }, updatedAt: Math.floor(Date.now() / 1000) }
            : t
        ),
      };
    }
    case "turn/completed": {
      const threadId = String(params.threadId ?? "");
      const turn = params.turn as TurnRecord | undefined;
      if (!threadId || !turn?.id) return state;
      const nowSec = Math.floor(Date.now() / 1000);
      const existing = state.turnsByThread[threadId] ?? [];
      const idx = existing.findIndex((t) => t.id === turn.id);
      const terminalItemStatus =
        turn.status === "failed" ? "failed" : turn.status === "interrupted" ? "declined" : "completed";
      const settleItems = (items: ThreadItem[]): ThreadItem[] =>
        items.map((it) =>
          it.status === "inProgress" || it.status === "in_progress" || it.status === "running"
            ? { ...it, status: terminalItemStatus }
            : it
        );
      const nextList =
        idx === -1
          ? [
              ...existing,
              {
                ...turn,
                completedAt: turn.completedAt ?? nowSec,
                items: settleItems(turn.items ?? []),
              },
            ]
          : existing.map((t, i) =>
              i === idx
                ? {
                    ...t,
                    ...turn,
                    startedAt: turn.startedAt ?? t.startedAt,
                    completedAt: turn.completedAt ?? t.completedAt ?? nowSec,
                    items: settleItems(turn.items && turn.items.length > 0 ? turn.items : t.items),
                  }
                : t
            );
      return {
        ...state,
        turnsByThread: { ...state.turnsByThread, [threadId]: nextList },
        threads: state.threads.map((t) =>
          t.id === threadId
            ? { ...t, status: { type: "idle" }, updatedAt: Math.floor(Date.now() / 1000) }
            : t
        ),
      };
    }
    case "turn/diff/updated": {
      const threadId = String(params.threadId ?? "");
      const turnId = String(params.turnId ?? "");
      const diff = String(params.diff ?? "");
      if (!threadId || !turnId) return state;
      const { map, turnIndex } = ensureTurn(state.turnsByThread, threadId, turnId);
      const turns = [...map[threadId]];
      turns[turnIndex] = { ...turns[turnIndex], turnDiff: diff };

      // 从 unified diff 提取本会话 Agent 修改过的文件路径集合
      const modified = new Set(state.agentModifiedPathsByThread[threadId] ?? []);
      for (const line of diff.split(/\r?\n/)) {
        const m = /^diff --git a\/.+? b\/(.+)$/.exec(line);
        if (m?.[1]) modified.add(m[1]);
      }

      return {
        ...state,
        turnsByThread: { ...map, [threadId]: turns },
        agentModifiedPathsByThread: {
          ...state.agentModifiedPathsByThread,
          [threadId]: Array.from(modified),
        },
      };
    }
    case "turn/plan/updated": {
      const threadId = String(params.threadId ?? "");
      const rawTurnId = typeof params.turnId === "string" ? params.turnId.trim() : "";
      const explanation = (params.explanation as string | null) ?? null;
      const steps = Array.isArray(params.plan) ? (params.plan as TurnPlanStep[]) : [];
      if (!threadId) return state;

      // 若服务端未携带 turnId，仅归属到当前正在执行的 inProgress 轮次，绝不误挂到历史已完成轮次
      const existingTurns = state.turnsByThread[threadId] ?? [];
      const runningTurn = [...existingTurns].reverse().find((t) => t.status === "inProgress");
      const targetTurnId = rawTurnId || runningTurn?.id || "";

      let nextTurns = state.turnsByThread;
      if (targetTurnId) {
        const { map, turnIndex } = ensureTurn(state.turnsByThread, threadId, targetTurnId);
        const turns = [...map[threadId]];
        turns[turnIndex] = { ...turns[turnIndex], plan: { explanation, steps } };
        nextTurns = { ...map, [threadId]: turns };
      }
      return {
        ...state,
        turnsByThread: nextTurns,
        planByThread: {
          ...state.planByThread,
          [threadId]: { turnId: targetTurnId || null, explanation, steps },
        },
      };
    }
    case "item/started":
    case "item/completed": {
      const threadId = String(params.threadId ?? "");
      const turnId = String(params.turnId ?? "");
      const rawItem = params.item as ThreadItem | undefined;
      if (!threadId || !turnId || !rawItem?.id) return state;
      const nowMs = Date.now();
      const item: ThreadItem =
        rawItem.type === "userMessage"
          ? { ...rawItem, startedAtMs: rawItem.startedAtMs ?? nowMs }
          : rawItem.type === "agentMessage" && method === "item/completed"
            ? { ...rawItem, completedAtMs: rawItem.completedAtMs ?? nowMs }
            : rawItem;
      let nextModified = state.agentModifiedPathsByThread;
      const baseTurns =
        item.type !== "reasoning"
          ? finalizeInProgressReasoning(state.turnsByThread, threadId, turnId)
          : state.turnsByThread;
      let nextTurnsByThread = upsertItemInTurn(baseTurns, threadId, turnId, item);
      if (item.type === "fileChange" && Array.isArray(item.changes)) {
        const set = new Set(state.agentModifiedPathsByThread[threadId] ?? []);
        const diffs: string[] = [];
        for (const ch of item.changes) {
          if (ch.path) set.add(ch.path);
          if (ch.diff && ch.diff.trim()) diffs.push(ch.diff);
        }
        nextModified = { ...state.agentModifiedPathsByThread, [threadId]: Array.from(set) };
        if (diffs.length > 0) {
          const list = nextTurnsByThread[threadId] ? [...nextTurnsByThread[threadId]] : [];
          const tIdx = list.findIndex((t) => t.id === turnId);
          if (tIdx !== -1) {
            const existing = list[tIdx].turnDiff ?? "";
            const merged = diffs.filter((d) => !existing.includes(d));
            if (merged.length > 0) {
              list[tIdx] = {
                ...list[tIdx],
                turnDiff: existing ? `${existing}\n${merged.join("\n")}` : merged.join("\n"),
              };
              nextTurnsByThread = { ...nextTurnsByThread, [threadId]: list };
            }
          }
        }
      }
      return {
        ...state,
        turnsByThread: nextTurnsByThread,
        agentModifiedPathsByThread: nextModified,
      };
    }
    case "item/agentMessage/delta": {
      const threadId = String(params.threadId ?? "");
      const turnId = String(params.turnId ?? "");
      const itemId = String(params.itemId ?? "");
      const delta = String(params.delta ?? "");
      if (!threadId || !turnId || !itemId) return state;
      const settled = finalizeInProgressReasoning(state.turnsByThread, threadId, turnId);
      return {
        ...state,
        turnsByThread: appendDeltaToItem(
          settled,
          threadId,
          turnId,
          itemId,
          "agentMessage",
          "text",
          delta
        ),
      };
    }
    case "item/plan/delta": {
      const threadId = String(params.threadId ?? "");
      const turnId = String(params.turnId ?? "");
      const itemId = String(params.itemId ?? "");
      const delta = String(params.delta ?? "");
      if (!threadId || !turnId || !itemId) return state;
      return {
        ...state,
        turnsByThread: appendDeltaToItem(
          state.turnsByThread,
          threadId,
          turnId,
          itemId,
          "plan",
          "text",
          delta
        ),
      };
    }
    case "item/commandExecution/outputDelta": {
      const threadId = String(params.threadId ?? "");
      const turnId = String(params.turnId ?? "");
      const itemId = String(params.itemId ?? "");
      const delta = String(params.delta ?? "");
      if (!threadId || !turnId || !itemId) return state;
      return {
        ...state,
        turnsByThread: appendDeltaToItem(
          state.turnsByThread,
          threadId,
          turnId,
          itemId,
          "commandExecution",
          "aggregatedOutput",
          delta
        ),
      };
    }
    case "item/reasoning/summaryTextDelta": {
      const threadId = String(params.threadId ?? "");
      const turnId = String(params.turnId ?? "");
      const itemId = String(params.itemId ?? "");
      const delta = String(params.delta ?? "");
      const summaryIndex = Number(params.summaryIndex ?? 0);
      if (!threadId || !turnId || !itemId) return state;
      return {
        ...state,
        turnsByThread: appendDeltaToItem(
          state.turnsByThread,
          threadId,
          turnId,
          itemId,
          "reasoning",
          "reasoningSummary",
          delta,
          summaryIndex
        ),
      };
    }
    case "error": {
      const msg =
        (params.error as { message?: string } | undefined)?.message ??
        (typeof params.message === "string" ? params.message : "发生未知错误");
      return {
        ...state,
        connectionDetail: msg,
      };
    }
    default:
      return state;
  }
}
