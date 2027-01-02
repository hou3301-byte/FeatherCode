import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractBackgroundTaskInfo,
  TaskLogTailProvider,
  ToolActivityBlock,
} from "@/features/tools/ToolActivityBlock";
import { classifyToolItem } from "@/features/tools/toolAggregator";
import { createEmptyEnvRuntimeState, reduceAppEvent } from "@/stores/eventReducer";
import { collectKnownThreadPaths, resolvePathFromKnownThreadFiles } from "@/utils/pathMatch";
import type { ThreadItem } from "@/types/codex";

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("后台任务实时跟踪与脚本流式输出", () => {
  it("从命令输出解析后台任务 ID、日志路径及运行状态", () => {
    const item: ThreadItem = {
      id: "cmd-bg-1",
      type: "commandExecution",
      command: "bash scripts/package-macos.sh",
      status: "completed",
      aggregatedOutput:
        "Tool is running as a background task with task id: conv-1/task-24\nTask logs are available at: file:///tmp/task-24.log\nLog output:\ncompiling...",
    };
    expect(extractBackgroundTaskInfo(item)).toEqual({
      taskId: "conv-1/task-24",
      logPath: "/tmp/task-24.log",
      running: true,
    });
  });

  it("运行中脚本输出自动展开并支持后台任务 Live Tail 轮询与打开完整日志", async () => {
    vi.useFakeTimers();
    const tailTaskLog = vi
      .fn()
      .mockResolvedValueOnce({
        path: "/tmp/task-24.log",
        content: "step 1: compiling rust\n",
        totalBytes: 24,
        truncated: false,
        modifiedAtMs: 1700000000000,
        exists: true,
      })
      .mockResolvedValueOnce({
        path: "/tmp/task-24.log",
        content: "step 1: compiling rust\nstep 2: bundling dmg\n",
        totalBytes: 48,
        truncated: false,
        modifiedAtMs: 1700000002000,
        exists: true,
      });
    const onOpenFile = vi.fn();

    const item: ThreadItem = {
      id: "cmd-bg-2",
      type: "commandExecution",
      command: "bash scripts/package-macos.sh",
      toolSummary: "打包 macOS DMG",
      status: "completed",
      aggregatedOutput:
        "Tool is running as a background task with task id: conv-1/task-24\nTask logs are available at: file:///tmp/task-24.log\n",
      backgroundTask: {
        taskId: "conv-1/task-24",
        logPath: "/tmp/task-24.log",
        running: true,
      },
    };
    const entry = classifyToolItem(item);

    render(
      <TaskLogTailProvider tailTaskLog={tailTaskLog}>
        <ToolActivityBlock
          groups={[
            {
              id: "g-1",
              category: "command",
              summaryText: "已执行 1 条命令",
              items: [entry],
              hasRunning: false,
              hasFailed: false,
            },
          ]}
          totalCount={1}
          hasRunning={false}
          onOpenFile={onOpenFile}
        />
      </TaskLogTailProvider>
    );

    expect(screen.getByText("打包 macOS DMG")).toBeTruthy();
    expect(screen.getByText("后台运行中")).toBeTruthy();

    await act(async () => {
      await Promise.resolve();
    });
    expect(tailTaskLog).toHaveBeenCalledWith("/tmp/task-24.log");
    expect(screen.getByText(/step 1: compiling rust/)).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(1550);
      await Promise.resolve();
    });
    expect(tailTaskLog).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/step 2: bundling dmg/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "完整日志" }));
    expect(onOpenFile).toHaveBeenCalledWith("/tmp/task-24.log");
  });

  it("eventReducer 合并增量工具更新时保留原命令与后台任务，并在任务完成时自动置为非运行态", () => {
    let state = createEmptyEnvRuntimeState("env-1");
    state = reduceAppEvent(state, {
      kind: "notification",
      envId: "env-1",
      method: "item/started",
      params: {
        threadId: "thr-1",
        turnId: "turn-1",
        item: {
          id: "c-1",
          type: "commandExecution",
          command: "cargo test",
          toolSummary: "运行单元测试",
          status: "inProgress",
        },
      },
    });
    state = reduceAppEvent(state, {
      kind: "notification",
      envId: "env-1",
      method: "item/completed",
      params: {
        threadId: "thr-1",
        turnId: "turn-1",
        item: {
          id: "c-1",
          type: "commandExecution",
          command: "",
          status: "completed",
          aggregatedOutput: "Tool is running as a background task with task id: conv/task-7",
          backgroundTask: { taskId: "conv/task-7", logPath: "/tmp/task-7.log", running: true },
        },
      },
    });
    state = reduceAppEvent(state, {
      kind: "notification",
      envId: "env-1",
      method: "item/completed",
      params: {
        threadId: "thr-1",
        turnId: "turn-1",
        item: {
          id: "c-2",
          type: "commandExecution",
          status: "completed",
          aggregatedOutput: 'Task "conv/task-7" was canceled.',
          backgroundTask: { taskId: "conv/task-7", running: false },
        },
      },
    });

    const first = state.turnsByThread["thr-1"]?.[0]?.items.find((it) => it.id === "c-1");
    expect(first?.command).toBe("cargo test");
    expect(first?.toolSummary).toBe("运行单元测试");
    expect(first?.backgroundTask).toEqual({
      taskId: "conv/task-7",
      logPath: "/tmp/task-7.log",
      running: false,
    });
  });

  it("子代理卡片实时展示角色、步数、时间线与最新汇报，并支持点击打开完整日志", async () => {
    vi.useFakeTimers();
    const inspectSubagent = vi
      .fn()
      .mockResolvedValueOnce({
        found: true,
        conversationId: "sub-42",
        logPath: "/tmp/sub-42.jsonl",
        role: "源码审计专员",
        agentType: "research",
        model: "flash",
        prompt: "检查相对路径解析逻辑",
        status: "running",
        stepCount: 3,
        toolCallCount: 4,
        currentAction: "读取 · App.tsx",
        recentEvents: [
          { kind: "tool", title: "读取 · App.tsx", time: "14:21:02" },
        ],
      })
      .mockResolvedValueOnce({
        found: true,
        conversationId: "sub-42",
        logPath: "/tmp/sub-42.jsonl",
        role: "源码审计专员",
        agentType: "research",
        model: "flash",
        status: "completed",
        stepCount: 5,
        toolCallCount: 6,
        latestOutput: "已定位全部相对路径问题并回报主代理",
        recentEvents: [
          { kind: "tool", title: "读取 · App.tsx", time: "14:21:02" },
          { kind: "message", title: "执行汇报", detail: "已定位全部相对路径问题", time: "14:21:10" },
        ],
      });
    const onOpenFile = vi.fn();

    // 即使历史记录里仍是 commandExecution("Run invoke_subagent") 也能自动识别为子代理实时面板
    const item: ThreadItem = {
      id: "sub-row-1",
      type: "commandExecution",
      command: "Run invoke_subagent",
      status: "completed",
    };
    const entry = classifyToolItem(item);
    entry.subagentIndex = 0;
    expect(entry.category).toBe("subagent");

    render(
      <TaskLogTailProvider inspectSubagent={inspectSubagent}>
        <ToolActivityBlock
          groups={[
            {
              id: "g-sub",
              category: "subagent",
              summaryText: "已调度 1 个子任务",
              items: [entry],
              hasRunning: false,
              hasFailed: false,
            },
          ]}
          totalCount={1}
          hasRunning={false}
          onOpenFile={onOpenFile}
        />
      </TaskLogTailProvider>
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(inspectSubagent).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText(/源码审计专员/).length).toBeGreaterThan(0);
    expect(screen.getByText("运行中 · 第 3 步")).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(1850);
      await Promise.resolve();
    });
    expect(inspectSubagent).toHaveBeenCalledTimes(2);
    expect(screen.getByText("已完成 · 5 步")).toBeTruthy();
    expect(screen.getByText(/已定位全部相对路径问题并回报主代理/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "完整日志" }));
    expect(onOpenFile).toHaveBeenCalledWith("/tmp/sub-42.jsonl");
  });

  it("点击短相对路径或裸文件名时优先命中当前会话已修改的子目录真实路径", () => {
    const known = collectKnownThreadPaths(
      [
        {
          id: "turn-1",
          status: "completed",
          items: [
            {
              id: "fc-1",
              type: "fileChange",
              changes: [
                {
                  path: "/Users/momo/xs/春水/zongwu-yingwang/策划/设定与边界总览.md",
                  kind: { type: "update" },
                  diff: "",
                },
                {
                  path: "/Users/momo/xs/春水/zongwu-yingwang/第二十一章写作包-v1.md",
                  kind: { type: "add" },
                  diff: "",
                },
              ],
            },
          ],
        },
      ],
      []
    );

    expect(
      resolvePathFromKnownThreadFiles("策划/设定与边界总览.md", "/Users/momo/xs/春水", known)
    ).toBe("/Users/momo/xs/春水/zongwu-yingwang/策划/设定与边界总览.md");
    expect(
      resolvePathFromKnownThreadFiles("第二十一章写作包-v1.md", "/Users/momo/xs/春水", known)
    ).toBe("/Users/momo/xs/春水/zongwu-yingwang/第二十一章写作包-v1.md");
  });
});
