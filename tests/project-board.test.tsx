import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useAppStore } from "@/stores/useAppStore";
import { createEmptyEnvRuntimeState } from "@/stores/eventReducer";
import { codexService } from "@/services/codexService";
import { ProjectBoard, projectBoard, boardOf, column } from "@/features/overview/ProjectBoard";
import { templates, Editor } from "@/features/overview/FlowPanel";
import { instruction, launchIssue, makeFlow, step, useFlows, type Flow } from "@/features/overview/flows";
import type { EnvProfile } from "@/types/codex";
import { useState } from "react";

const board = projectBoard("a", "/p");
beforeEach(() => {
  useAppStore.setState({
    activeEnvId: "a",
    selectedProjectPathByEnv: { a: "/p" },
    envProfiles: [
      { id: "b", agentKind: "agy", kind: "ssh", name: "远程" },
      { id: "a", agentKind: "codex", kind: "local", name: "本机" },
    ] as EnvProfile[],
    envStates: { a: { ...createEmptyEnvRuntimeState("a"), connectionState: "connected" } },
  });
  useFlows.setState({ list: [], loaded: true, error: "", boards: [] });
});
afterEach(() => vi.restoreAllMocks());
function view() {
  return render(
    <ProjectBoard
      board={board}
      boards={[board]}
      choose={vi.fn()}
      show={vi.fn()}
      select={vi.fn()}
      squads={vi.fn()}
    />,
  );
}
it("卡片待办支持输入法，按启动才创建真实会话并保持文本原样", async () => {
  const create = vi.spyOn(codexService, "startThread").mockResolvedValue({ thread: { id: "t" } });
  const send = vi.spyOn(codexService, "startTurn").mockResolvedValue({ turn: { id: "tt" } });
  view();
  fireEvent.click(screen.getByText("添加卡片"));
  const title = screen.getByLabelText("卡片标题");
  fireEvent.change(title, { target: { value: "修复超时" } });
  fireEvent.keyDown(title, { key: "Enter", keyCode: 229 });
  expect(useFlows.getState().list).toHaveLength(0);
  fireEvent.change(screen.getByLabelText("卡片详情"), { target: { value: "保留 {{1}}" } });
  fireEvent.keyDown(title, { key: "Enter" });
  const start = await screen.findByRole("button", { name: "开始执行 修复超时" });
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(start);
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0][0]).toMatchObject({
    envId: "a",
    cwd: "/p",
    input: [{ type: "text", text: "修复超时\n\n保留 {{1}}" }],
  });
});
it("旧卡片按环境和路径隔离，待交接和暂停都不视作验收通过", () => {
  const f = makeFlow({ title: "示例", input: "目标", steps: [step("a", "/p", "甲", "{{输入}}")] });
  expect(boardOf(f)).toBe(board.id);
  expect(boardOf(f)).not.toBe(projectBoard("b", "/p").id);
  expect(column({ ...f, state: "paused" })).toBe(1);
  expect(column({ ...f, state: "review" })).toBe(2);
  expect(column({ ...f, state: "done" })).toBe(3);
  expect(instruction({ ...f, steps: [{ ...f.steps[0], literal: true, prompt: "保留 {{1}}" }] }, 0)).toBe(
    "保留 {{1}}",
  );
});
it("小队预设不会自动挑中离线环境，默认步骤切换并行时消除无效的同组引用", () => {
  for (const preset of templates()) {
    expect(launchIssue({ ...preset, input: "目标" })).toBe("");
  }
  function Example() {
    const [f, set] = useState<Flow>(() => makeFlow({ ...templates()[0], input: "目标" }));
    return <Editor initial={f} close={vi.fn()} show={vi.fn()} update={set} />;
  }
  render(<Example />);
  fireEvent.click(screen.getByText("添加步骤"));
  fireEvent.click(screen.getByText("与上一步并行"));
  expect((screen.getByLabelText("步骤指令") as HTMLTextAreaElement).value).toBe("{{输入}}");
});
