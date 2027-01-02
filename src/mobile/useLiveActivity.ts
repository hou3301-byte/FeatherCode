import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { deriveThreadTitle } from "@/i18n/zhCN";
import type {
  AppEvent,
  EnvProfile,
  PendingServerRequest,
  ThreadItem,
  ThreadSummary,
  TurnPlanStep,
  TurnRecord,
} from "@/types/codex";
import { isStandaloneMobileApp } from "./api";
import { activityTime } from "./threadList";

// Numeric values match TaskAttributes.Phase.
export const phase = {
  clear: 0,
  running: 1,
  approval: 2,
  completed: 3,
  failed: 4,
  interrupted: 5,
  disconnected: 6,
} as const;

export type LiveActivityKind =
  | "idle"
  | "thinking"
  | "command"
  | "file"
  | "search"
  | "mcp"
  | "responding"
  | "approval"
  | "done"
  | "error";

export interface LiveActivityPayload {
  phase: number;
  agent: string;
  count: number;
  started: number;
  ended: number;
  project: string;
  envLabel: string;
  title: string;
  detail: string;
  activityKind: LiveActivityKind;
  stepDone: number;
  stepTotal: number;
  filesChanged: number;
  approvalCount: number;
  privateMode: boolean;
}

interface RunningTask {
  env: string;
  thread: string;
  id: string;
  started: number;
  fallbackTitle: string;
  detail: string;
  activityKind: LiveActivityKind;
  stepDone: number;
  stepTotal: number;
  currentStep: string;
  files: string[];
}

interface EndedTask {
  env: string;
  thread: string;
  phase: number;
  started: number;
  ended: number;
  fallbackTitle: string;
  detail: string;
  activityKind: LiveActivityKind;
  stepDone: number;
  stepTotal: number;
  filesChanged: number;
}

interface TaskState {
  running: RunningTask[];
  end?: EndedTask;
}

type TaskAction =
  | { type: "reset" }
  | { type: "turn"; env: string; thread: string; turn: TurnRecord; now: number }
  | { type: "plan"; env: string; thread: string; steps: TurnPlanStep[]; explanation?: string | null }
  | { type: "item"; env: string; thread: string; item: ThreadItem }
  | { type: "diff"; env: string; thread: string; diff: string };

