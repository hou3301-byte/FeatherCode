import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { useAppStore } from "@/stores/useAppStore";
import { createEmptyEnvRuntimeState, reduceAppEvent } from "@/stores/eventReducer";
import { codexService } from "@/services/codexService";
import {
  extract,
  initFlows,
  instruction,
  makeFlow,
  pump,
  ready,
  restore,
  retry,
  stopWaiting,
  saveFlow,
  setFlowState,
  step,
  supply,
  useFlows,
  validate,
  type Flow,
  type Step,
} from "@/features/overview/flows";
import {
  cancelHandoff,
  handoffKey,
  launchWeb,
  updateReceived,
  useWebHandoffs,
} from "@/features/overview/webHandoff";
import type { EnvProfile, TurnRecord } from "@/types/codex";

const profiles = [
  { id: "a", agentKind: "agy" },
  { id: "b", agentKind: "codex" },
] as EnvProfile[];
const a = step("a", "/p", "甲", "{{输入}}");
const b = step("b", "/q", "乙", "复核\n{{1}}");
const get = () => useFlows.getState().list[0];
const status = (i: number) => get().results[i]?.state;
function setupServices() {
  let turn = 0,
    thread = 0;
  vi.spyOn(codexService, "startThread").mockImplementation(async () => ({ thread: { id: "th" + ++thread } }));
  return vi.spyOn(codexService, "startTurn").mockImplementation(async () => ({ turn: { id: "t" + ++turn } }));
}
beforeEach(async () => {
  useFlows.setState({ list: [], error: "" });
  useAppStore.setState({
    envProfiles: profiles,
    envStates: Object.fromEntries(
      profiles.map((p) => [p.id, { ...createEmptyEnvRuntimeState(p.id), connectionState: "connected" }]),
    ),
  });
  await initFlows();
});
afterEach(() => {
  vi.restoreAllMocks();
});
async function start(...steps: Step[]) {
  const f = makeFlow({ title: "新任务", steps, input: "保留原文\n{{1}}" });
  await saveFlow(f);
  await setFlowState(f.id, "active");
  return f.id;
}
function deliver(i: number, text: string, state = "completed") {
  const f = get(),
    r = f.results[i],
    env = f.steps[i].env;
  useAppStore.setState((s) => {
    const source = s.envStates[env];
    const t: TurnRecord = { id: r.turn!, status: state, items: [{ type: "agentMessage", id: "x", text }] };
    return {
      envStates: {
        ...s.envStates,
        [env]: { ...source, turnsByThread: { ...source.turnsByThread, [r.thread!]: [t] } },
      },
    };
  });
}
it("网页节点等待用户交接，原始文本不递归替换，最后一步复用首步会话", async () => {
  const send = setupServices();
  const id = await start(a, step("web", "", "外部", "{{1}}"), { ...a, prompt: "{{2}}", reuse: 0 });
  await waitFor(() => expect(status(0)).toBe("running"));
  expect(send.mock.calls[0][0].input).toEqual([{ type: "text", text: "保留原文\n{{1}}" }]);
  deliver(0, "写作包\n{{输入}}");
  await waitFor(() => expect(status(1)).toBe("waiting"));
  expect(instruction(get(), 1)).toBe("写作包\n{{输入}}");
  expect(send).toHaveBeenCalledTimes(1);
  await supply(id, 1, "正文");
  await waitFor(() => expect(status(2)).toBe("running"));
  expect(send.mock.calls[1][0]).toMatchObject({
    threadId: "th1",
    envId: "a",
    input: [{ type: "text", text: "正文" }],
  });
  deliver(2, "意见");
  await waitFor(() => expect(get().state).toBe("review"));
  expect(codexService.startThread).toHaveBeenCalledTimes(1);
});
it("并行分支全部交付后再汇总，同一事件多次触发也只调度一次", async () => {
  const send = setupServices();
  const id = await start(a, { ...b, parallel: true, prompt: "{{输入}}" }, { ...a, prompt: "{{1}}+{{2}}" });
  await waitFor(() => expect(status(1)).toBe("running"));
  deliver(1, "乙");
  await waitFor(() => expect(status(1)).toBe("done"));
  expect(send).toHaveBeenCalledTimes(2);
  deliver(0, "甲");
  pump(id);
  pump(id);
  await waitFor(() => expect(status(2)).toBe("running"));
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls[2][0].input).toEqual([{ type: "text", text: "甲+乙" }]);
});
it("手动暂停阻止后续调用，失败只在指定重试后继续", async () => {
  const send = setupServices();
  const id = await start(a, b);
  await waitFor(() => expect(status(0)).toBe("running"));
  await setFlowState(id, "paused");
  deliver(0, "甲");
  await waitFor(() => expect(status(0)).toBe("done"));
  expect(send).toHaveBeenCalledTimes(1);
  await setFlowState(id, "active");
  await waitFor(() => expect(status(1)).toBe("running"));
  deliver(1, "不能交接", "failed");
  await waitFor(() => expect(get().state).toBe("paused"));
  expect(get().results[1].output).toBeUndefined();
  await retry(get(), 1);
  await waitFor(() => expect(status(1)).toBe("running"));
  expect(send).toHaveBeenCalledTimes(3);
});
it("文件作为交付，人工确认可编辑，不转发工具输出", async () => {
  const send = setupServices();
  vi.spyOn(codexService, "workflowOutput").mockResolvedValue("初稿");
  const id = await start({ ...a, file: "draft.md", review: true }, b);
  await waitFor(() => expect(status(0)).toBe("running"));
  deliver(0, "已经写到文件");
  await waitFor(() => expect(status(0)).toBe("waiting"));
  expect(get().results[0].output).toBe("初稿");
  await supply(id, 0, "修订版");
  await waitFor(() => expect(status(1)).toBe("running"));
  expect(send.mock.calls[1][0].input).toEqual([{ type: "text", text: "复核\n修订版" }]);
});
it("禁止依赖同组或未来步骤、目录越界与跨工作账号交付", () => {
  const spec = (...steps: Step[]) => ({ steps, title: "测试", input: "" });
  expect(validate(spec(a, b), profiles)).toBe("");
  expect(validate(spec(a, { ...b, parallel: true }), profiles)).toContain("引用");
  expect(validate(spec(a, { ...b, prompt: "{{2}}" }), profiles)).toContain("引用");
  for (const file of ["../foo.md", "~/.codex/auth.json", "auth.json", "/x.txt", ".env"])
    expect(validate(spec({ ...a, file }), profiles)).toBeTruthy();
  expect(validate(spec(a, b), [{ ...profiles[0], options: { work: true } }, profiles[1]])).toContain(
    "工作账号",
  );
  expect(() =>
    extract({
      id: "t",
      status: "completed",
      items: [{ id: "1", type: "agentMessage", text: "过程", phase: "commentary" }],
    }),
  ).toThrow();
});
it("重启后挂起，不重发状态未知的指令", () => {
  const f: Flow = makeFlow({ title: "x", steps: [a, b], input: "" }, "active");
  f.results[0] = { state: "sending", start: 1 };
  expect(restore(f).results[0].state).toBe("error");
  expect(ready(restore(f))).toEqual([]);
});

