import { create } from "zustand";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { codexService as api, isTauriRuntime } from "@/services/codexService";
import { useAppStore } from "@/stores/useAppStore";
import type { EnvProfile, ThreadSummary, TurnRecord } from "@/types/codex";

export type Step = {
  name: string;
  env: string;
  cwd: string;
  model: string;
  prompt: string;
  literal?: boolean;
  thread?: string;
  write?: boolean;
  parallel?: boolean;
  review?: boolean;
  file?: string;
  reuse?: number;
};
export type Board = { id: string; name: string; env: string; cwd: string };
export type Spec = {
  boardId?: string;
  attachments?: string[];
  title: string;
  input: string;
  steps: Step[];
};
export type Result = {
  state: "sending" | "running" | "waiting" | "error" | "done";
  thread?: string;
  turn?: string;
  output?: string;
  error?: string;
  start: number;
};
export type Flow = Spec & {
  id: string;
  state: "draft" | "active" | "paused" | "review" | "done" | "template";
  results: Record<number, Result>;
  time: number;
};
export const manual = (env: string) => env === "web" || env === "human";
export const step = (env: string, cwd: string, name: string, prompt: string): Step => ({
  env,
  cwd,
  name,
  prompt,
  model: "",
});
export const makeFlow = (spec: Spec, state: Flow["state"] = "draft"): Flow => ({
  ...spec,
  state,
  time: Date.now(),
  id: crypto.randomUUID(),
  results: {},
});
export function groupStart(steps: Step[], i: number) {
  while (i > 0 && steps[i].parallel) i--;
  return i;
}
// A parallel step joins the preceding group. The next group waits for every
// branch, including manual reviews, to deliver its result.
export function ready(flow: Flow) {
  if (flow.state !== "active") return [];
  const first = flow.steps.findIndex((_, i) => flow.results[i]?.state !== "done");
  if (first < 0) return [];
  const group = groupStart(flow.steps, first);
  return flow.steps.flatMap((_, i) => (groupStart(flow.steps, i) === group && !flow.results[i] ? [i] : []));
}
export function instruction(f: Flow, i: number) {
  if (f.steps[i].literal) return f.steps[i].prompt;
  return f.steps[i].prompt.replace(/\{\{(输入|\d+)\}\}/g, (_, key: string) => {
    if (key === "输入") return f.input;
    const text = f.results[Number(key) - 1]?.output;
    if (!text) throw Error("引用的步骤还没有结果");
    return text;
  });
}
export function validate(spec: Spec, profiles: EnvProfile[]) {
  if (!spec.title.trim() || !spec.steps.length) return "请填写任务名称并添加步骤";
  if (
    spec.attachments?.length &&
    (profiles.find((p) => p.id === spec.steps[0].env)?.kind !== "local" ||
      spec.attachments.some(
        (path) =>
          !path.startsWith("/") ||
          /(^|\/)(\.ssh|\.codex|auth\.json|id_rsa|id_ed25519|cookies)(\/|$)/i.test(path),
      ))
  )
    return "请移除敏感路径或跨环境附件";
  for (const [i, s] of spec.steps.entries()) {
    const prefix = "第 " + (i + 1) + " 步";
    if (!s.name.trim() || !s.prompt.trim()) return prefix + "需要名称和指令";
    const profile = profiles.find((p) => p.id === s.env);
    if (!manual(s.env) && (!profile || !s.cwd.startsWith("/"))) return prefix + "请选择环境和项目目录";
    if (
      s.file &&
      (s.file.split("/").some((p) => !p || p.startsWith(".")) ||
        !/\.(md|markdown|csv|txt|json)$/i.test(s.file) ||
        /(^|\/)auth\.json$/i.test(s.file))
    )
      return prefix + "需要项目内的普通文本文件";
    if (s.thread && (i !== 0 || s.parallel || spec.steps[i + 1]?.parallel || manual(s.env)))
      return prefix + "只能以串行首步接续已有会话";
    const refs = s.literal ? [] : Array.from(s.prompt.matchAll(/\{\{(\d+)\}\}/g), (m) => Number(m[1]) - 1);
    if (s.reuse !== undefined) refs.push(s.reuse);
    if (refs.some((ref) => ref < 0 || ref >= groupStart(spec.steps, i)))
      return prefix + "只能引用前一组已完成的步骤";
    if (s.reuse !== undefined) {
      const base = spec.steps[s.reuse];
      if (
        manual(s.env) ||
        base.env !== s.env ||
        base.cwd !== s.cwd ||
        s.parallel ||
        spec.steps[i + 1]?.parallel
      )
        return prefix + "只能串行复用相同环境和目录的会话";
    }
    if (
      refs.some(
        (ref) =>
          spec.steps[ref].env !== s.env &&
          (profile?.options?.work || profiles.find((p) => p.id === spec.steps[ref].env)?.options?.work),
      )
    )
      return prefix + "不能跨环境传递工作账号的内容";
  }
  return "";
}
export function projectPath(env: string) {
  const s = useAppStore.getState();
  const runtime = s.envStates[env];
  return (
    s.selectedProjectPathByEnv[env] ||
    runtime?.threads.find((t) => t.id === runtime.activeThreadId)?.cwd ||
    s.projectsByEnv[env]?.[0]?.path ||
    s.envProfiles.find((p) => p.id === env)?.defaultCwd ||
    ""
  );
}

