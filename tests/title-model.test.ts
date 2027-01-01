import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { titleModel } from "@/services/titleModel";
import { codexService } from "@/services/codexService";
import { useAppStore } from "@/stores/useAppStore";
import { createEmptyEnvRuntimeState } from "@/stores/eventReducer";
import type { CodexModel, EnvProfile } from "@/types/codex";

const luna = {
  id: "gpt-5.6-luna",
  supportedReasoningEfforts: [{ reasoningEffort: "high" }, { reasoningEffort: "low" }],
} as CodexModel;
const helium = { id: "gemini-helium-low" } as CodexModel;
const get = useAppStore.getState;

beforeEach(() => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.spyOn(codexService, "startThread").mockResolvedValue({
    thread: { id: "new", cwd: "/project", name: null, preview: "" },
  });
  vi.spyOn(codexService, "startTurn").mockResolvedValue({ turn: { id: "turn" } });
  vi.spyOn(codexService, "saveThreadMeta").mockResolvedValue(undefined);
  vi.spyOn(codexService, "renameThread").mockResolvedValue({});
  useAppStore.setState({
    activeEnvId: "local",
    envProfiles: [{ id: "local", agentKind: "codex" } as EnvProfile],
    envStates: {
      local: { ...createEmptyEnvRuntimeState("local"), connectionState: "connected", models: [luna] },
    },
    selectedProjectPathByEnv: { local: "/project" },
    threadMetaByEnv: {},
    preferences: { ...get().preferences, titleModels: {} },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("只选当前环境真实返回的指定模型与最低思考档", () => {
  expect(titleModel("codex", [luna])?.effort).toBe("low");
  expect(titleModel("agy", [helium])).toEqual({ model: helium.id, effort: "low" });
  expect(titleModel("agy", [{ ...helium, id: "gemini-helium-high" }])).toBeNull();
  expect(titleModel("acp", [luna, helium])).toBeNull();
  expect(titleModel("codex", [{ ...luna, hidden: true }])).toBeNull();
});
it("首条成功消息只总结一次，保留原文，标题保存到会话元数据", async () => {
  const ask = vi.spyOn(codexService, "summarizeTitle").mockResolvedValue("重连体验");
  await get().sendUserMessage({ text: "重连后如何恢复？" });
  await get().sendUserMessage({ text: "再检查一次" });
  expect(ask).toHaveBeenCalledExactlyOnceWith("local", luna.id, "low", "重连后如何恢复？");
  expect(codexService.startTurn).toHaveBeenCalledTimes(2);
  expect(vi.mocked(codexService.startTurn).mock.calls[0][0].input[0]).toMatchObject({
    text: "重连后如何恢复？",
  });
  expect(get().threadMetaByEnv.local.new.customLabel).toBe("重连体验");
});
it("手动命名优先于延迟返回的标题", async () => {
  let resolve!: (s: string) => void;
  vi.spyOn(codexService, "summarizeTitle").mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  await get().sendUserMessage({ text: "一个问题" });
  await get().renameThread("local", "new", "手动标题");
  resolve("旧标题");
  await Promise.resolve();
  expect(get().threadMetaByEnv.local.new.customLabel).toBe("手动标题");
});
it("开关关闭时不调用工具模型", async () => {
  useAppStore.setState({ preferences: { ...get().preferences, titleModels: { codex: false } } });
  const ask = vi.spyOn(codexService, "summarizeTitle");
  await get().sendUserMessage({ text: "一个问题" });
  expect(ask).not.toHaveBeenCalled();
});