it("中断后可以放弃等待，迟到的回复不触发下游或重复提交", async () => {
  const send = setupServices();
  const id = await start(a, b);
  await waitFor(() => expect(status(0)).toBe("running"));
  await setFlowState(id, "paused");
  await stopWaiting(get(), 0);
  deliver(0, "迟到的回复");
  expect(status(0)).toBe("error");
  expect(get().state).toBe("paused");
  expect(send).toHaveBeenCalledTimes(1);
});

it("AGY 流式回复早于提交回执时也能合并正文并且只交接一次", async () => {
  const send = setupServices();
  send.mockImplementationOnce(async ({ envId, threadId }) => {
    const emit = (method: string, params: Record<string, unknown>) => {
      useAppStore.setState(({ envStates }) => ({
        envStates: {
          ...envStates,
          [envId]: reduceAppEvent(envStates[envId], {
            kind: "notification",
            envId,
            method,
            params: { threadId, ...params },
          }),
        },
      }));
    };
    emit("turn/started", { turn: { id: "early", items: [], status: "inProgress" } });
    for (const delta of ["完整", "交付"]) {
      emit("item/agentMessage/delta", { turnId: "early", itemId: "msg", delta });
    }
    emit("turn/completed", { turn: { id: "early", status: "completed" } });
    return { turn: { id: "early" } };
  });
  await start(a, b);
  await waitFor(() => expect(status(1)).toBe("running"));
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0].input).toEqual([{ type: "text", text: "复核\n完整交付" }]);
});