export function launchIssue(f: Spec) {
  const { envProfiles, envStates } = useAppStore.getState();
  const issue = validate(f, envProfiles);
  if (issue) return issue;
  if (!f.input.trim() && f.steps.some((s) => !s.literal && s.prompt.includes("{{输入}}")))
    return "请填写任务目标";
  for (const step of f.steps) {
    if (manual(step.env)) continue;
    const runtime = envStates[step.env];
    const name = envProfiles.find((p) => p.id === step.env)?.name ?? step.env;
    if (runtime?.connectionState !== "connected") return "请先连接 " + name;
    if (step.model && !runtime.models.some((m) => m.id === step.model || m.model === step.model))
      return name + " 的模型不可用，请重新选择";
  }
  return "";
}

export function extract(turn: TurnRecord) {
  if (turn.status !== "completed" || turn.error)
    throw Error(turn.error?.message || "此轮未成功完成，已暂停交接");
  const messages = turn.items.filter(
    (it) => it.type === "agentMessage" && it.phase !== "commentary" && it.text?.trim(),
  );
  const text = messages.at(-1)?.text;
  if (!text) throw Error("没有可交接的最终回复，请查看原会话");
  return text;
}
// Only the main window schedules steps. Persist the claim before any model call.
const key = "workflow.library.v1";
const boardsKey = "workflow.boards.v1";
export async function saveBoard(board: Board) {
  const boards = [board, ...useFlows.getState().boards.filter((b) => b.id !== board.id)];
  if (isTauriRuntime()) await api.setPreference(boardsKey, JSON.stringify(boards));
  useFlows.setState({ boards });
}
export const useFlows = create<{ boards: Board[]; list: Flow[]; error: string; loaded: boolean }>(() => ({
  boards: [],
  list: [],
  error: "",
  loaded: false,
}));
const get = (id: string) => useFlows.getState().list.find((f) => f.id === id);
let saving = Promise.resolve();
function fail(e: unknown) {
  useFlows.setState({ error: String(e) });
}
async function change(id: string, fn: (old?: Flow) => Flow | undefined) {
  const old = get(id);
  const next = fn(old);
  if (next === old) return;
  const rest = useFlows.getState().list.filter((f) => f.id !== id);
  const list = next ? [next, ...rest] : rest;
  useFlows.setState({ list });
  if (isTauriRuntime()) {
    saving = saving.then(() => api.setPreference(key, JSON.stringify(list)));
    await saving.catch((e) => {
      fail("保存失败，已停止调度。" + String(e));
      throw e;
    });
  }
}
export const saveFlow = (flow: Flow) => change(flow.id, () => flow);
export const removeFlow = (id: string) => change(id, () => undefined);
export function setFlowState(id: string, state: Flow["state"]) {
  return change(id, (f) => f && { ...f, state, time: Date.now() }).then(() => pump(id));
}
function result(id: string, i: number, r: Result, pause = false) {
  return change(id, (f) => {
    if (!f) return;
    const results = { ...f.results, [i]: r };
    const done = f.steps.every((_, n) => results[n]?.state === "done");
    return { ...f, results, state: done ? "review" : pause ? "paused" : f.state, time: Date.now() };
  });
}
export async function supply(id: string, i: number, output: string) {
  const r = get(id)?.results[i];
  if (r?.state !== "waiting" || !output.trim()) return;
  await result(id, i, { ...r, output, state: "done" });
  pump(id);
}
const inFlight = new Set<string>();
const running = (id: string, i: number) => id + "#" + i;
async function dispatch(f: Flow, i: number) {
  const s = f.steps[i],
    id = f.id;
  let r: Result = { state: "sending", start: Date.now() };
  try {
    await result(id, i, r);
    const current = useAppStore.getState();
    const invalid = validate(f, current.envProfiles);
    if (invalid) throw Error(invalid);
    const prompt = instruction(f, i);
    if (!prompt.trim()) throw Error("本步输入为空");
    if (manual(s.env)) {
      await result(id, i, { ...r, state: "waiting" });
      return;
    }
    const runtime = current.envStates[s.env];
    if (runtime?.connectionState !== "connected") throw Error("环境未连接，请连接后重试");
    const kind = current.envProfiles.find((p) => p.id === s.env)?.agentKind;
    if (s.model && !runtime.models.some((m) => m.model === s.model || m.id === s.model))
      throw Error("所选模型不可用");
    const writable = kind === "codex" && s.write;
    const sandbox = writable ? "workspace-write" : "read-only";
    const policy = kind === "codex" ? "on-request" : "default";
    const common = { envId: s.env, cwd: s.cwd, model: s.model || null, approvalPolicy: policy };
    let thread: string | undefined;
    if (s.reuse !== undefined || s.thread) {
      thread = s.thread ?? f.results[s.reuse!]?.thread;
      if (!thread) throw Error("找不到要复用的会话");
      const summary = runtime.threads.find((t) => t.id === thread);
      if (s.thread && (!summary || summary.cwd !== s.cwd)) throw Error("会话已移动或不在列表中，请重新选择");
      const status = typeof summary?.status === "string" ? summary.status : summary?.status?.type;
      if (status === "active" || runtime.turnsByThread[thread]?.at(-1)?.status === "inProgress")
        throw Error("原会话正在运行");
      if (kind !== "codex" && s.thread) await api.readThread(s.env, thread, true);
      if (kind === "codex") await api.resumeThread({ ...common, threadId: thread, sandbox });
    } else {
      const res = await api.startThread({ ...common, sandbox });
      thread = (res.thread as ThreadSummary)?.id;
    }
    if (!thread) throw Error("未能创建会话");
    r = { ...r, thread };
    await result(id, i, r);
    if (get(id)?.state !== "active") throw Error("已暂停，尚未发送");
    const sent = await api.startTurn({
      ...common,
      threadId: thread,
      input: [
        { type: "text", text: prompt },
        ...(i === 0 ? (f.attachments ?? []) : []).map((path) =>
          /\.(png|jpe?g|webp|gif)$/i.test(path)
            ? { type: "localImage", path }
            : { type: "mention", name: path.split("/").pop(), path },
        ),
      ],
      sandboxPolicy: writable
        ? { type: "workspaceWrite", writableRoots: [s.cwd], networkAccess: false }
        : { type: "readOnly", networkAccess: false },
    });
    const turn = (sent.turn as TurnRecord)?.id;
    if (!turn) throw Error("未收到轮次编号，请先检查原会话");
    await result(id, i, { ...r, state: "running", turn });
  } catch (e) {
    await result(id, i, { ...r, state: "error", error: String(e) }, true);
  }
}
async function settle(f: Flow, i: number, r: Result, turn: TurnRecord) {
  const s = f.steps[i];
  try {
    if (turn.status !== "completed" || turn.error)
      throw Error(turn.error?.message || "任务未完成，已暂停交接");
    let output: string;
    if (s.file) {
      output = await api.workflowOutput(s.env, s.cwd, s.file);
    } else output = extract(turn);
    await result(f.id, i, { ...r, output, state: s.review ? "waiting" : "done" });
  } catch (e) {
    await result(f.id, i, { ...r, state: "error", error: String(e) }, true);
  }
}
// Repeated state snapshots and a very fast agent can race with startTurn.
function once(id: string, i: number, work: () => Promise<void>) {
  const k = running(id, i);
  if (inFlight.has(k)) return;
  inFlight.add(k);
  void work()
    .then(() => {
      inFlight.delete(k);
      pump(id);
    })
    .catch((e) => {
      inFlight.delete(k);
      fail(e);
    });
}
export function pump(id: string) {
  const f = get(id);
  if (!f || useFlows.getState().error) return;
  const { envStates } = useAppStore.getState();
  for (const [i, s] of f.steps.entries()) {
    const r = f.results[i];
    if (r?.state !== "running" || !r.thread || !r.turn) continue;
    const t = envStates[s.env]?.turnsByThread[r.thread]?.find((t) => t.id === r.turn);
    if (t && ["completed", "failed", "interrupted"].includes(t.status)) once(id, i, () => settle(f, i, r, t));
  }
  for (const i of ready(f)) once(id, i, () => dispatch(f, i));
}
export async function recover(f: Flow, i: number) {
  const r = f.results[i];
  if (!r?.thread || !r.turn) return;
  const res = await api.readThread(f.steps[i].env, r.thread, true);
  const turn = (res.thread as ThreadSummary)?.turns?.find((t) => t.id === r.turn);
  if (get(f.id)?.results[i] !== r) return;
  if (!turn || turn.status === "inProgress") throw Error("尚未取得本轮最终结果，请检查会话");
  once(f.id, i, () => settle(f, i, r, turn));
}
export function stopWaiting(f: Flow, i: number) {
  const r = f.results[i];
  if (r?.state !== "running" || get(f.id)?.results[i] !== r || inFlight.has(running(f.id, i))) return;
  return result(
    f.id,
    i,
    {
      ...r,
      state: "error",
      error: "已放弃等待。原会话可能仍在运行，请检查后再重试。",
    },
    true,
  );
}
export function retry(f: Flow, i: number) {
  if (get(f.id)?.results[i]?.state !== "error") return;
  return change(f.id, (latest) => {
    if (!latest || latest.results[i]?.state !== "error") return latest;
    const results = { ...latest.results };
    delete results[i];
    return { ...latest, results, state: "active" };
  }).then(() => pump(f.id));
}
export function restore(f: Flow): Flow {
  const results = { ...f.results };
  for (const [i, r] of Object.entries(results)) {
    if (r.state === "sending")
      results[+i] = { ...r, state: "error", error: "上次提交状态未知，请先检查原会话，再决定是否重试" };
  }
  return { ...f, results, state: f.state === "active" ? "paused" : f.state };
}
let initialized = false;
export async function initFlows() {
  if (initialized) return;
  initialized = true;
  try {
    if (isTauriRuntime() && getCurrentWindow().label !== "main") throw Error("请在主窗口管理工作流");
    const raw = isTauriRuntime() ? await api.getPreference(key) : null;
    const list: Flow[] = raw ? JSON.parse(raw).map(restore) : [];
    const saved = isTauriRuntime() ? await api.getPreference(boardsKey) : null;
    useFlows.setState({ boards: saved ? JSON.parse(saved) : [], list, loaded: true });
    useAppStore.subscribe((state, last) => {
      if (state.envStates === last.envStates) return;
      for (const f of useFlows.getState().list) if (f.state === "active" || f.state === "paused") pump(f.id);
    });
  } catch (e) {
    fail(e);
  }
}
