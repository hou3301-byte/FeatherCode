import { create } from "zustand";
import { codexService as api } from "@/services/codexService";
import { instruction, supply, useFlows, type Flow } from "./flows";

export type Browser = "chrome" | "edge";
type Handoff = {
  id: string;
  flow: string;
  step: number;
  status: "opening" | "claimed" | "filled" | "received" | "error";
  text?: string;
  error?: string;
};
export const handoffKey = (flow: string, i: number) => flow + "/" + i;
// Retain incoming drafts while the task center is closed. No clipboard
// monitoring or persistence of tickets. Only the explicit reply button continues.
export const useWebHandoffs = create<{ entries: Record<string, Handoff> }>(() => ({ entries: {} }));
const get = (key: string) => useWebHandoffs.getState().entries[key];
export const pending = (x?: Handoff) => x && x.status !== "received" && x.status !== "error";
export function cancelHandoff(key: string) {
  const current = get(key);
  if (!current) return;
  const entries = { ...useWebHandoffs.getState().entries };
  delete entries[key];
  useWebHandoffs.setState({ entries });
  if (pending(current))
    void api.cancelWebHandoff(current.id).catch(() => {
      /* expires independently */
    });
}

export function updateReceived(key: string, text: string) {
  const entry = get(key);
  if (entry?.status === "received") {
    useWebHandoffs.setState((s) => ({ entries: { ...s.entries, [key]: { ...entry, text } } }));
  }
}

export async function launchWeb(f: Flow, i: number, browser: Browser) {
  const key = handoffKey(f.id, i);
  if (
    pending(get(key)) ||
    get(key)?.text ||
    f.steps[i]?.env !== "web" ||
    f.results[i]?.state !== "waiting" ||
    !useFlows.getState().list.includes(f)
  )
    return;
  const id = crypto.randomUUID();
  const update = (patch: Partial<Handoff>) => {
    if (get(key)?.id === id)
      useWebHandoffs.setState((s) => ({ entries: { ...s.entries, [key]: { ...s.entries[key], ...patch } } }));
  };
  useWebHandoffs.setState((s) => ({
    entries: { ...s.entries, [key]: { id, flow: f.id, step: i, status: "opening" } },
  }));
  try {
    const { text, direct } = await api.beginWebHandoff(id, browser, instruction(f, i), (status) => {
      if (pending(get(key))) update({ status });
    });
    if (get(key)?.id !== id) return;
    const current = useFlows.getState().list.find((item) => item.id === f.id);
    if (current?.results[i] !== f.results[i]) return;
    if (direct && current.state === "active" && !current.steps[i].review) {
      await supply(current.id, i, text);
    } else {
      update({ status: "received", text });
    }
  } catch (e) {
    update({ status: "error", error: String(e) });
  }
}

useFlows.subscribe(({ list }) => {
  for (const [key, x] of Object.entries(useWebHandoffs.getState().entries)) {
    const f = list.find((f) => f.id === x.flow);
    if (f?.results[x.step]?.state !== "waiting" || f.steps[x.step].env !== "web") cancelHandoff(key);
  }
});