it("扩展回传只填入预览，确认后仅交付最终编辑结果", async () => {
  const send = setupServices();
  const id = await start(step("web", "", "网页", "{{输入}}"), { ...a, prompt: "{{1}}" });
  await waitFor(() => expect(status(0)).toBe("waiting"));
  const key = handoffKey(id, 0);
  const begin = vi
    .spyOn(codexService, "beginWebHandoff")
    .mockImplementation(async (_, browser, prompt, progress) => {
      expect(browser).toBe("edge");
      expect(prompt).toBe("保留原文\n{{1}}");
      progress("filled");
      return { text: "选中文字", direct: false };
    });
  await launchWeb(get(), 0, "edge");
  await launchWeb(get(), 0, "edge");
  expect(begin).toHaveBeenCalledTimes(1);
  expect(useWebHandoffs.getState().entries[key].text).toBe("选中文字");
  expect(send).not.toHaveBeenCalled();
  updateReceived(key, "编辑后");
  await supply(id, 0, useWebHandoffs.getState().entries[key].text!);
  await waitFor(() => expect(status(1)).toBe("running"));
  expect(send.mock.calls[0][0].input).toEqual([{ type: "text", text: "编辑后" }]);
  expect(useWebHandoffs.getState().entries[key]).toBeUndefined();
});

it("并行网页步骤按标签页隔离，取消重开后丢弃旧回传", async () => {
  const web = step("web", "", "网页", "{{输入}}");
  const id = await start(web, { ...web, parallel: true });
  await waitFor(() => expect(status(1)).toBe("waiting"));
  const returns: Array<(value: { text: string; direct: boolean }) => void> = [];
  vi.spyOn(codexService, "beginWebHandoff").mockImplementation(() => new Promise((res) => returns.push(res)));
  const cancel = vi.spyOn(codexService, "cancelWebHandoff").mockResolvedValue();
  const k = handoffKey(id, 0);
  const old = launchWeb(get(), 0, "chrome");
  const other = launchWeb(get(), 1, "edge");
  cancelHandoff(k);
  const fresh = launchWeb(get(), 0, "chrome");
  returns[2]({ text: "新回复", direct: false });
  returns[1]({ text: "另一标签", direct: false });
  returns[0]({ text: "过期", direct: true });
  await Promise.all([old, other, fresh]);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(useWebHandoffs.getState().entries[k].text).toBe("新回复");
  expect(useWebHandoffs.getState().entries[handoffKey(id, 1)].text).toBe("另一标签");
  cancelHandoff(k);
  cancelHandoff(handoffKey(id, 1));
});

it("点网页回复按钮直接交给下一步，无需二次确认", async () => {
  const send = setupServices();
  const id = await start(step("web", "", "网页", "{{输入}}"), b);
  await waitFor(() => expect(status(0)).toBe("waiting"));
  vi.spyOn(codexService, "beginWebHandoff").mockResolvedValue({ direct: true, text: "整条回复" });
  const f = get();
  await Promise.all([launchWeb(f, 0, "chrome"), launchWeb(f, 0, "chrome")]);
  await waitFor(() => expect(status(1)).toBe("running"));
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].input).toEqual([{ type: "text", text: "复核\n整条回复" }]);
  expect(useWebHandoffs.getState().entries[handoffKey(id, 0)]).toBeUndefined();
});
it("暂停期间的直接交回只填入预览", async () => {
  const send = setupServices();
  const id = await start(step("web", "", "网页", "{{输入}}"), b);
  await waitFor(() => expect(status(0)).toBe("waiting"));
  vi.spyOn(codexService, "beginWebHandoff").mockImplementation(async () => {
    await setFlowState(id, "paused");
    return { direct: true, text: "暂停" };
  });
  await launchWeb(get(), 0, "edge");
  const key = handoffKey(id, 0);
  expect(useWebHandoffs.getState().entries[key].text).toBe("暂停");
  expect(send).not.toHaveBeenCalled();
  cancelHandoff(key);
});
