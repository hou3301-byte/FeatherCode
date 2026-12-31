import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ChatComposer } from "@/features/chat/ChatComposer";
import { MessageList } from "@/features/chat/MessageList";
import { MAX_IMAGE_ATTACHMENT_BYTES } from "@/features/chat/imageAttachment";
import { codexService } from "@/services/codexService";

const mockOnDragDropEvent = vi.fn();

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: mockOnDragDropEvent,
  }),
}));

const baseComposerProps = {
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
  onNotify: vi.fn(),
};

function makePngFile(name = "screenshot.png", bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])): File {
  return new File([bytes], name, { type: "image/png" });
}

describe("输入框直接粘贴图片、拖拽图片与气泡预览", () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    vi.restoreAllMocks();
    mockOnDragDropEvent.mockReset();
  });

  it("在输入框直接粘贴剪贴板图片应生成缩略图并支持纯图片发送", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(<ChatComposer {...baseComposerProps} draftKey="paste-test" onSend={onSend} />);
    const textarea = screen.getByPlaceholderText(/下达任务/);
    const imgFile = makePngFile("clip.png");

    fireEvent.paste(textarea, {
      clipboardData: {
        items: [{ kind: "file", type: "image/png", getAsFile: () => imgFile }],
        files: [imgFile],
        getData: () => "",
      },
    });

    const thumb = await screen.findByAltText("clip.png");
    expect(thumb).toHaveAttribute("src", expect.stringMatching(/^data:image\/png;base64,/));

    // 不输入文字直接按 Enter 也能发送图片
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    const payload = onSend.mock.calls[0][0];
    expect(payload.text).toBe("");
    expect(payload.attachments).toHaveLength(1);
    expect(payload.attachments[0].type).toBe("image");
    expect(payload.attachments[0].dataUrl).toMatch(/^data:image\/png;base64,/);
  });

  it("Finder 复制图片附带同名纯文本时应阻止把文件名贴进输入框，图文混排时保留正文", async () => {
    render(<ChatComposer {...baseComposerProps} draftKey="paste-finder" />);
    const textarea = screen.getByPlaceholderText(/下达任务/);
    const imgFile = makePngFile("diagram.png");

    // 场景 1：纯文件名 text/plain（Finder 常见行为）-> 阻止默认文本粘贴
    const finderEv = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(finderEv, "clipboardData", {
      value: {
        items: [{ kind: "file", type: "image/png", getAsFile: () => imgFile }],
        files: [imgFile],
        getData: (type: string) => (type === "text/plain" ? "diagram.png" : ""),
      },
    });
    textarea.dispatchEvent(finderEv);
    expect(finderEv.defaultPrevented).toBe(true);
    await screen.findByAltText("diagram.png");

    // 场景 2：网页图文混排，text/plain 是实际文字 -> 不阻止文本粘贴，同时添加图片
    const mixedImg = makePngFile("chart.png");
    const mixedEv = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(mixedEv, "clipboardData", {
      value: {
        items: [{ kind: "file", type: "image/png", getAsFile: () => mixedImg }],
        files: [mixedImg],
        getData: (type: string) => (type === "text/plain" ? "请分析这张趋势图" : ""),
      },
    });
    textarea.dispatchEvent(mixedEv);
    expect(mixedEv.defaultPrevented).toBe(false);
    await screen.findByAltText("chart.png");
  });

  it("HTML5 拖拽图片进入输入框应显示拖拽提示并在松手后转为内联图片附件", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(<ChatComposer {...baseComposerProps} draftKey="drop-html5" onSend={onSend} />);
    const textarea = screen.getByPlaceholderText(/下达任务/);
    const container = textarea.closest("[class*='mx-auto']")!;

    fireEvent.dragEnter(container, { dataTransfer: { files: [] } });
    expect(screen.getByText("松开以添加图片或文件")).toBeVisible();

    const droppedImg = makePngFile("dropped.png");
    fireEvent.drop(container, {
      dataTransfer: { files: [droppedImg] },
    });

    await waitFor(() => expect(screen.queryByText("松开以添加图片或文件")).toBeNull());
    const thumb = await screen.findByAltText("dropped.png");
    expect(thumb).toHaveAttribute("src", expect.stringMatching(/^data:image\/png;base64,/));
  });

  it("Tauri 原生窗口拖放图片与普通文件应分别走安全图片读取与文件引用", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    type DragCallback = (ev: { payload: { type: string; paths?: string[] } }) => void;
    const holder: { cb: DragCallback | null } = { cb: null };
    const unlisten = vi.fn();
    mockOnDragDropEvent.mockImplementation(async (cb: DragCallback) => {
      holder.cb = cb;
      return unlisten;
    });
    const readSpy = vi
      .spyOn(codexService, "readLocalImageAttachment")
      .mockResolvedValue({
        path: "/Users/momo/Desktop/ui.png",
        name: "ui.png",
        mimeType: "image/png",
        sizeBytes: 128,
        dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      });

    const { unmount } = render(<ChatComposer {...baseComposerProps} draftKey="drop-tauri" />);
    await waitFor(() => expect(mockOnDragDropEvent).toHaveBeenCalledTimes(1));

    act(() => {
      holder.cb?.({ payload: { type: "enter", paths: ["/Users/momo/Desktop/ui.png"] } });
    });
    expect(await screen.findByText("松开以添加图片或文件")).toBeVisible();

    await act(async () => {
      holder.cb?.({
        payload: {
          type: "drop",
          paths: ["/Users/momo/Desktop/ui.png", "/Users/momo/project/main.rs"],
        },
      });
    });

    await waitFor(() => expect(readSpy).toHaveBeenCalledWith("/Users/momo/Desktop/ui.png"));
    const thumb = await screen.findByAltText("ui.png");
    expect(thumb).toHaveAttribute("src", "data:image/png;base64,iVBORw0KGgo=");
    expect(screen.getByText("main.rs")).toBeVisible();

    unmount();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("超过 10 MB 的粘贴图片应被拦截并通过 onNotify 提示用户", async () => {
    const onNotify = vi.fn();
    render(<ChatComposer {...baseComposerProps} draftKey="oversize-img" onNotify={onNotify} />);
    const textarea = screen.getByPlaceholderText(/下达任务/);
    const bigFile = new File([new Uint8Array(16)], "huge.png", { type: "image/png" });
    Object.defineProperty(bigFile, "size", { value: MAX_IMAGE_ATTACHMENT_BYTES + 1 });

    fireEvent.paste(textarea, {
      clipboardData: {
        items: [{ kind: "file", type: "image/png", getAsFile: () => bigFile }],
        files: [bigFile],
        getData: () => "",
      },
    });

    await waitFor(() =>
      expect(onNotify).toHaveBeenCalledWith("error", expect.stringContaining("超过 10 MB 上限"))
    );
    expect(screen.queryByAltText("huge.png")).toBeNull();
  });

  it("MessageList 应渲染用户发送的安全 data:image 图片并拒绝外链 https 图片", () => {
    render(
      <MessageList
        profile={null}
        connectionState="connected"
        connectionDetail={null}
        lastExitEvent={null}
        activePlan={null}
        compactedAt={null}
        cwd="/tmp/demo"
        onReconnect={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenDiff={vi.fn()}
        onOpenFile={vi.fn()}
        turns={[
          {
            id: "turn-1",
            status: "completed",
            items: [
              {
                id: "u-1",
                type: "userMessage",
                content: [
                  { type: "image", url: "data:image/png;base64,iVBORw0KGgo=" },
                  { type: "image", url: "https://tracker.example.com/pixel.png" },
                  { type: "text", text: "帮我看看这张图" },
                ],
              },
            ],
          },
        ]}
      />
    );

    const safeImg = screen.getByAltText("用户图片 1");
    expect(safeImg).toHaveAttribute("src", "data:image/png;base64,iVBORw0KGgo=");
    expect(screen.queryByAltText("用户图片 2")).toBeNull();
    expect(screen.getByText("图片附件")).toBeVisible();
    expect(screen.getByText("帮我看看这张图")).toBeVisible();
  });
});
