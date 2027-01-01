import { useCallback, useEffect, useReducer } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AppEvent, EnvProfile, PendingServerRequest, ThreadSummary, TurnRecord } from "@/types/codex";
import { isStandaloneMobileApp } from "./api";
import { activityTime } from "./threadList";

// Numeric values match TaskAttributes.Phase. No identifiers cross the native bridge.
export const phase = { clear: 0, running: 1, approval: 2, completed: 3, failed: 4, interrupted: 5, disconnected: 6 };
interface Running {
  env: string;
  thread: string;
  id: string;
  started: number;
}
interface TaskState {
  running: Running[];
  end?: { env: string; phase: number; started: number };
}
type Update = { env: string; thread: string; turn: TurnRecord; now: number } | null;

export function updateTasks(state: TaskState, update: Update): TaskState {
  if (!update) return { running: [] };
  const { env, thread, turn, now } = update;
  const current = state.running.find((t) => t.env === env && t.thread === thread);
  if (turn.status === "inProgress") {
    if (current?.id === turn.id) return state;
    const started = Math.min(now, activityTime(turn.startedAt) || now);
    return { running: [...state.running.filter((t) => t !== current), { env, thread, id: turn.id, started }] };
  }
  if (!current || current.id !== turn.id) return state;
  const running = state.running.filter((t) => t !== current);
  const status = turn.status === "interrupted" ? phase.interrupted :
    turn.error || turn.status === "failed" ? phase.failed : phase.completed;
  return { running, end: { env, phase: status, started: current.started } };
}

export function useLiveActivity(
  authed: boolean, booting: boolean, online: boolean, profiles: EnvProfile[], approvals: PendingServerRequest[]
) {
  const [tasks, dispatch] = useReducer(updateTasks, { running: [] });
  const native = isStandaloneMobileApp();
  const onEvent = useCallback((ev: AppEvent) => {
    if (!native || ev.kind !== "notification" ||
        (ev.method !== "turn/started" && ev.method !== "turn/completed")) return;
    const thread = ev.params?.threadId;
    const turn = ev.params?.turn as TurnRecord | undefined;
    if (typeof thread !== "string" || !turn?.id) return;
    dispatch({
      env: ev.envId, thread, now: Date.now(),
      turn: { ...turn, status: ev.method === "turn/started" ? "inProgress" : turn.status || "completed" },
    });
  }, [native]);

  const onRead = useCallback((env: string, thread: ThreadSummary) => {
    if (!native) return;
    const turn = thread.turns?.at(-1);
    if (turn) dispatch({ env, thread: thread.id, turn, now: Date.now() });
  }, [native]);

  useEffect(() => {
    if (!authed) dispatch(null);
  }, [authed]);

  const first = tasks.running[0];
  const count = tasks.running.length;
  const waiting = approvals[0];
  const env = waiting?.envId ?? first?.env ?? tasks.end?.env;
  const kind = profiles.find((p) => p.id === env)?.agentKind;
  const agent = count > 1 || !kind ? 2 : kind === "agy" ? 1 : 0;
  const status = !authed ? phase.clear :
    (waiting || count) && !online ? phase.disconnected :
    waiting ? phase.approval : count ? phase.running : tasks.end?.phase ?? phase.clear;
  const started = first?.started ?? waiting?.receivedAt ?? tasks.end?.started ?? 0;

  useEffect(() => {
    if (!native || booting) return;
    const sync = () => {
      void invoke("update_live_activity", { phase: status, agent, count, started }).catch(() => {
        // Older shells and devices without Live Activities still support normal chat.
      });
    };
    sync();
    if (status !== phase.running && status !== phase.approval) return;
    const refresh = () => { if (document.visibilityState === "visible") sync(); };
    const timer = window.setInterval(refresh, 55_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [native, booting, status, agent, count, started]);

  const target = count === 1 && first && (!waiting || (waiting.envId === first.env && waiting.threadId === first.thread))
    ? {env:first.env,thread:first.thread,started:first.started} : null;
  return { onEvent, onRead, target };
}
