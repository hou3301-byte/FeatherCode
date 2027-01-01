import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ChatComposer } from "@/features/chat/ChatComposer";

describe("消息输入框中文 IME 防误发与斜杠命令测试", () => {
  const baseProps = {
    envId: "env-1",
    cwd: "/tmp/demo",
    disabled: false,
    isRunning: false,
    draft: "",
    models: [
      {
        id: "gpt-test",
        model: "gpt-test",
        displayName: "GPT Test",
        isDefault: true,
        supportedReasoningEfforts: [{ reasoningEffort: "medium", description: "Medium" }],
        defaultReasoningEffort: "medium",
      },
    ],
    settings: {
      model: "gpt-test",
      effort: "medium",
      serviceTier: null,
      approvalPolicy: "default" as const,
      sandboxMode: "default" as const,
    },
    tokenUsage: null,
    queuedMessages: [],
    onDraftChange: vi.fn(),
    onSettingsChange: vi.fn(),
    onSend: vi.fn().mockResolvedValue(undefined),
    onInterrupt: vi.fn().mockResolvedValue(undefined),
    onRemoveQueued: vi.fn(),
    onSlashAction: vi.fn(),
  };

  it("新会话展示欢迎语和项目，进入对话时保留输入框及焦点", () => {
    const view = render(<ChatComposer {...baseProps} centered />);
    expect(screen.getByText("今天想做点什么？")).toBeVisible();
    expect(screen.getByTitle(baseProps.cwd)).toHaveTextContent("demo");
    expect(screen.queryByText(/概览当前项目|检查当前 Git|帮我分析一个报错/)).toBeNull();
    const input = screen.getByPlaceholderText("有什么可以帮你？");
    input.focus();
    fireEvent.change(input, { target: { value: "草稿" } });
    view.rerender(<ChatComposer {...baseProps} centered={false} />);
    expect(screen.queryByText("今天想做点什么？")).toBeNull();
    expect(screen.getByPlaceholderText(/下达任务/)).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveValue("草稿");
  });

  it("中文输入法组合态（compositionStart）按 Enter 严禁触发发送", () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(<ChatComposer {...baseProps} onSend={onSend} />);
    const textarea = screen.getByPlaceholderText(/下达任务/);

    fireEvent.change(textarea, { target: { value: "nihao" } });
    fireEvent.compositionStart(textarea);
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.compositionEnd(textarea);
    fireEvent.change(textarea, { target: { value: "你好" } });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith({
      text: "你好",
      attachments: [],
      mode: "auto",
    });
  });

  it("输入 /compact 按回车应触发官方斜杠动作而非当成普通 Prompt 发送", () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const onSlashAction = vi.fn();
    render(<ChatComposer {...baseProps} onSend={onSend} onSlashAction={onSlashAction} />);
    const textarea = screen.getByPlaceholderText(/下达任务/);

    fireEvent.change(textarea, { target: { value: "/compact" } });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
    expect(onSlashAction).toHaveBeenCalledWith("compact");
    expect(onSend).not.toHaveBeenCalled();
  });

  it.each(["metaKey", "ctrlKey"])("长文模式下 Enter 换行，%s + Enter 发送，组合输入不误发", (modifier) => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(<ChatComposer {...baseProps} draft={"第一行\n第二行"} onSend={onSend} />);
    const input = screen.getByRole("textbox", { name: "消息" });
    fireEvent.click(screen.getByRole("button", { name: "展开输入框" }));
    expect(input).toHaveFocus();
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true);
    fireEvent.keyDown(input, { key: "Enter", [modifier]: true, keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter", [modifier]: true });
    expect(onSend).toHaveBeenCalledExactlyOnceWith({ text: "第一行\n第二行", attachments: [], mode: "auto" });
    expect(screen.getByRole("button", { name: "展开输入框" })).toHaveAttribute("aria-expanded", "false");
  });

  it("长文按 Esc 保留草稿，切换会话不继承完全访问确认", () => {
    const view = render(<ChatComposer {...baseProps} draftKey="first" draft="草稿" />);
    fireEvent.click(screen.getByRole("button", { name: "展开输入框" }));
    const input = screen.getByRole("textbox", { name: "消息" });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("草稿");
    fireEvent.click(screen.getByRole("button", { name: /权限模式/ }));
    fireEvent.click(screen.getByText("完全访问"));
    expect(screen.getByText("确认开启")).toBeVisible();
    view.rerender(<ChatComposer {...baseProps} draftKey="second" />);
    expect(screen.queryByText("确认开启")).toBeNull();
    expect(baseProps.onSettingsChange).not.toHaveBeenCalled();
  });
});
