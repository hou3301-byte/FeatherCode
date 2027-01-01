import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MessageList } from "@/features/chat/MessageList";
import { AgentRail } from "@/features/sessions/AgentRail";
import { buildDisplayTimeline } from "@/features/tools/toolAggregator";
import { MobileChatStream } from "@/mobile/MobileChatStream";
import { createEmptyEnvRuntimeState, reduceAppEvent } from "@/stores/eventReducer";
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

  it("流式正文到达即收起过程，手动展开后保持，引用和侧边追问复用原文", () => {
    const onQuoteTurn = vi.fn();
    const props = {
      profile: null, connectionState: "connected" as const, connectionDetail: null,
      lastExitEvent: null, activePlan: null, compactedAt: null, cwd: null, onQuoteTurn,
      onReconnect: vi.fn(), onOpenSettings: vi.fn(), onOpenDiff: vi.fn(), onOpenFile: vi.fn(),
    };
    const items = [prompt, progress, tool];
    const view = render(<MessageList {...props} turns={[turn(items, "inProgress")]} />);
    const toggle = screen.getByRole("button", { name: /1 次工具调用/ });
    fireEvent.click(toggle);
    expect(screen.queryByText(progress.text!)).toBeNull();
    view.rerender(<MessageList {...props} turns={[turn([...items, answer], "inProgress")]} />);
    expect(screen.getByText(answer.text!)).toBeVisible();
    expect(screen.queryByText(progress.text!)).toBeNull();
    expect(screen.queryByRole("button", { name: "复制回复" })).toBeNull();
    fireEvent.click(toggle);
    view.rerender(<MessageList {...props} turns={[turn([...items, answer])]} />);
    expect(screen.getByText(progress.text!)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "引用回复" }));
    fireEvent.click(screen.getByRole("button", { name: "在侧边聊天中提问" }));
    expect(onQuoteTurn.mock.calls).toEqual([["t", answer.text, false], ["t", answer.text, true]]);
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

  it("桌面与移动端执行中步骤严格固定在本次提问下方、过程独立滚动区域上方，绝不渲染到提问上面", () => {
    const runningTurn: TurnRecord = {
      id: "turn-steps",
      status: "inProgress",
      plan: {
        explanation: null,
        steps: [
          { step: "第一步：排查问题", status: "completed" },
          { step: "第二步：重构布局", status: "inProgress" },
        ],
      },
      items: [
        { id: "u-1", type: "userMessage", content: [{ type: "text", text: "帮我修复步骤展示" }] },
        { id: "r-1", type: "reasoning", status: "completed", summary: ["已定位根因"] },
        { id: "cmd-1", type: "commandExecution", command: "pnpm test", status: "inProgress" },
      ],
    };

    // 1. 桌面端验证
    const desktop = render(
      <MessageList
        profile={null}
        connectionState="connected"
        connectionDetail={null}
        lastExitEvent={null}
        turns={[runningTurn]}
        activePlan={null}
        compactedAt={null}
        cwd={null}
        onReconnect={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenDiff={vi.fn()}
        onOpenFile={vi.fn()}
      />
    );
    const dPrompt = desktop.getByText("帮我修复步骤展示");
    const dSteps = desktop.container.querySelector("[data-pinned-steps='true']")!;
    const dProcess = desktop.container.querySelector("[data-process-scroll-area='true']")!;
    expect(dSteps).toBeTruthy();
    expect(dProcess).toBeTruthy();
    // 步骤在提问之后、过程滚动区在步骤之后，且步骤不在过程滚动容器内部
    expect(dPrompt.compareDocumentPosition(dSteps) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(dSteps.compareDocumentPosition(dProcess) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(dProcess.contains(dSteps)).toBe(false);
    desktop.unmount();

    // 2. 移动端（iOS）验证：步骤同样严格位于提问下方、过程独立滚动区域上方
    const mobile = render(
      <MobileChatStream
        turns={[runningTurn]}
        streamingDelta=""
        agentKind="agy"
        threadId="thr-mobile"
        onOpenDiffSheet={vi.fn()}
        onOpenFile={vi.fn()}
      />
    );
    const mPrompt = mobile.getByText("帮我修复步骤展示");
    const mSteps = mobile.container.querySelector("[data-pinned-steps='true']")!;
    const mProcess = mobile.container.querySelector("[data-process-scroll-area='true']")!;
    expect(mSteps).toBeTruthy();
    expect(mProcess).toBeTruthy();
    expect(mPrompt.compareDocumentPosition(mSteps) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mSteps.compareDocumentPosition(mProcess) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mProcess.contains(mSteps)).toBe(false);
  });

  it("同一会话后续提问绝不残留上一轮的步骤列表（eventReducer 与 MessageList 双重隔离）", () => {
    // 1. eventReducer：第二轮 turn/started 必须清理第一轮遗留的 planByThread
    let state = createEmptyEnvRuntimeState("env-1");
    state = reduceAppEvent(state, {
      kind: "notification",
      envId: "env-1",
      method: "turn/started",
      params: { threadId: "thr-1", turn: { id: "turn-1", items: [], status: "inProgress" } },
    });
    state = reduceAppEvent(state, {
      kind: "notification",
      envId: "env-1",
      method: "turn/plan/updated",
      params: {
        threadId: "thr-1",
        turnId: "turn-1",
        explanation: null,
        plan: [{ step: "第一轮专属步骤", status: "completed" }],
      },
    });
    state = reduceAppEvent(state, {
      kind: "notification",
      envId: "env-1",
      method: "turn/completed",
      params: { threadId: "thr-1", turn: { id: "turn-1", items: [], status: "completed" } },
    });
    expect(state.planByThread["thr-1"]?.turnId).toBe("turn-1");

    state = reduceAppEvent(state, {
      kind: "notification",
      envId: "env-1",
      method: "turn/started",
      params: { threadId: "thr-1", turn: { id: "turn-2", items: [], status: "inProgress" } },
    });
    expect(state.planByThread["thr-1"]).toBeUndefined();
    expect(state.turnsByThread["thr-1"]?.[1]?.plan).toBeUndefined();

    // 2. MessageList：即使外部仍传入带 turnId="turn-1" 的 activePlan，也绝不能渲染到 turn-2 上
    const turn1: TurnRecord = {
      id: "turn-1",
      status: "completed",
      plan: { explanation: null, steps: [{ step: "第一轮专属步骤", status: "completed" }] },
      items: [
        { id: "u1", type: "userMessage", content: [{ type: "text", text: "第一轮提问" }] },
        { id: "a1", type: "agentMessage", phase: "final_answer", text: "第一轮答复" },
      ],
    };
    const turn2: TurnRecord = {
      id: "turn-2",
      status: "inProgress",
      items: [
        { id: "u2", type: "userMessage", content: [{ type: "text", text: "第二轮全新提问" }] },
      ],
    };

    const view = render(
      <MessageList
        profile={null}
        connectionState="connected"
        connectionDetail={null}
        lastExitEvent={null}
        turns={[turn1, turn2]}
        activePlan={{
          turnId: "turn-1",
          explanation: null,
          steps: [{ step: "第一轮专属步骤", status: "completed" }],
        }}
        compactedAt={null}
        cwd={null}
        onReconnect={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenDiff={vi.fn()}
        onOpenFile={vi.fn()}
      />
    );
    const turn2Article = view.container.querySelector("article[data-turn-id='turn-2']")!;
    expect(turn2Article).toBeTruthy();
    expect(turn2Article.querySelector("[data-pinned-steps='true']")).toBeNull();
    expect(turn2Article.textContent).not.toContain("第一轮专属步骤");
  });

  it("移动端用户消息应安全渲染本地 data:image 图片并阻止外链图片", () => {
    const view = render(
      <MobileChatStream
        turns={[
          {
            id: "t-img",
            status: "completed",
            items: [
              {
                id: "u-img",
                type: "userMessage",
                content: [
                  { type: "text", text: "看看这张截图" },
                  { type: "image", url: "data:image/png;base64,iVBORw0KGgo=" },
                  { type: "image", url: "https://evil.example/track.png" },
                ],
              },
              { id: "a-img", type: "agentMessage", phase: "final_answer", text: "收到了" },
            ],
          },
        ]}
        streamingDelta=""
        agentKind="codex"
        threadId="thr-img"
        onOpenDiffSheet={vi.fn()}
        onOpenFile={vi.fn()}
      />
    );
    const imgs = view.container.querySelectorAll("img");
    expect(imgs).toHaveLength(1);
    expect(imgs[0].getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(view.getByText("图片附件")).toBeVisible();
  });

  it("桌面端单轮少量修改文件应默认展开清单，点击文件直跳该文件 Diff 并过滤跨项目文件", () => {
    const onOpenDiff = vi.fn();
    const onOpenFile = vi.fn();
    const view = render(
      <MessageList
        profile={null}
        connectionState="connected"
        connectionDetail={null}
        lastExitEvent={null}
        turns={[
          {
            id: "turn-files",
            status: "completed",
            items: [
              { id: "u", type: "userMessage", content: [{ type: "text", text: "改一下接口" }] },
              {
                id: "fc1",
                type: "fileChange",
                changes: [
                  {
                    path: "/Users/momo/xs/春水/books/交接.json",
                    kind: { type: "add" },
                    diff: "diff --git a/Users/momo/xs/春水/books/交接.json b/Users/momo/xs/春水/books/交接.json\nnew file mode 100644\n--- /dev/null\n+++ b/Users/momo/xs/春水/books/交接.json\n@@ -0,0 +1 @@\n+hello\n",
                  },
                  {
                    path: "/home/momo/dev/fproject-api/app/models/im/message.php",
                    kind: { type: "update" },
                    diff: "diff --git a/home/momo/dev/fproject-api/app/models/im/message.php b/home/momo/dev/fproject-api/app/models/im/message.php\n--- a/home/momo/dev/fproject-api/app/models/im/message.php\n+++ b/home/momo/dev/fproject-api/app/models/im/message.php\n@@ -1 +1 @@\n-old\n+new\n",
                  },
                ],
              },
              { id: "a", type: "agentMessage", phase: "final_answer", text: "已修改完成" },
            ],
          },
        ]}
        activePlan={null}
        compactedAt={null}
        cwd="/home/momo/dev/fproject-api"
        threadId="thr-fproject"
        onReconnect={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenDiff={onOpenDiff}
        onOpenFile={onOpenFile}
      />
    );

    expect(view.getByText("已修改 1 个文件")).toBeVisible();
    expect(view.queryByText(/交接\.json/)).toBeNull();
    fireEvent.click(view.getByText("message.php"));
    expect(onOpenDiff).toHaveBeenCalledWith(
      expect.stringContaining("app/models/im/message.php"),
      expect.objectContaining({
        filePath: "/home/momo/dev/fproject-api/app/models/im/message.php",
      })
    );
  });

  it("新增无输出工具执行时保持底部贴底且容器禁用 scroll-anchoring，不弹回上一轮", () => {
    const baseProps = {
      profile: null,
      connectionState: "connected" as const,
      connectionDetail: null,
      lastExitEvent: null,
      activePlan: null,
      compactedAt: null,
      cwd: "/repo",
      onReconnect: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenDiff: vi.fn(),
      onOpenFile: vi.fn(),
    };
    const prevTurn: TurnRecord = {
      id: "turn-1",
      status: "interrupted",
      items: [prompt, { id: "cmd-old", type: "commandExecution", command: "ls", exitCode: 1 }],
    };
    const runningTurn1: TurnRecord = {
      id: "turn-2",
      status: "inProgress",
      items: [{ id: "u2", type: "userMessage", content: [{ type: "text", text: "继续完成任务" }] }],
    };
    const view = render(<MessageList {...baseProps} turns={[prevTurn, runningTurn1]} />);
    const scroller = view.container.querySelector("[data-selection-quote-zone='对话内容']") as HTMLElement;
    expect(scroller).not.toBeNull();
    expect(scroller.className).toContain("[overflow-anchor:none]");

    let mockScrollHeight = 1400;
    Object.defineProperty(scroller, "clientHeight", { value: 600, configurable: true });
    Object.defineProperty(scroller, "scrollHeight", {
      get: () => mockScrollHeight,
      configurable: true,
    });
    scroller.scrollTop = 800;
    fireEvent.scroll(scroller);

    // 模拟新增一个刚开始运行、尚无 aggregatedOutput 的命令工具，导致总高度增长 300px
    mockScrollHeight = 1700;
    const runningTurn2: TurnRecord = {
      ...runningTurn1,
      items: [
        ...runningTurn1.items,
        { id: "cmd-new", type: "commandExecution", command: "bash verify.sh", status: "inProgress" },
      ],
    };
    view.rerender(<MessageList {...baseProps} turns={[prevTurn, runningTurn2]} />);
    expect(scroller.scrollTop).toBe(1100);
    expect(view.queryByText("回到最新消息")).toBeNull();

    // 在最底部立刻向上滚轮 20px（仍在距底部 60px 内），必须 0ms 解除贴底，不再被后续内容拽回底部
    fireEvent.wheel(scroller, { deltaY: -20 });
    scroller.scrollTop = 1075;
    fireEvent.scroll(scroller);

    mockScrollHeight = 1900;
    const runningTurn3: TurnRecord = {
      ...runningTurn2,
      items: [
        ...runningTurn2.items,
        { id: "cmd-new-2", type: "commandExecution", command: "echo done", aggregatedOutput: "done" },
      ],
    };
    view.rerender(<MessageList {...baseProps} turns={[prevTurn, runningTurn3]} />);
    expect(scroller.scrollTop).toBe(1075);
  });

  it("AgentRail 后台运行中的非选中环境不显示选中外框，选中态严格归属当前激活环境", () => {
    const codexProfile = {
      id: "env-codex",
      name: "orb-personal",
      kind: "ssh" as const,
      agentKind: "codex" as const,
      sshHost: "orb-personal",
      sshUser: null,
      sshPort: null,
      codexPath: null,
      defaultCwd: null,
      useDaemonProxy: false,
      createdAt: 1,
      updatedAt: 1,
    };
    const agyProfile = {
      id: "env-agy",
      name: "orb-personal",
      kind: "ssh" as const,
      agentKind: "agy" as const,
      sshHost: "orb-personal",
      sshUser: null,
      sshPort: null,
      codexPath: null,
      defaultCwd: null,
      useDaemonProxy: false,
      createdAt: 1,
      updatedAt: 1,
    };
    const codexState = createEmptyEnvRuntimeState("env-codex");
    codexState.connectionState = "connected";
    codexState.threads = [
      {
        id: "t1",
        name: null,
        preview: "运行中任务",
        cwd: "/repo",
        model: null,
        reasoningEffort: null,
        status: { type: "active" },
        createdAt: 1,
        updatedAt: 2,
      },
    ];
    const agyState = createEmptyEnvRuntimeState("env-agy");
    agyState.connectionState = "connected";

    const view = render(
      <AgentRail
        profiles={[codexProfile, agyProfile]}
        activeEnvId="env-agy"
        allEnvStates={{ "env-codex": codexState, "env-agy": agyState }}
        threadMetaByEnv={{}}
        onSwitchEnv={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenCommandPalette={vi.fn()}
      />
    );

    const buttons = view.container.querySelectorAll("button[aria-pressed]");
    expect(buttons.length).toBe(2);
    const codexBtn = buttons[0];
    const agyBtn = buttons[1];

    expect(codexBtn.getAttribute("aria-pressed")).toBe("false");
    expect(codexBtn.className).not.toContain("ring-");
    expect(agyBtn.getAttribute("aria-pressed")).toBe("true");
    expect(agyBtn.className).toContain("ring-1");
    expect(view.container.querySelectorAll("[data-active-indicator='true']").length).toBe(1);
  });
});