function clipText(raw: string, max: number): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(1, max - 1))}…`;
}

function baseName(rawPath: string | null | undefined): string {
  if (!rawPath) return "";
  const trimmed = rawPath.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return "";
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

function extractDiffPaths(diff: string): string[] {
  const out: string[] = [];
  for (const line of diff.split(/\r?\n/)) {
    const m = /^diff --git a\/.+? b\/(.+)$/.exec(line);
    if (m?.[1]) out.push(m[1].trim());
  }
  return out;
}

function mergeUniquePaths(prev: string[], next: string[]): string[] {
  if (next.length === 0) return prev;
  const set = new Set(prev);
  let changed = false;
  for (const item of next) {
    const clean = item.trim();
    if (clean && !set.has(clean)) {
      set.add(clean);
      changed = true;
    }
  }
  return changed ? Array.from(set) : prev;
}

function extractUserTextFromTurn(turn: TurnRecord): string {
  for (const it of turn.items ?? []) {
    if (it.type !== "userMessage") continue;
    const text = (it.content ?? [])
      .filter((c) => c.type === "text" && typeof c.text === "string" && c.text.trim())
      .map((c) => c.text!.trim())
      .join(" ");
    if (text) return clipText(text, 48);
  }
  return "";
}

export function describeItemActivity(
  item: ThreadItem
): { kind: LiveActivityKind; detail: string; files: string[] } | null {
  switch (item.type) {
    case "commandExecution": {
      const action = Array.isArray(item.commandActions) ? item.commandActions[0] : undefined;
      if (action?.type === "read") {
        const name = baseName(action.path) || action.name || "";
        return {
          kind: "search",
          detail: name ? `读取文件 · ${clipText(name, 36)}` : "正在读取工作区文件",
          files: [],
        };
      }
      if (action?.type === "search") {
        const q = action.query ? clipText(action.query, 32) : "";
        return {
          kind: "search",
          detail: q ? `检索代码 · ${q}` : "正在检索代码库",
          files: [],
        };
      }
      if (action?.type === "listFiles") {
        const dir = baseName(action.path);
        return {
          kind: "search",
          detail: dir ? `查看目录 · ${clipText(dir, 36)}` : "正在浏览项目目录",
          files: [],
        };
      }
      const cmd = typeof item.command === "string" ? clipText(item.command, 42) : "";
      return {
        kind: "command",
        detail: cmd ? `运行命令 · ${cmd}` : "正在执行终端命令",
        files: [],
      };
    }
    case "fileChange": {
      const paths = (item.changes ?? [])
        .map((c) => c.path)
        .filter((p): p is string => typeof p === "string" && p.trim().length > 0);
      const first = baseName(paths[0]);
      const suffix = paths.length > 1 ? ` 等 ${paths.length} 个文件` : "";
      return {
        kind: "file",
        detail: first ? `修改文件 · ${clipText(first, 32)}${suffix}` : "正在修改项目文件",
        files: paths,
      };
    }
    case "mcpToolCall": {
      const name = clipText(String(item.tool || item.server || ""), 36);
      return {
        kind: "mcp",
        detail: name ? `调用工具 · ${name}` : "正在调用外部工具",
        files: [],
      };
    }
    case "reasoning": {
      const summary = Array.isArray(item.summary)
        ? item.summary.find((s) => typeof s === "string" && s.trim())
        : undefined;
      return {
        kind: "thinking",
        detail: summary ? clipText(summary, 52) : "正在分析问题与规划方案…",
        files: [],
      };
    }
    case "agentMessage": {
      if (item.phase === "commentary" && typeof item.text === "string" && item.text.trim()) {
        return {
          kind: "thinking",
          detail: clipText(item.text, 56),
          files: [],
        };
      }
      return {
        kind: "responding",
        detail: "正在整理回复内容…",
        files: [],
      };
    }
    case "subAgent":
    case "collab": {
      return {
        kind: "thinking",
        detail: "子任务协同执行中…",
        files: [],
      };
    }
    default:
      return null;
  }
}

export function describeApprovalRequest(req: PendingServerRequest): string {
  const params = req.params ?? {};
  if (req.method === "item/commandExecution/requestApproval") {
    const cmd = typeof params.command === "string" ? clipText(params.command, 44) : "";
    return cmd ? `需批准命令 · ${cmd}` : "需批准执行终端命令";
  }
  if (req.method === "item/fileChange/requestApproval") {
    const reason = typeof params.reason === "string" ? clipText(params.reason, 44) : "";
    return reason ? `需批准修改 · ${reason}` : "需批准修改工作区文件";
  }
  if (req.method === "item/permissions/requestApproval") {
    return "需批准扩展操作权限";
  }
  if (req.method === "item/tool/requestUserInput") {
    const questions = Array.isArray(params.questions) ? params.questions : [];
    const firstQ = questions[0] as { question?: string } | undefined;
    const text = typeof firstQ?.question === "string" ? clipText(firstQ.question, 44) : "";
    return text ? `等待回答 · ${text}` : "等待你的选择或补充信息";
  }
  if (req.method === "session/request_permission") {
    const tc = params.toolCall as { title?: string; kind?: string } | undefined;
    const title = typeof tc?.title === "string" ? clipText(tc.title, 44) : "";
    if (title) return `需确认权限 · ${title}`;
    return "有权限操作等待确认";
  }
  return "有操作请求等待你的确认";
}

function summarizePlan(steps: TurnPlanStep[]): { done: number; total: number; current: string } {
  const total = steps.length;
  let done = 0;
  let current = "";
  for (const s of steps) {
    if (s.status === "completed") {
      done += 1;
    } else if (!current && (s.status === "inProgress" || s.status === "in_progress")) {
      current = clipText(s.step ?? "", 52);
    }
  }
  if (!current && total > 0 && done < total) {
    const nextPending = steps.find((s) => s.status !== "completed");
    if (nextPending?.step) current = clipText(nextPending.step, 52);
  }
  return { done, total, current };
}

function enrichRunningFromTurn(base: RunningTask, turn: TurnRecord): RunningTask {
  let next = base;
  if (!next.fallbackTitle) {
    const fallbackTitle = extractUserTextFromTurn(turn);
    if (fallbackTitle) next = { ...next, fallbackTitle };
  }
  if (turn.plan?.steps && turn.plan.steps.length > 0) {
    const plan = summarizePlan(turn.plan.steps);
    next = {
      ...next,
      stepDone: plan.done,
      stepTotal: plan.total,
      currentStep: plan.current,
    };
  }
  let files = next.files;
  if (turn.turnDiff) {
    files = mergeUniquePaths(files, extractDiffPaths(turn.turnDiff));
  }
  let detail = next.detail;
  let activityKind = next.activityKind;
  for (const it of turn.items ?? []) {
    const info = describeItemActivity(it);
    if (!info) continue;
    files = mergeUniquePaths(files, info.files);
    detail = info.detail;
    activityKind = info.kind;
  }
  if (files !== next.files || detail !== next.detail || activityKind !== next.activityKind) {
    next = { ...next, files, detail, activityKind };
  }
  return next;
}

export function updateTasks(state: TaskState, action: TaskAction): TaskState {
  if (action.type === "reset") return { running: [] };

  if (action.type === "turn") {
    const { env, thread, turn, now } = action;
    const current = state.running.find((t) => t.env === env && t.thread === thread);
    if (turn.status === "inProgress") {
      if (current?.id === turn.id) {
        const enriched = enrichRunningFromTurn(current, turn);
        if (enriched === current) return state;
        return {
          ...state,
          running: state.running.map((t) => (t === current ? enriched : t)),
        };
      }
      const started = Math.min(now, activityTime(turn.startedAt) || now);
      const fresh = enrichRunningFromTurn(
        {
          env,
          thread,
          id: turn.id,
          started,
          fallbackTitle: "",
          detail: "正在分析任务…",
          activityKind: "thinking",
          stepDone: 0,
          stepTotal: 0,
          currentStep: "",
          files: [],
        },
        turn
      );
      return {
        running: [...state.running.filter((t) => t !== current), fresh],
      };
    }

    if (!current || current.id !== turn.id) return state;
    const settled = enrichRunningFromTurn(current, turn);
    const running = state.running.filter((t) => t !== current);
    const isInterrupted = turn.status === "interrupted";
    const isFailed = Boolean(turn.error || turn.status === "failed");
    const status = isInterrupted ? phase.interrupted : isFailed ? phase.failed : phase.completed;
    const errText =
      typeof turn.error?.message === "string" && turn.error.message.trim()
        ? clipText(turn.error.message, 56)
        : "";
    const stepDone = status === phase.completed && settled.stepTotal > 0 ? settled.stepTotal : settled.stepDone;
    const detail = isInterrupted
      ? "任务已手动停止"
      : isFailed
        ? errText || "执行遇到异常，轻点查看详情"
        : settled.files.length > 0
          ? `修改 ${settled.files.length} 个文件 · 轻点查看结果`
          : settled.stepTotal > 0
            ? `已完成全部 ${settled.stepTotal} 个步骤`
            : "轻点查看完整回复";

    return {
      running,
      end: {
        env,
        thread,
        phase: status,
        started: settled.started,
        ended: now,
        fallbackTitle: settled.fallbackTitle,
        detail,
        activityKind: isFailed ? "error" : isInterrupted ? "idle" : "done",
        stepDone,
        stepTotal: settled.stepTotal,
        filesChanged: settled.files.length,
      },
    };
  }

  const idx = state.running.findIndex((t) => t.env === action.env && t.thread === action.thread);
  if (idx === -1) return state;
  const target = state.running[idx];

  if (action.type === "plan") {
    const plan = summarizePlan(action.steps);
    const nextDetail =
      plan.current || (action.explanation ? clipText(action.explanation, 52) : target.detail);
    const nextTask: RunningTask = {
      ...target,
      stepDone: plan.done,
      stepTotal: plan.total,
      currentStep: plan.current,
      detail: nextDetail || target.detail,
    };
    const running = [...state.running];
    running[idx] = nextTask;
    return { ...state, running };
  }

  if (action.type === "item") {
    const info = describeItemActivity(action.item);
    if (!info) return state;
    const files = mergeUniquePaths(target.files, info.files);
    const nextTask: RunningTask = {
      ...target,
      files,
      activityKind: info.kind,
      detail: info.detail,
    };
    const running = [...state.running];
    running[idx] = nextTask;
    return { ...state, running };
  }

  if (action.type === "diff") {
    const files = mergeUniquePaths(target.files, extractDiffPaths(action.diff));
    if (files === target.files) return state;
    const running = [...state.running];
    running[idx] = { ...target, files };
    return { ...state, running };
  }

  return state;
}

function resolveAgentName(profile: EnvProfile | undefined, count: number): string {
  if (!profile) return "FeatherCode";
  if (count > 1 && !profile.agentKind) return "FeatherCode";
  if (profile.agentKind === "agy") return "AGY";
  if (profile.agentKind === "acp") return "ACP";
  return "Codex";
}

function resolveEnvLabel(profile: EnvProfile | undefined): string {
  if (!profile) return "";
  if (profile.kind === "ssh") {
    const host = clipText(profile.sshHost || profile.name, 16);
    return host ? `SSH · ${host}` : "SSH";
  }
  const name = clipText(profile.name, 16);
  if (!name || /本机|local|mac/i.test(name)) return "Mac";
  return name;
}

export interface LiveActivityContext {
  threadsByEnv?: Record<string, ThreadSummary[]>;
  activeEnvId?: string | null;
  activeThread?: ThreadSummary | null;
  privateMode?: boolean;
}

export function useLiveActivity(
  authed: boolean,
  booting: boolean,
  online: boolean,
  profiles: EnvProfile[],
  approvals: PendingServerRequest[],
  context: LiveActivityContext = {}
) {
  const [tasks, dispatch] = useReducer(updateTasks, { running: [] });
  const native = isStandaloneMobileApp();

  const onEvent = useCallback(
    (ev: AppEvent) => {
      if (!native || ev.kind !== "notification") return;
      const thread =
        typeof ev.params?.threadId === "string"
          ? ev.params.threadId
          : typeof ev.params?.sessionId === "string"
            ? ev.params.sessionId
            : "";
      if (!thread) return;

      if (ev.method === "turn/started" || ev.method === "turn/completed") {
        const turn = ev.params?.turn as TurnRecord | undefined;
        if (!turn?.id) return;
        dispatch({
          type: "turn",
          env: ev.envId,
          thread,
          now: Date.now(),
          turn: {
            ...turn,
            status: ev.method === "turn/started" ? "inProgress" : turn.status || "completed",
          },
        });
        return;
      }

      if (ev.method === "turn/plan/updated") {
        const steps = Array.isArray(ev.params?.plan) ? (ev.params.plan as TurnPlanStep[]) : [];
        const explanation = typeof ev.params?.explanation === "string" ? ev.params.explanation : null;
        dispatch({ type: "plan", env: ev.envId, thread, steps, explanation });
        return;
      }

      if (ev.method === "item/started" || ev.method === "item/completed") {
        const item = ev.params?.item as ThreadItem | undefined;
        if (item?.type) {
          dispatch({ type: "item", env: ev.envId, thread, item });
        }
        return;
      }

      if (ev.method === "turn/diff/updated") {
        const diff = typeof ev.params?.diff === "string" ? ev.params.diff : "";
        if (diff) dispatch({ type: "diff", env: ev.envId, thread, diff });
      }
    },
    [native]
  );

  const onRead = useCallback(
    (env: string, thread: ThreadSummary) => {
      if (!native) return;
      const turn = thread.turns?.at(-1);
      if (turn) dispatch({ type: "turn", env, thread: thread.id, turn, now: Date.now() });
    },
    [native]
  );

  useEffect(() => {
    if (!authed) dispatch({ type: "reset" });
  }, [authed]);

  const privateMode = Boolean(context.privateMode);
  const { threadsByEnv, activeEnvId, activeThread } = context;

  const waiting = approvals[0];
  const approvalCount = approvals.length;
  const count = tasks.running.length;
  const primaryRunning = useMemo(() => {
    if (waiting?.threadId) {
      const matched = tasks.running.find(
        (t) => t.env === waiting.envId && t.thread === waiting.threadId
      );
      if (matched) return matched;
    }
    if (activeEnvId && activeThread?.id) {
      const activeMatch = tasks.running.find(
        (t) => t.env === activeEnvId && t.thread === activeThread.id
      );
      if (activeMatch) return activeMatch;
    }
    return tasks.running[tasks.running.length - 1] ?? null;
  }, [tasks.running, waiting, activeEnvId, activeThread]);

  const envId = waiting?.envId ?? primaryRunning?.env ?? tasks.end?.env;
  const threadId = waiting?.threadId ?? primaryRunning?.thread ?? tasks.end?.thread;
  const profile = profiles.find((p) => p.id === envId);

  const threadSummary = useMemo(() => {
    if (!envId || !threadId) return null;
    if (activeEnvId === envId && activeThread?.id === threadId) return activeThread;
    return (threadsByEnv?.[envId] ?? []).find((t) => t.id === threadId) ?? null;
  }, [envId, threadId, activeEnvId, activeThread, threadsByEnv]);

  const status: number = !authed
    ? phase.clear
    : (waiting || count) && !online
      ? phase.disconnected
      : waiting
        ? phase.approval
        : count
          ? phase.running
          : (tasks.end?.phase ?? phase.clear);

  const payload = useMemo<LiveActivityPayload>(() => {
    const started = primaryRunning?.started ?? waiting?.receivedAt ?? tasks.end?.started ?? 0;
    const ended = status === phase.completed || status === phase.failed || status === phase.interrupted
      ? (tasks.end?.ended ?? 0)
      : 0;
    const agent = resolveAgentName(profile, count);
    const envLabel = privateMode ? "" : resolveEnvLabel(profile);
    const project = privateMode
      ? ""
      : clipText(baseName(threadSummary?.cwd || profile?.defaultCwd), 24);

    const rawTitle = threadSummary
      ? clipText(deriveThreadTitle(threadSummary.name, threadSummary.preview), 48)
      : primaryRunning?.fallbackTitle || tasks.end?.fallbackTitle || "";
    const title = privateMode ? "" : rawTitle;

    let activityKind: LiveActivityKind = "idle";
    let detail = "";
    let stepDone = 0;
    let stepTotal = 0;
    let filesChanged = 0;

    if (waiting) {
      activityKind = "approval";
      detail = privateMode ? "" : describeApprovalRequest(waiting);
      stepDone = primaryRunning?.stepDone ?? 0;
      stepTotal = primaryRunning?.stepTotal ?? 0;
      filesChanged = primaryRunning?.files.length ?? 0;
    } else if (primaryRunning) {
      activityKind = primaryRunning.activityKind;
      detail = privateMode ? "" : primaryRunning.detail || primaryRunning.currentStep || "正在执行…";
      stepDone = primaryRunning.stepDone;
      stepTotal = primaryRunning.stepTotal;
      filesChanged = primaryRunning.files.length;
    } else if (tasks.end) {
      activityKind = tasks.end.activityKind;
      detail = privateMode ? "" : tasks.end.detail;
      stepDone = tasks.end.stepDone;
      stepTotal = tasks.end.stepTotal;
      filesChanged = tasks.end.filesChanged;
    }

    return {
      phase: status,
      agent,
      count,
      started,
      ended,
      project,
      envLabel,
      title,
      detail,
      activityKind,
      stepDone,
      stepTotal,
      filesChanged,
      approvalCount,
      privateMode,
    };
  }, [
    status,
    profile,
    count,
    primaryRunning,
    waiting,
    tasks.end,
    threadSummary,
    approvalCount,
    privateMode,
  ]);

  // 关键状态立即下发，仅高频细节变更时合并节流（1200ms），避免触发 iOS ActivityKit 频控
  const lastCriticalKeyRef = useRef<string>("");
  const lastSerializedRef = useRef<string>("");
  const throttleTimerRef = useRef<number | null>(null);

  const criticalKey = JSON.stringify([
    payload.phase,
    payload.agent,
    payload.count,
    payload.started,
    payload.ended,
    payload.approvalCount,
    payload.stepDone,
    payload.stepTotal,
    payload.project,
    payload.title,
    payload.privateMode,
  ]);
  const serializedPayload = JSON.stringify(payload);

  useEffect(() => {
    if (!native || booting) return;
    const sendNow = (json: string) => {
      lastSerializedRef.current = json;
      void invoke("update_live_activity", { payload: json }).catch(() => {
        // Older shells and devices without Live Activities still support normal chat.
      });
    };

    const isCriticalChange = criticalKey !== lastCriticalKeyRef.current;
    lastCriticalKeyRef.current = criticalKey;

    if (throttleTimerRef.current !== null) {
      window.clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = null;
    }

    if (isCriticalChange || lastSerializedRef.current === "") {
      sendNow(serializedPayload);
    } else if (serializedPayload !== lastSerializedRef.current) {
      throttleTimerRef.current = window.setTimeout(() => {
        throttleTimerRef.current = null;
        sendNow(serializedPayload);
      }, 1200);
    }

    if (payload.phase !== phase.running && payload.phase !== phase.approval) {
      return () => {
        if (throttleTimerRef.current !== null) {
          window.clearTimeout(throttleTimerRef.current);
          throttleTimerRef.current = null;
        }
      };
    }

    const refresh = () => {
      if (document.visibilityState === "visible") sendNow(serializedPayload);
    };
    const timer = window.setInterval(refresh, 55_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      if (throttleTimerRef.current !== null) {
        window.clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [native, booting, criticalKey, serializedPayload, payload.phase]);

  const first = tasks.running[0];
  const target =
    count === 1 &&
    first &&
    (!waiting || (waiting.envId === first.env && waiting.threadId === first.thread))
      ? { env: first.env, thread: first.thread, started: first.started }
      : null;

  return { onEvent, onRead, target };
}
