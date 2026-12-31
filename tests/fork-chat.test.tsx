import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MessageList } from "@/features/chat/MessageList";
import { useThreadDraft } from "@/hooks/useThreadDraft";
import { MobileChatStream } from "@/mobile/MobileChatStream";
import { CompanionApiClient } from "@/mobile/api";
import { codexService } from "@/services/codexService";
import { createEmptyEnvRuntimeState } from "@/stores/eventReducer";
import { useAppStore } from "@/stores/useAppStore";
import type { EnvProfile, ThreadSummary, TurnRecord } from "@/types/codex";

const profile: EnvProfile = {
  id: "local", name: "Mac", agentKind: "codex", kind: "local", defaultCwd: "/tmp",
  sshHost: null, sshUser: null, sshPort: null, codexPath: null, useDaemonProxy: false,
  createdAt: 1, updatedAt: 1,
};
const turns: TurnRecord[] = ["first", "second"].map((id) => ({
  id, status: "completed",
  items: [
    { id: id + "-user", type: "userMessage", content: [{ type: "text", text: id }] },
    { id: id + "-out", type: "agentMessage", text: "答复 " + id },
  ],
}));
const original: ThreadSummary = {
  id: "original", name: "原会话", cwd: "/tmp/project", preview: "first", model: null,
  reasoningEffort: null, createdAt: 1, updatedAt: 2, status: "idle", turns,
};
const branch = { ...original, id: "branch", turns: turns.slice(0, 1) };

function initStore() {
  const env = createEmptyEnvRuntimeState(profile.id);
  env.activeThreadId = original.id;
  env.connectionState = "connected";
  env.threads = [original];
  env.turnsByThread[original.id] = turns;
  useAppStore.setState({ envProfiles: [profile], activeEnvId: profile.id, envStates: { local: env } });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAppStore.setState(useAppStore.getInitialState(), true);
});

describe("桌面项目归属", () => {
  it("打开另一个项目的会话后全局新建继承当前目录，首条消息前切换项目不会创建空会话", async () => {
    initStore();
    useAppStore.setState({ selectedProjectPathByEnv: { local: "/old" } });
    const store = useAppStore.getState();
    const start = vi.spyOn(codexService, "startThread").mockImplementation(async ({cwd}) => ({
      thread: { ...branch, cwd, turns: [] },
    }));
    const send = vi.spyOn(codexService, "startTurn").mockResolvedValue({});
    await store.selectThread("local", original.id);
    expect(useAppStore.getState().selectedProjectPathByEnv.local).toBe(original.cwd);
    store.beginNewThread("local");
    expect(useAppStore.getState().selectedProjectPathByEnv.local).toBe(original.cwd);
    expect(useAppStore.getState().envStates.local.activeThreadId).toBeNull();
    store.beginNewThread("local", "/selected");
    expect(start).not.toHaveBeenCalled();
    store.updateThreadSettings("local", null, {approvalPolicy:"never"});
    await store.sendUserMessage({text:"first"});
    expect(start).toHaveBeenCalledWith(expect.objectContaining({cwd:"/selected"}));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({threadId:branch.id, cwd:"/selected",approvalPolicy:"never"}));
    expect(store.getThreadSettings("local", null).approvalPolicy).toBe("default");
  });

  it("移动保留历史和草稿，列表刷新旧响应不能回滚新目录", async () => {
    initStore();
    const store = useAppStore.getState();
    await store.saveThreadDraft("local", original.id, "保留我");
    let finish!: () => void;
    vi.spyOn(codexService, "listThreads").mockImplementation(() => new Promise((resolve) => {
      finish = () => resolve({ data: [original] });
    }));
    const loading = store.refreshThreads("local");
    const move = vi.spyOn(codexService, "moveThreadProject").mockResolvedValue(undefined);
    await store.moveThreadProject("local", original.id, "/new");
    finish();
    await loading;
    const current = useAppStore.getState();
    expect(move).toHaveBeenCalledWith("local", original.id, "/new");
    expect(current.envStates.local.threads[0].cwd).toBe("/new");
    expect(current.selectedProjectPathByEnv.local).toBe("/new");
    expect(current.envStates.local.turnsByThread.original).toEqual(turns);
    expect(current.threadMetaByEnv.local.original.draft).toBe("保留我");
  });
});

