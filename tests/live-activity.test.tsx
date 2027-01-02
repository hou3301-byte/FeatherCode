import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { phase, useLiveActivity, type LiveActivityPayload } from "@/mobile/useLiveActivity";
import type { EnvProfile, PendingServerRequest, ThreadSummary } from "@/types/codex";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

const profiles = [
  { id: "mac", name: "本机 macOS", kind: "local", agentKind: "codex", defaultCwd: "/Users/momo/FeatherCode" },
  { id: "ssh", name: "Ubuntu 研发机", kind: "ssh", sshHost: "dev-box", agentKind: "agy", defaultCwd: "/srv/api" },
] as EnvProfile[];

const threadsByEnv: Record<string, ThreadSummary[]> = {
  mac: [
    {
      id: "t-1",
      name: "重构 iOS 锁屏任务卡",
      preview: "重构 iOS 锁屏任务卡",
      cwd: "/Users/momo/local_dev/FeatherCode",
      model: "gpt-5",
      reasoningEffort: null,
      createdAt: 1700000000,
      updatedAt: 1700000000,
      status: { type: "active" },
    },
  ],
  ssh: [
    {
      id: "t-2",
      name: "排查线上接口超时",
      preview: "排查线上接口超时",
      cwd: "/srv/backend-api",
      model: "gemini",
      reasoningEffort: null,
      createdAt: 1700000000,
      updatedAt: 1700000000,
      status: { type: "active" },
    },
  ],
};

const approval: PendingServerRequest = {
  id: "req",
  rawId: 1,
  method: "item/commandExecution/requestApproval",
  envId: "mac",
  threadId: "t-1",
  receivedAt: 1700000010000,
  params: { command: "cargo test --manifest-path src-tauri/Cargo.toml" },
};

