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
});
