import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ChatComposer } from "@/features/chat/ChatComposer";
import { createEmptyEnvRuntimeState } from "@/stores/eventReducer";
import { useAppStore } from "@/stores/useAppStore";
import { codexService } from "@/services/codexService";
import type { EnvProfile } from "@/types/codex";

function makeProfile(id: string, agentKind: "codex" | "agy"): EnvProfile {
  return {
    id,
    name: agentKind === "agy" ? "OrbStack AGY" : "OrbStack Codex",
    kind: "ssh",
    agentKind,
    sshHost: "orb-personal",
    sshUser: null,
    sshPort: null,
    codexPath: null,
    defaultCwd: "/home/dev/project",
    useDaemonProxy: false,
    createdAt: 1,
    updatedAt: 1,
  };
}

function setupRunningEnv(agentKind: "codex" | "agy", turnId = "turn-1") {
  const envId = `env-${agentKind}`;
  const threadId = `thread-${agentKind}`;
  const envState = {
    ...createEmptyEnvRuntimeState(envId),
    connectionState: "connected" as const,
    activeThreadId: threadId,
    threads: [
      {
        id: threadId,
        preview: "测试任务",
        name: null,
        cwd: "/home/dev/project",
        model: "gpt-test",
        reasoningEffort: "medium",
        createdAt: 1,
        updatedAt: 1,
        status: { type: "active" },
      },
    ],
    turnsByThread: {
      [threadId]: [{ id: turnId, items: [], status: "inProgress" }],
    },
  };

  useAppStore.setState({
    activeEnvId: envId,
    envProfiles: [makeProfile(envId, agentKind)],
    envStates: { [envId]: envState },
    queuedMessagesByThread: {},
    toastMessage: null,
  });

  return { envId, threadId };
}

describe("运行中追加指令 (steer) 与排队容错", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useAppStore.setState({
      activeEnvId: null,
      envProfiles: [],
      envStates: {},
      queuedMessagesByThread: {},
      toastMessage: null,
    });
  });

  it("AGY 引擎运行中原生支持实时追加（steer）并同时提供排队入口", async () => {
    const { envId, threadId } = setupRunningEnv("agy");
    const steerSpy = vi.spyOn(codexService, "steerTurn").mockResolvedValue({ steered: true });
    const startSpy = vi.spyOn(codexService, "startTurn").mockResolvedValue({});

    render(
      <ChatComposer
        envId={envId}
        profile={makeProfile(envId, "agy")}
        cwd="/home/dev/project"
        disabled={false}
        isRunning
        draft="顺便加个测试"
        models={[]}
        settings={{
          model: null,
          effort: null,
          serviceTier: null,
          approvalPolicy: "default",
          sandboxMode: "default",
        }}
        tokenUsage={null}
        queuedMessages={[]}
        onDraftChange={vi.fn()}
        onSettingsChange={vi.fn()}
        onSend={vi.fn().mockResolvedValue(undefined)}
        onInterrupt={vi.fn().mockResolvedValue(undefined)}
        onRemoveQueued={vi.fn()}
        onSlashAction={vi.fn()}
      />
    );
    expect(screen.getByRole("button", { name: "追加" })).toBeVisible();
    expect(screen.getByRole("button", { name: "排队" })).toBeVisible();

    await useAppStore.getState().sendUserMessage({ text: "顺便加个测试", mode: "auto" });

    expect(steerSpy).toHaveBeenCalledWith(envId, threadId, "turn-1", [
      { type: "text", text: "顺便加个测试", text_elements: [] },
    ]);
    expect(startSpy).not.toHaveBeenCalled();

    // 显式选择排队则进入队列
    await useAppStore.getState().sendUserMessage({ text: "完成后再做这个", mode: "queue" });
    const queued = useAppStore.getState().queuedMessagesByThread[JSON.stringify([envId, threadId])] ?? [];
    expect(queued).toHaveLength(1);
    expect(queued[0].text).toBe("完成后再做这个");
  });

  it("Codex 追加失败且同步后确认旧轮次已结束时，应自动降级为正常 startTurn 发送", async () => {
    const { envId, threadId } = setupRunningEnv("codex", "turn-stale");
    const steerSpy = vi
      .spyOn(codexService, "steerTurn")
      .mockRejectedValueOnce(new Error("no active turn"));
    vi.spyOn(codexService, "readThread").mockResolvedValue({
      thread: {
        id: threadId,
        cwd: "/home/dev/project",
        status: { type: "idle" },
        turns: [{ id: "turn-stale", items: [], status: "completed" }],
      },
    });
    const startSpy = vi.spyOn(codexService, "startTurn").mockResolvedValue({});

    await useAppStore.getState().sendUserMessage({ text: "继续优化", mode: "auto" });

    expect(steerSpy).toHaveBeenCalledWith(envId, threadId, "turn-stale", [
      { type: "text", text: "继续优化", text_elements: [] },
    ]);
    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(startSpy.mock.calls[0][0].threadId).toBe(threadId);
    expect(useAppStore.getState().queuedMessagesByThread[JSON.stringify([envId,threadId])] ?? []).toHaveLength(0);
  });

  it("Codex 轮次仍在执行但 steer 被服务端拒绝时，应自动转入队列保留消息与图片", async () => {
    const { envId,threadId } = setupRunningEnv("codex", "turn-active");
    vi.spyOn(codexService, "steerTurn").mockRejectedValue(new Error("steer rejected"));
    vi.spyOn(codexService, "readThread").mockResolvedValue({
      thread: {
        id: threadId,
        cwd: "/home/dev/project",
        status: { type: "active" },
        turns: [{ id: "turn-active", items: [], status: "inProgress" }],
      },
    });
    const startSpy = vi.spyOn(codexService, "startTurn").mockResolvedValue({});

    await useAppStore.getState().sendUserMessage({
      text: "参考这张图",
      attachments: [
        {
          type: "image",
          path: "inline-1",
          name: "ref.png",
          dataUrl: "data:image/png;base64,iVBORw0KGgo=",
        },
      ],
      mode: "auto",
    });

    expect(startSpy).not.toHaveBeenCalled();
    const queued = useAppStore.getState().queuedMessagesByThread[JSON.stringify([envId,threadId])] ?? [];
    expect(queued).toHaveLength(1);
    expect(queued[0].text).toBe("参考这张图");
    expect(queued[0].attachments).toHaveLength(1);
    expect(useAppStore.getState().toastMessage?.type).toBe("info");
  });
});
