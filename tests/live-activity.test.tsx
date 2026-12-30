import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { phase, useLiveActivity } from "@/mobile/useLiveActivity";
import type { EnvProfile, PendingServerRequest } from "@/types/codex";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
const profiles = [{ id: "mac", agentKind: "codex" }, { id: "ssh", agentKind: "agy" }] as EnvProfile[];
const approval: PendingServerRequest = { id: "req", rawId: 1, method: "requestApproval", envId: "mac", receivedAt: 10, params: { text: "private" } };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("iOS 实时活动", () => {
  it("锁屏只收到数值，切换审批、断线与并发任务时不会提前结束", () => {
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    const hook = renderHook(({ online, waiting }) =>
      useLiveActivity(true, false, online, profiles, waiting ? [approval] : []),
      { initialProps: { online: true, waiting: false } });
    const notify = (envId: string, id: string, status: string) => act(() => hook.result.current.onEvent({
      kind: "notification", envId,
      method: status === "inProgress" ? "turn/started" : "turn/completed",
      params: { threadId: "private", turn: { id, status, startedAt: 1700000000, items: [{ text: "private" }] } },
    }));
    const last = () => vi.mocked(invoke).mock.calls.at(-1)?.[1];
    notify("mac", "one", "inProgress");
    expect(last()).toEqual({ phase: phase.running, agent: 0, count: 1, started: 1700000000000 });
    hook.rerender({ online: true, waiting: true });
    expect(last()).toMatchObject({ phase: phase.approval });
    hook.rerender({ online: false, waiting: false });
    expect(last()).toMatchObject({ phase: phase.disconnected });
    hook.rerender({ online: true, waiting: false });
    notify("ssh", "two", "inProgress");
    expect(last()).toMatchObject({ count: 2, agent: 2 });
    notify("mac", "one", "completed");
    expect(last()).toMatchObject({ phase: phase.running, agent: 1, count: 1 });
    notify("ssh", "two", "failed");
    expect(last()).toMatchObject({ phase: phase.failed, count: 0 });
    expect(JSON.stringify(vi.mocked(invoke).mock.calls)).not.toContain("private");
  });

  it("忽略历史会话，已读到执行中任务后可从详情恢复完成状态", () => {
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    const hook = renderHook(() => useLiveActivity(true, false, true, profiles, []));
    const read = (status: string) => act(() => hook.result.current.onRead("mac", {
      id: "t", model: null, preview: "", cwd: "", status: "idle", name: null,
      createdAt: 0, updatedAt: 0, reasoningEffort: null, turns: [{id: "turn", items: [], status}],
    }));
    read("completed");
    expect(invoke).toHaveBeenCalledTimes(1);
    read("inProgress");
    read("completed");
    expect(invoke).toHaveBeenLastCalledWith("update_live_activity", expect.objectContaining({ phase: phase.completed }));
  });

  it("移动网页不调用原生插件", () => {
    renderHook(() => useLiveActivity(true, false, true, profiles, [approval]));
    expect(invoke).not.toHaveBeenCalled();
  });
});
