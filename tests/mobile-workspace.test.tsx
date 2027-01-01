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
  vi.spyOn(companionApi, "sendTurn").mockResolvedValue(undefined);
  vi.spyOn(companionApi, "readThread").mockResolvedValue({
    thread: { ...thread, turns: [{id: "turn", status: "completed", items: [
      {id: "bot", type: "agentMessage", text: "已处理"},
    ]}] }, pagination: null,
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
      ] }] }, pagination: null,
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
});
