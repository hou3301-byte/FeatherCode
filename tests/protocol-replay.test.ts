import { describe, expect, it } from "vitest";
import { createEmptyEnvRuntimeState, reduceAppEvent } from "@/stores/eventReducer";
import type { AppEvent } from "@/types/codex";

describe("Codex 0.180.0 协议契约与事件回放测试", () => {
  it("应完整归约一轮真实流式任务（含工具输出、计划、Diff、审批、Token与额度）", () => {
    const envId = "env-remote-dev";
    const events: AppEvent[] = [
      {
        kind: "connectionStateChanged",
        envId,
        state: "connected",
        detail: "已连接 codex-cli 0.180.0",
        exitEvent: null,
      },
      {
        kind: "notification",
        envId,
        method: "thread/started",
        params: {
          thread: {
            id: "thr-1",
            preview: "检查项目结构",
            name: null,
            cwd: "/tmp/demo",
            model: "gpt-6.3-astra",
            reasoningEffort: "medium",
            createdAt: 1798500000,
            updatedAt: 1798500000,
            status: { type: "active" },
          },
        },
      },
      {
        kind: "notification",
        envId,
        method: "turn/started",
        params: { threadId: "thr-1", turn: { id: "turn-1", items: [], status: "inProgress" } },
      },
      {
        kind: "notification",
        envId,
        method: "turn/plan/updated",
        params: {
          threadId: "thr-1",
          turnId: "turn-1",
          explanation: "先读取目录再修改测试文件",
          plan: [
            { step: "扫描文件", status: "completed" },
            { step: "更新代码", status: "inProgress" },
          ],
        },
      },
      {
        kind: "notification",
        envId,
        method: "item/started",
        params: {
          threadId: "thr-1",
          turnId: "turn-1",
          item: {
            id: "cmd-1",
            type: "commandExecution",
            command: "ls -la",
            cwd: "/tmp/demo",
            status: "inProgress",
            commandActions: [{ type: "listFiles", command: "ls -la", path: "/tmp/demo" }],
          },
        },
      },
      {
        kind: "notification",
        envId,
        method: "item/commandExecution/outputDelta",
        params: {
          threadId: "thr-1",
          turnId: "turn-1",
          itemId: "cmd-1",
          delta: "README.md\nsrc/\n",
        },
      },
      {
        kind: "serverRequest",
        envId,
        requestId: 42,
        method: "item/commandExecution/requestApproval",
        params: {
          threadId: "thr-1",
          turnId: "turn-1",
          itemId: "cmd-2",
          command: "cargo test",
          cwd: "/tmp/demo",
        },
      },
      {
        kind: "notification",
        envId,
        method: "serverRequest/resolved",
        params: { threadId: "thr-1", requestId: 42 },
      },
      {
        kind: "notification",
        envId,
        method: "turn/diff/updated",
        params: {
          threadId: "thr-1",
          turnId: "turn-1",
          diff: "diff --git a/src/hello.ts b/src/hello.ts\n--- a/src/hello.ts\n+++ b/src/hello.ts\n@@ -1,1 +1,2 @@\n export const a = 1;\n+export const b = 2;\n",
        },
      },
      {
        kind: "notification",
        envId,
        method: "item/agentMessage/delta",
        params: { threadId: "thr-1", turnId: "turn-1", itemId: "msg-1", delta: "已完成" },
      },
      {
        kind: "notification",
        envId,
        method: "item/agentMessage/delta",
        params: { threadId: "thr-1", turnId: "turn-1", itemId: "msg-1", delta: "全部修改。" },
      },
      {
        kind: "notification",
        envId,
        method: "thread/tokenUsage/updated",
        params: {
          threadId: "thr-1",
          turnId: "turn-1",
          tokenUsage: {
            modelContextWindow: 200000,
            last: { totalTokens: 12000, inputTokens: 10000, cachedInputTokens: 4000, outputTokens: 2000 },
            total: { totalTokens: 12000, inputTokens: 10000, cachedInputTokens: 4000, outputTokens: 2000 },
          },
        },
      },
      {
        kind: "notification",
        envId,
        method: "turn/completed",
        params: { threadId: "thr-1", turn: { id: "turn-1", items: [], status: "completed", durationMs: 2400 } },
      },
      // 未知未来协议事件必须优雅降级不崩溃
      {
        kind: "unknownProtocolEvent",
        envId,
        method: "future/v3/experimentalMetric",
      },
    ];

    let state = createEmptyEnvRuntimeState(envId);
    for (const ev of events) {
      state = reduceAppEvent(state, ev);
    }

    expect(state.connectionState).toBe("connected");
    expect(state.threads).toHaveLength(1);
    expect(state.pendingRequests).toHaveLength(0);
    const turn = state.turnsByThread["thr-1"]?.[0];
    expect(turn?.status).toBe("completed");
    expect(turn?.items.find((i) => i.id === "cmd-1")?.aggregatedOutput).toBe("README.md\nsrc/\n");
    expect(turn?.items.find((i) => i.id === "msg-1")?.text).toBe("已完成全部修改。");
    expect(state.planByThread["thr-1"]?.steps).toHaveLength(2);
    expect(state.tokenUsageByThread["thr-1"]?.modelContextWindow).toBe(200000);
    expect(state.agentModifiedPathsByThread["thr-1"]).toContain("src/hello.ts");
    expect(state.unknownEventCounts["future/v3/experimentalMetric"]).toBe(1);
  });

  it("不同环境事件必须严格隔离，绝不污染其他环境状态", () => {
    const envA = createEmptyEnvRuntimeState("env-company");
    const eventForB: AppEvent = {
      kind: "notification",
      envId: "env-personal",
      method: "thread/started",
      params: {
        thread: {
          id: "personal-thr",
          preview: "个人敏感任务",
          name: null,
          cwd: "/home/devuser/private",
          model: null,
          reasoningEffort: null,
          createdAt: 1,
          updatedAt: 1,
          status: { type: "idle" },
        },
      },
    };
    const nextA = reduceAppEvent(envA, eventForB);
    expect(nextA.threads).toHaveLength(0);
    expect(nextA).toBe(envA);
  });

  it("SSH 断线时应准确保留退出原因并清理悬挂审批请求", () => {
    let state = createEmptyEnvRuntimeState("env-orb");
    state = reduceAppEvent(state, {
      kind: "serverRequest",
      envId: "env-orb",
      requestId: 1,
      method: "item/commandExecution/requestApproval",
      params: { threadId: "t1", command: "ls" },
    });
    expect(state.pendingRequests).toHaveLength(1);

    state = reduceAppEvent(state, {
      kind: "connectionStateChanged",
      envId: "env-orb",
      state: "disconnected",
      detail: "SSH 通道已断开",
      exitEvent: {
        reason: "sshChannelDropped",
        exitCode: 255,
        detail: "SSH 通道已断开（退出码 255）",
        taskMayContinueRemotely: false,
      },
    });

    expect(state.connectionState).toBe("disconnected");
    expect(state.lastExitEvent?.reason).toBe("sshChannelDropped");
    expect(state.lastExitEvent?.taskMayContinueRemotely).toBe(false);
    expect(state.pendingRequests).toHaveLength(0);
  });

  it("流式 reasoning 在正文输出与轮次完成后应自动收口为 completed，不再残留转圈状态", () => {
    let state = createEmptyEnvRuntimeState("env-agy");
    state = reduceAppEvent(state, {
      kind: "notification",
      envId: "env-agy",
      method: "turn/started",
      params: { threadId: "t1", turn: { id: "turn-1", items: [], status: "inProgress" } },
    });
    state = reduceAppEvent(state, {
      kind: "notification",
      envId: "env-agy",
      method: "item/reasoning/summaryTextDelta",
      params: { threadId: "t1", turnId: "turn-1", itemId: "r-1", summaryIndex: 0, delta: "正在思考..." },
    });
    expect(state.turnsByThread["t1"][0].items[0].status).toBe("inProgress");

    // 一旦进入正文回复，旧 reasoning 立即收口
    state = reduceAppEvent(state, {
      kind: "notification",
      envId: "env-agy",
      method: "item/agentMessage/delta",
      params: { threadId: "t1", turnId: "turn-1", itemId: "m-1", delta: "已完成。" },
    });
    expect(state.turnsByThread["t1"][0].items[0].status).toBe("completed");

    // 轮次结束时，所有残留 inProgress item 统一收口
    state = reduceAppEvent(state, {
      kind: "notification",
      envId: "env-agy",
      method: "turn/completed",
      params: { threadId: "t1", turn: { id: "turn-1", items: [], status: "completed" } },
    });
    const allSettled = state.turnsByThread["t1"][0].items.every((it) => it.status !== "inProgress");
    expect(allSettled).toBe(true);
  });
});
