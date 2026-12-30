import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MessageList } from "@/features/chat/MessageList";
import { buildDisplayTimeline } from "@/features/tools/toolAggregator";
import { MobileChatStream } from "@/mobile/MobileChatStream";
import type { ThreadItem, TurnRecord } from "@/types/codex";

const prompt: ThreadItem = {
  id: "u", type: "userMessage", content: [{ type: "text", text: "检查构建" }],
};
const thought: ThreadItem = { id: "r", type: "reasoning", summary: ["检查依赖版本"] };
const progress: ThreadItem = {
  id: "c", type: "agentMessage", phase: "commentary", text: "正在验证配置",
};
const tool: ThreadItem = { id: "cmd", type: "commandExecution", command: "pnpm build" };
const answer: ThreadItem = {
  id: "a", type: "agentMessage", phase: "final_answer", text: "构建成功",
};
function turn(items: ThreadItem[], status = "completed"): TurnRecord {
  return { id: "t", status, items };
}

describe("轮次过程折叠", () => {
  it("完成后只保留一个过程入口，展开后可查看完整摘要、进度和工具", () => {
    const props = {
      profile: null, connectionState: "connected" as const, connectionDetail: null,
      lastExitEvent: null, activePlan: null, compactedAt: null, cwd: null,
      onReconnect: vi.fn(), onOpenSettings: vi.fn(), onOpenDiff: vi.fn(), onOpenFile: vi.fn(),
    };
    const items = [prompt, thought, progress, tool, { ...thought, id: "r2", summary: ["检查产物"] }];
    const view = render(<MessageList {...props} turns={[turn(items, "inProgress")]} />);
    expect(screen.getByText(progress.text!)).toBeVisible();
    expect(screen.queryByRole("button", { name: /思考过程/ })).toBeNull();

    const done = turn([...items, answer]);
    view.rerender(<MessageList {...props} turns={[done]} />);
    const toggle = screen.getByRole("button", { name: /思考过程.*1 次工具调用/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("检查构建")).toBeVisible();
    expect(screen.getByText("构建成功")).toBeVisible();
    const details = ["检查依赖版本", "正在验证配置", "pnpm build", "检查产物"];
    for (const text of details) expect(screen.queryByText(text)).toBeNull();
    fireEvent.click(toggle);
    for (const text of details) expect(screen.getByText(text)).toBeVisible();
    view.rerender(<MessageList {...props} turns={[{ ...done }]} />);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    expect(screen.queryByText("检查产物")).toBeNull();
  });

  it.each(["inProgress", "failed", "interrupted"])("%s 轮次保留原有过程", (status) => {
    const timeline = buildDisplayTimeline(turn([thought, progress, tool, answer], status));
    expect(timeline.map((s) => s.kind)).toEqual(["thought", "agentMessage", "activityRun", "agentMessage"]);
  });

  it("无答复或仅有空消息时不折叠，空摘要不生成无内容的入口", () => {
    const empty = { ...answer, text: " " };
    expect(buildDisplayTimeline(turn([thought, progress, empty])).some((s) => s.kind === "process")).toBe(false);
    expect(buildDisplayTimeline(turn([{ ...thought, summary: [] }, answer]))).toEqual([
      { kind: "agentMessage", item: answer },
    ]);
  });

  it("兼容无 phase 的历史记录，并区分 AGY 回放与 Codex 的多段明确答复", () => {
    const old = turn([thought, { ...answer, phase: null }]);
    expect(buildDisplayTimeline(old).map((s) => s.kind)).toEqual(["process", "agentMessage"]);
    const replay = turn([{ ...progress, phase: "final_answer" }, tool, answer]);
    expect(buildDisplayTimeline(replay, "agy").map((s) => s.kind)).toEqual(["process", "agentMessage"]);
    expect(buildDisplayTimeline(replay, "codex").map((s) => s.kind)).toEqual(["agentMessage", "process", "agentMessage"]);
  });

  it("折叠不吞掉追加指令、计划或文件审查入口", () => {
    const change: ThreadItem = {
      id: "file", type: "fileChange", changes: [{ path: "a.ts", kind: { type: "update" }, diff: "+ok" }],
    };
    const items = [prompt, thought, { ...prompt, id: "more" }, { id: "p", type: "plan", text: "计划" }, change, answer];
    expect(buildDisplayTimeline(turn(items)).map((s) => s.kind)).toEqual([
      "userMessage", "process", "userMessage", "plan", "process", "agentMessage",
    ]);
    const onQuoteTurn = vi.fn();
    const onOpenDiffSheet = vi.fn();
    render(
      <MobileChatStream
        turns={[turn([prompt, progress, change, answer])]}
        streamingDelta=""
        agentKind="codex"
        threadId="thread"
        onQuoteTurn={onQuoteTurn}
        onOpenFile={vi.fn()}
        onOpenDiffSheet={onOpenDiffSheet}
      />
    );
    expect(screen.queryByText("正在验证配置")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "引用" }));
    expect(onQuoteTurn).toHaveBeenCalledWith("t", "构建成功");
    fireEvent.click(screen.getByRole("button", { name: /审查/ }));
    expect(onOpenDiffSheet).toHaveBeenCalledWith("+ok");
  });
});
