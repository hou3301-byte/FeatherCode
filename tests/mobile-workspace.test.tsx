import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileApp } from "@/mobile/MobileApp";
import { companionApi, type MobileBootstrapResponse } from "@/mobile/api";
import { activityTime, reconcileThreads } from "@/mobile/threadList";
import type { AppEvent, ThreadSummary } from "@/types/codex";

const thread: ThreadSummary = {
  id: "fresh", name: null, cwd: "/tmp/demo", preview: "", model: null, reasoningEffort: null,
  createdAt: 100, updatedAt: 100, status: "idle", turns: [],
};
const previous = { ...thread, cwd: "/tmp/other", id: "previous", preview: "旧会话", updatedAt: 200 };
const projects = ["other", "demo"].map((name) => ({
  id: name, path: "/tmp/" + name, name, pinned: false, envId: "local", lastOpenedAt: 123,
}));
const models = [
  { id: "a", displayName: "Model A", isDefault: true, defaultReasoningEffort: "low",
    supportedReasoningEfforts: [{reasoningEffort: "low"}] },
  { id: "b", displayName: "Model B", defaultReasoningEffort: "medium",
    supportedReasoningEfforts: [{reasoningEffort: "medium"}, {reasoningEffort: "high"}] },
  { id: "no-depth", displayName: "No depth", supportedReasoningEfforts: [] },
  { id: "hidden", displayName: "Unavailable", hidden: true },
];
let emit: (event: AppEvent) => void;
const button = (name: string) => screen.getByRole("button", { name });
async function openApp() {
  render(<MobileApp />);
  return screen.findByRole("textbox");
}
beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
  vi.spyOn(companionApi, "checkMe").mockResolvedValue(true);
  vi.spyOn(companionApi, "openDirectWebSocket").mockImplementation((cb) => {
    emit = cb;
    return { close: vi.fn() } as unknown as WebSocket;
  });
  vi.spyOn(companionApi, "bootstrap").mockResolvedValue({
    profiles: [{ id: "local", agentKind: "codex", name: "Mac" }],
    snapshots: { local: { state: "connected", models, capabilities: {} } },
    projectsByEnv: { local: projects }, pendingApprovals: [], supportsProjectManagement: true, supportsThreadMove: true,
  } as unknown as MobileBootstrapResponse);
  vi.spyOn(companionApi, "listThreads").mockResolvedValue([previous]);
  vi.spyOn(companionApi, "startThread").mockResolvedValue(thread);
  vi.spyOn(companionApi, "sendTurn").mockResolvedValue({});
  vi.spyOn(companionApi, "readThread").mockResolvedValue({
    thread: { ...thread, turns: [{id: "turn", status: "completed", items: [
      {id: "bot", type: "agentMessage", text: "已处理"},
    ]}] }, pagination: null, queuedMessages: [],
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("手机新会话与项目管理", () => {
  it("选目录和模型后首条消息才建会话，列表延迟时仍显示新会话并将项目提到首位", async () => {
    const input = await openApp();
    fireEvent.change(input, { target: { value: "优化启动速度" } });
    fireEvent.click(button("选择项目或目录"));
    fireEvent.click(screen.getByText("/tmp/demo"));
    expect(companionApi.startThread).not.toHaveBeenCalled();
    expect(input).toHaveValue("优化启动速度");
    fireEvent.change(screen.getByLabelText("选择模型"), {target:{value:"b"}});
    expect(screen.getByLabelText("选择思考深度")).toHaveValue("medium");
    fireEvent.change(screen.getByLabelText("选择思考深度"), {target:{value:"high"}});
    fireEvent.click(button("发送"));
    await screen.findByText("已处理");
    expect(companionApi.startThread).toHaveBeenCalledWith("local", "/tmp/demo", "b");
    expect(companionApi.sendTurn).toHaveBeenCalledWith("local", "fresh", expect.objectContaining({
      text: "优化启动速度", cwd: "/tmp/demo", model: "b", effort: "high",
    }));
    expect(screen.getByLabelText("选择思考深度")).toHaveValue("high");
    const before = vi.mocked(companionApi.listThreads).mock.calls.length;
    await act(async () => emit({
      kind: "notification", envId: "local", method: "turn/completed", params: { threadId: "fresh" },
    }));
    expect(vi.mocked(companionApi.listThreads).mock.calls.length).toBeGreaterThan(before);
    fireEvent.click(button("打开项目与会话菜单"));
    await screen.findByText("旧会话");
    const newRow = screen.getByText("优化启动速度", { selector: "span.min-w-0" });
    expect(newRow.compareDocumentPosition(screen.getByText("旧会话")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("demo").compareDocumentPosition(screen.getByText("other")) &
      Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("退出时取消尚未执行的会话刷新", async () => {
    const view = render(<MobileApp />);
    await screen.findByRole("textbox");
    fireEvent.click(button("打开项目与会话菜单"));
    fireEvent.click(await screen.findByText("旧会话"));
    await screen.findByText("已处理");
    vi.useFakeTimers();
    try {
      await act(async () => emit({
        kind: "notification", envId: "local", method: "turn/completed", params: { threadId: previous.id },
      }));
      view.unmount();
      await vi.advanceTimersByTimeAsync(1000);
      expect(companionApi.readThread).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("移动后旧详情和时间戳相同的缓存不会把项目改回去", async () => {
    const read = vi.mocked(companionApi.readThread).mockResolvedValue({
      thread: { ...previous, turns: [{ id: "done", status: "completed", items: [
        { id: "msg", type: "agentMessage", text: "历史内容" },
      ] }] }, pagination: null, queuedMessages: [],
    });
    await openApp();
    fireEvent.click(button("打开项目与会话菜单"));
    fireEvent.click(await screen.findByText("旧会话"));
    await screen.findByText("历史内容");
    vi.mocked(companionApi.listThreads).mockResolvedValue([{ ...previous, cwd: thread.cwd }]);
    await act(async () => emit({
      kind: "notification", envId: "local", method: "feathercode/threadProjectChanged",
      params: { threadId: previous.id, cwd: thread.cwd },
    }));
    fireEvent.click(button("打开项目与会话菜单"));
    fireEvent.click(await screen.findByText("旧会话", { selector: "span.min-w-0" }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    fireEvent.change(screen.getByRole("textbox"), {target:{value:"继续"}});
    fireEvent.click(button("发送"));
    await waitFor(() => expect(companionApi.sendTurn).toHaveBeenCalledWith("local", previous.id,
      expect.objectContaining({ cwd: thread.cwd })));
  });

  it("通过手机侧栏选择目标项目并确认，沿用原会话 ID", async () => {
    const move = vi.spyOn(companionApi, "moveThreadProject").mockResolvedValue(undefined);
    const proto = HTMLDialogElement.prototype;
    const previousShow = Object.getOwnPropertyDescriptor(proto, "showModal");
    Object.defineProperty(proto, "showModal", { configurable: true, value(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    } });
    await openApp();
    fireEvent.click(button("打开项目与会话菜单"));
    fireEvent.click(await screen.findByRole("button", { name: "移动会话「旧会话」" }));
    expect(button("确认移动")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("目标项目"), {target:{value:thread.cwd}});
    expect(move).not.toHaveBeenCalled();
    fireEvent.click(button("确认移动"));
    await waitFor(() => expect(move).toHaveBeenCalledWith("local", previous.id, thread.cwd));
    expect(companionApi.startThread).not.toHaveBeenCalled();
    if (previousShow) Object.defineProperty(proto, "showModal", previousShow);
    else Reflect.deleteProperty(proto, "showModal");
  });

  it("只显示可用模型，不发送不支持的思考深度", async () => {
    const input = await openApp();
    expect(screen.queryByText("Unavailable")).toBeNull();
    fireEvent.change(screen.getByLabelText("选择模型"), {target:{value:"no-depth"}});
    expect(screen.queryByLabelText("选择思考深度")).toBeNull();
    fireEvent.change(input, { target: { value: "继续" } });
    fireEvent.click(button("发送"));
    await waitFor(() => expect(companionApi.sendTurn).toHaveBeenCalled());
    expect(vi.mocked(companionApi.sendTurn).mock.calls[0][2].effort).toBeUndefined();
  });

  it("浏览父目录并新建项目，失败时保持输入，成功后使用新路径", async () => {
    const read = vi.spyOn(companionApi, "readFile").mockResolvedValue({
      path: "/tmp", fileKind: "directory", entries: [], sizeBytes: 0, truncated: false,
      content: "", dataBase64: null, mimeType: "inode/directory",
    });
    const save = vi.spyOn(companionApi, "saveProject")
      .mockRejectedValueOnce(new Error("同名目录已存在"))
      .mockResolvedValue({ ...projects[0], path: "/tmp/新项目", name: "新项目" });
    const input = await openApp();
    fireEvent.click(button("选择项目或目录"));
    fireEvent.click(button("新建项目"));
    fireEvent.click(button("上一级目录"));
    await waitFor(() => expect(read).toHaveBeenCalledWith("local", "/tmp", "/tmp/"));
    await screen.findByText("没有子目录");
    const name = screen.getByLabelText("项目名称");
    fireEvent.change(name, {target:{value:"../越界"}});
    expect(button("创建并使用")).toBeDisabled();
    fireEvent.change(name, {target:{value:"新项目"}});
    fireEvent.click(button("创建并使用"));
    await screen.findByRole("alert");
    expect(name).toHaveValue("新项目");
    fireEvent.click(button("创建并使用"));
    await screen.findByTitle("/tmp/新项目");
    expect(save).toHaveBeenCalledWith("local", "/tmp", "新项目");
    fireEvent.change(input, {target:{value:"开始"}});
    fireEvent.click(button("发送"));
    await waitFor(() => expect(companionApi.startThread).toHaveBeenCalledWith("local", "/tmp/新项目", "a"));
  });

  it("同秒活动、过期列表、服务端标题和预览按时间合并", () => {
    const now = 1800000000500;
    const local = {...thread, updatedAt:now, preview:"手机标题"};
    const incoming = {...thread, updatedAt: Math.floor(now / 1000), name:"服务端标题"};
    expect(activityTime(now)).toBeGreaterThan(activityTime(incoming.updatedAt));
    expect(reconcileThreads([local], [incoming], now)).toEqual([
      expect.objectContaining({updatedAt:now, preview:"手机标题", name:"服务端标题"}),
    ]);
    expect(reconcileThreads([local], [], now + 310000)).toEqual([]);
  });

  it("AGY 执行中在手机端同时支持实时追加（steer）与排队，且能即时同步跨端追加消息", async () => {
    vi.mocked(companionApi.bootstrap).mockResolvedValue({
      profiles: [{ id: "agy", agentKind: "agy", name: "本地 AGY" }],
      snapshots: { agy: { state: "connected", models, capabilities: {} } },
      projectsByEnv: { agy: projects },
      pendingApprovals: [],
      queuedByThread: {},
      supportsProjectManagement: true,
      supportsThreadMove: true,
      supportsThreadQueue: true,
      supportsThreadControl: true,
    } as unknown as MobileBootstrapResponse);
    const runningThread: ThreadSummary = {
      ...previous,
      id: "agy-run-1",
      status: { type: "active" },
      turns: [{ id: "t-live", status: "inProgress", items: [] }],
    };
    vi.mocked(companionApi.listThreads).mockResolvedValue([runningThread]);
    vi.mocked(companionApi.readThread).mockResolvedValue({
      thread: runningThread,
      pagination: null,
      queuedMessages: [],
    });
    const sendSpy = vi
      .mocked(companionApi.sendTurn)
      .mockResolvedValueOnce({ steered: true })
      .mockResolvedValueOnce({
        queued: true,
        reason: "queued",
        queue: [{ id: "q-1", text: "完成后打包", imageCount: 0, createdAt: 1000 }],
      });
    const removeSpy = vi
      .spyOn(companionApi, "removeQueuedTurn")
      .mockResolvedValue({ ok: true, queue: [] });

    const input = await openApp();
    fireEvent.click(button("打开项目与会话菜单"));
    fireEvent.click(await screen.findByText("旧会话"));
    await screen.findByRole("button", { name: "停止当前任务" });

    // 1. AGY 运行中默认点击「追加」实时改变执行行为
    fireEvent.change(input, { target: { value: "不要重启本地 app" } });
    fireEvent.click(button("追加"));

    await waitFor(() =>
      expect(sendSpy).toHaveBeenCalledWith(
        "agy",
        "agy-run-1",
        expect.objectContaining({ text: "不要重启本地 app", mode: "auto" })
      )
    );

    // 模拟 Mac/后端广播实时追加的用户消息气泡，iOS 应立刻可见
    await act(async () =>
      emit({
        kind: "notification",
        envId: "agy",
        method: "item/completed",
        params: {
          threadId: "agy-run-1",
          turnId: "t-live",
          item: {
            id: "u-t-live-g2",
            type: "userMessage",
            content: [{ type: "text", text: "不要重启本地 app" }],
          },
        },
      })
    );
    await screen.findByText("不要重启本地 app");

    // 2. 点击「排队」进入宿主队列并支持移除
    fireEvent.change(input, { target: { value: "完成后打包" } });
    fireEvent.click(button("排队等待本轮完成"));
    await waitFor(() =>
      expect(sendSpy).toHaveBeenLastCalledWith(
        "agy",
        "agy-run-1",
        expect.objectContaining({ text: "完成后打包", mode: "queue" })
      )
    );
    await screen.findByText("待发送 · 1 条");

    fireEvent.click(button("移除排队消息"));
    await waitFor(() => expect(removeSpy).toHaveBeenCalledWith("agy", "agy-run-1", "q-1"));
    await waitFor(() => expect(screen.queryByText("待发送 · 1 条")).toBeNull());
  });

  it("Codex 执行中同时提供追加与排队按钮，并响应服务端队列实时同步事件", async () => {
    const runningCodex: ThreadSummary = {
      ...previous,
      id: "codex-run-1",
      status: { type: "active" },
      turns: [{ id: "turn-9", status: "inProgress", items: [] }],
    };
    vi.mocked(companionApi.listThreads).mockResolvedValue([runningCodex]);
    vi.mocked(companionApi.readThread).mockResolvedValue({
      thread: runningCodex,
      pagination: null,
      queuedMessages: [],
    });
    const sendSpy = vi.mocked(companionApi.sendTurn).mockResolvedValue({
      queued: true,
      reason: "queued",
      queue: [{ id: "q-c1", text: "完成后补测试", imageCount: 0, createdAt: 2000 }],
    });

    const input = await openApp();
    fireEvent.click(button("打开项目与会话菜单"));
    fireEvent.click(await screen.findByText("旧会话"));
    await screen.findByRole("button", { name: "停止当前任务" });

    fireEvent.change(input, { target: { value: "完成后补测试" } });
    expect(button("追加")).toBeInTheDocument();
    fireEvent.click(button("排队等待本轮完成"));

    await waitFor(() =>
      expect(sendSpy).toHaveBeenCalledWith(
        "local",
        "codex-run-1",
        expect.objectContaining({ text: "完成后补测试", mode: "queue" })
      )
    );
    await screen.findByText("待发送 · 1 条");

    // 模拟 Mac 宿主自动出队广播空队列
    await act(async () =>
      emit({
        kind: "notification",
        envId: "local",
        method: "feathercode/threadQueueChanged",
        params: { threadId: "codex-run-1", queue: [] },
      })
    );
    await waitFor(() => expect(screen.queryByText("待发送 · 1 条")).toBeNull());
  });
});