function lastPayload(): LiveActivityPayload {
  const arg = vi.mocked(invoke).mock.calls.at(-1)?.[1] as { payload?: string } | undefined;
  return JSON.parse(arg?.payload ?? "{}") as LiveActivityPayload;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("iOS 实时活动（重构版）", () => {
  it("聚合项目、任务标题、步骤进度、工具动作、修改文件数、审批与并发任务状态", () => {
    vi.useFakeTimers();
    vi.stubGlobal("__TAURI_INTERNALS__", {});

    const hook = renderHook(
      ({ online, waiting, privateMode }) =>
        useLiveActivity(true, false, online, profiles, waiting ? [approval] : [], {
          threadsByEnv,
          privateMode,
        }),
      { initialProps: { online: true, waiting: false, privateMode: false } }
    );

    const notify = (envId: string, method: string, params: Record<string, unknown>) =>
      act(() => hook.result.current.onEvent({ kind: "notification", envId, method, params }));

    notify("mac", "turn/started", {
      threadId: "t-1",
      turn: { id: "one", status: "inProgress", startedAt: 1700000000, items: [] },
    });
    expect(lastPayload()).toMatchObject({
      phase: phase.running,
      agent: "Codex",
      count: 1,
      started: 1700000000000,
      project: "FeatherCode",
      envLabel: "Mac",
      title: "重构 iOS 锁屏任务卡",
    });

    // 计划步骤更新应立即下发
    notify("mac", "turn/plan/updated", {
      threadId: "t-1",
      plan: [
        { step: "升级数据模型", status: "completed" },
        { step: "重构 Swift 卡片", status: "inProgress" },
        { step: "验证编译", status: "pending" },
      ],
    });
    expect(lastPayload()).toMatchObject({
      stepDone: 1,
      stepTotal: 3,
      detail: "重构 Swift 卡片",
    });

    // 工具执行与 Diff 细节通过 1200ms 合并节流下发
    notify("mac", "item/started", {
      threadId: "t-1",
      item: {
        id: "fc-1",
        type: "fileChange",
        changes: [
          { path: "src-tauri-mobile/ios/TaskWidget.swift", kind: { type: "update" }, diff: "" },
          { path: "src-tauri-mobile/ios/TaskAttributes.swift", kind: { type: "update" }, diff: "" },
        ],
      },
    });
    notify("mac", "turn/diff/updated", {
      threadId: "t-1",
      diff: "diff --git a/src-tauri-mobile/ios/TaskWidget.swift b/src-tauri-mobile/ios/TaskWidget.swift\ndiff --git a/src/mobile/useLiveActivity.ts b/src/mobile/useLiveActivity.ts\n",
    });
    act(() => {
      vi.advanceTimersByTime(1250);
    });
    expect(lastPayload()).toMatchObject({
      activityKind: "file",
      detail: "修改文件 · TaskWidget.swift 等 2 个文件",
      filesChanged: 3,
    });

    // 审批状态立即高优切换并提取命令摘要
    hook.rerender({ online: true, waiting: true, privateMode: false });
    expect(lastPayload()).toMatchObject({
      phase: phase.approval,
      activityKind: "approval",
      approvalCount: 1,
      detail: "需批准命令 · cargo test --manifest-path src-tauri/Cargo.…",
    });

    // 断线状态保留上下文
    hook.rerender({ online: false, waiting: false, privateMode: false });
    expect(lastPayload()).toMatchObject({
      phase: phase.disconnected,
      project: "FeatherCode",
      title: "重构 iOS 锁屏任务卡",
    });

    // 恢复在线并并发启动第二个 SSH AGY 任务
    hook.rerender({ online: true, waiting: false, privateMode: false });
    notify("ssh", "turn/started", {
      threadId: "t-2",
      turn: { id: "two", status: "inProgress", startedAt: 1700000020, items: [] },
    });
    expect(lastPayload()).toMatchObject({
      count: 2,
      agent: "AGY",
      project: "backend-api",
      envLabel: "SSH · dev-box",
      title: "排查线上接口超时",
    });

    // 结束第一个任务后继续展示第二个任务，全部结束后进入终态摘要
    notify("mac", "turn/completed", {
      threadId: "t-1",
      turn: { id: "one", status: "completed", items: [] },
    });
    expect(lastPayload()).toMatchObject({ phase: phase.running, agent: "AGY", count: 1 });

    notify("ssh", "turn/completed", {
      threadId: "t-2",
      turn: { id: "two", status: "failed", error: { message: "上游网关超时" }, items: [] },
    });
    expect(lastPayload()).toMatchObject({
      phase: phase.failed,
      count: 0,
      activityKind: "error",
      detail: "上游网关超时",
    });
  });

  it("开启锁屏隐私模式时在前端源头剥离项目名、标题与操作详情", () => {
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    const hook = renderHook(() =>
      useLiveActivity(true, false, true, profiles, [approval], {
        threadsByEnv,
        privateMode: true,
      })
    );
    act(() =>
      hook.result.current.onEvent({
        kind: "notification",
        envId: "mac",
        method: "turn/started",
        params: {
          threadId: "t-1",
          turn: { id: "one", status: "inProgress", startedAt: 1700000000, items: [] },
        },
      })
    );

    const p = lastPayload();
    expect(p).toMatchObject({
      phase: phase.approval,
      agent: "Codex",
      count: 1,
      approvalCount: 1,
      privateMode: true,
      project: "",
      envLabel: "",
      title: "",
      detail: "",
    });
    expect(JSON.stringify(vi.mocked(invoke).mock.calls)).not.toContain("重构 iOS 锁屏任务卡");
    expect(JSON.stringify(vi.mocked(invoke).mock.calls)).not.toContain("cargo test");
  });

  it("忽略历史会话，已读到执行中任务后可从详情恢复完成状态", () => {
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    const hook = renderHook(() => useLiveActivity(true, false, true, profiles, [], { threadsByEnv }));
    const read = (status: string) =>
      act(() =>
        hook.result.current.onRead("mac", {
          id: "t-1",
          model: null,
          preview: "",
          cwd: "/Users/momo/FeatherCode",
          status: "idle",
          name: "重构 iOS 锁屏任务卡",
          createdAt: 0,
          updatedAt: 0,
          reasoningEffort: null,
          turns: [{ id: "turn", items: [], status }],
        })
      );
    read("completed");
    expect(invoke).toHaveBeenCalledTimes(1);
    read("inProgress");
    read("completed");
    expect(lastPayload()).toMatchObject({ phase: phase.completed, count: 0 });
  });

  it("移动网页不调用原生插件", () => {
    renderHook(() => useLiveActivity(true, false, true, profiles, [approval], { threadsByEnv }));
    expect(invoke).not.toHaveBeenCalled();
  });
});