describe("分支到新聊天", () => {
  it("桌面从首轮创建分支，保留原会话和草稿，不发消息", async () => {
    initStore();
    const store = useAppStore.getState();
    await store.saveThreadDraft(profile.id, original.id, "待发送");
    const fork = vi.spyOn(codexService, "forkThread").mockResolvedValue({ thread: branch });
    const start = vi.spyOn(codexService, "startTurn");
    render(
      <MessageList
        profile={profile} turns={turns} connectionState="connected" connectionDetail={null}
        lastExitEvent={null} activePlan={null} compactedAt={null} cwd={original.cwd}
        onReconnect={vi.fn()} onOpenSettings={vi.fn()} onOpenDiff={vi.fn()} onOpenFile={vi.fn()}
        onForkTurn={(turnId) => store.forkFromTurn(profile.id, original.id, turnId)}
      />
    );
    const buttons = screen.getAllByRole("button", { name: "分支到新聊天" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0]);
    expect(buttons[0]).toBeDisabled();
    await waitFor(() => expect(useAppStore.getState().envStates.local.activeThreadId).toBe(branch.id));
    expect(fork).toHaveBeenCalledWith(expect.objectContaining({
      envId: "local", threadId: "original", cwd: "/tmp/project", lastTurnId: "first",
    }));
    const state = useAppStore.getState();
    expect(state.envStates.local.turnsByThread.original).toEqual(turns);
    expect(state.envStates.local.turnsByThread.branch).toEqual([turns[0]]);
    expect(state.threadMetaByEnv.local.original.draft).toBe("待发送");
    expect(start).not.toHaveBeenCalled();
  });

  it("服务端忽略轮次时不切换到包含更多上下文的会话", async () => {
    initStore();
    vi.spyOn(codexService, "forkThread").mockResolvedValue({ thread: { ...branch, turns } });
    await useAppStore.getState().forkFromTurn("local", "original", "first");
    expect(useAppStore.getState().envStates.local.activeThreadId).toBe(original.id);
    expect(useAppStore.getState().envStates.local.turnsByThread.branch).toBeUndefined();
  });

  it("分支请求返回前切换环境，不抢回焦点", async () => {
    initStore();
    vi.spyOn(codexService, "forkThread").mockResolvedValue({ thread: branch });
    const pending = useAppStore.getState().forkFromTurn("local", "original", "first");
    useAppStore.setState({ activeEnvId: "another" });
    await pending;
    expect(useAppStore.getState().activeEnvId).toBe("another");
    expect(useAppStore.getState().envStates.local.activeThreadId).toBe(original.id);
  });

  it("移动端 Codex 可选历史轮次，AGY 仅显示最新轮次，运行中禁止整段分支", async () => {
    const onForkTurn = vi.fn().mockResolvedValue(undefined);
    const props = {
      turns, threadId: "original", streamingDelta: "",
      onOpenDiffSheet: vi.fn(), onOpenFile: vi.fn(), onForkTurn,
    };
    const view = render(<MobileChatStream {...props} agentKind="codex" />);
    const query = { name: "分支到新聊天" };
    expect(screen.getAllByRole("button", query)).toHaveLength(2);
    view.rerender(<MobileChatStream {...props} agentKind="agy" />);
    await act(async () => fireEvent.click(screen.getByRole("button", query)));
    expect(onForkTurn).toHaveBeenCalledWith("second");
    view.rerender(<MobileChatStream {...props} agentKind="agy" streamingDelta="执行中" />);
    expect(screen.queryByRole("button", query)).toBeNull();
  });

  it("移动端请求传递截止轮次，保留旧侧边追问的整段分支语义", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => ({
      ok: true, json: async () => ({ thread: branch }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const api = new CompanionApiClient();
    await api.forkThread("local", original.id, original.cwd, "first");
    await api.forkThread("local", original.id, original.cwd);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/envs/local/threads/original/fork");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ cwd: original.cwd, lastTurnId: "first" });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ cwd: original.cwd });
  });

  it("输入内容在原对话、分支及其他环境之间互相隔离", () => {
    const { result, rerender } = renderHook((key) => useThreadDraft<string>(key, ""), {
      initialProps: "local:original",
    });
    act(() => result.current[1]("未发送的文字"));
    rerender("local:branch");
    expect(result.current[0]).toBe("");
    rerender("remote:original");
    expect(result.current[0]).toBe("");
    rerender("local:original");
    expect(result.current[0]).toBe("未发送的文字");
  });
});
