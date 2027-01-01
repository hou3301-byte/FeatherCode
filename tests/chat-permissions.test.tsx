import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PermissionPicker } from "@/features/models/PermissionPicker";
import { ApprovalBanner } from "@/features/approvals/ApprovalBanner";
import { useAppStore } from "@/stores/useAppStore";

const native = { approvalPolicy: "default", sandboxMode: "default" } as const;
const full = { approvalPolicy: "never", sandboxMode: "danger-full-access" } as const;
const auto = { approvalPolicy: "on-request", sandboxMode: "workspace-write" } as const;
const ask = { approvalPolicy: "on-request", sandboxMode: "read-only" } as const;

function openPicker() {
  fireEvent.click(screen.getByRole("button", { name: /权限模式/ }));
  return within(screen.getByRole("dialog", { name: "会话权限" }));
}

describe("会话权限", () => {
  it("沿用实际配置，只列三种模式，切换时一次写入两个字段", () => {
    const onChange = vi.fn();
    render(<PermissionPicker settings={native} agy={false} running={false} onChange={onChange}
      config={{ approval_policy: "on-request", sandbox_mode: "workspace-write" }} />);
    const menu = openPicker();
    expect(menu.getAllByRole("button")).toHaveLength(3);
    expect(menu.getByRole("button", { name: /自动模式/ })).toHaveAttribute("aria-pressed", "true");
    expect(menu.queryByRole("combobox")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(menu.getByText("请求确认"));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(ask);
  });

  it("旧的自定义组合不被自动改写，选择自动才生效", () => {
    const onChange = vi.fn();
    render(<PermissionPicker settings={{ ...native, sandboxMode: "read-only" }}
      agy={false} running onChange={onChange} />);
    expect(screen.getByText("自定义权限")).toBeVisible();
    const menu = openPicker();
    expect(menu.queryAllByRole("button", { pressed: true })).toHaveLength(0);
    expect(menu.getByText(/下轮生效/)).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(menu.getByText("自动模式"));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(auto);
  });

  it("完全访问二次确认，取消不更改权限", () => {
    const onChange = vi.fn();
    render(<PermissionPicker settings={auto} agy={false} running={false} onChange={onChange} />);
    fireEvent.click(openPicker().getByText("完全访问"));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("取消"));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(openPicker().getByText("完全访问"));
    fireEvent.click(screen.getByText("确认开启"));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(full);
  });

  it("AGY 的请求确认切回默认模式", () => {
    const onChange = vi.fn();
    render(<PermissionPicker settings={full} agy running={false} onChange={onChange} />);
    fireEvent.click(openPicker().getByText("请求确认"));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(native);
  });

  it("权限不会随模型偏好扩散到其他会话或其他环境", () => {
    const store = useAppStore.getState();
    try {
      store.updateThreadSettings("test-a", "thread", full);
      store.updateThreadSettings("test-a", "thread", { effort: "medium" });
      expect(store.getThreadSettings("test-a", "thread")).toMatchObject(full);
      expect(store.getThreadSettings("test-a", null)).toMatchObject(native);
      expect(store.getThreadSettings("test-a", "other")).toMatchObject(native);
      expect(store.getThreadSettings("test-b", "thread")).toMatchObject(native);
    } finally {
      useAppStore.setState({ threadSettingsByKey: store.threadSettingsByKey });
    }
  });
});

it("提问展示选项说明，编辑后仅显式提交最终答案", async () => {
  const req = {
    id: "q", envId: "e", rawId: 1, method: "item/tool/requestUserInput", receivedAt: 0,
    params: { questions: [
      { id: "delay", question: "延迟多久？", options: [{ label: "30 秒", description: "更快重连" }] },
    ] },
  };
  const onRespond = vi.fn().mockResolvedValue(undefined);
  render(<ApprovalBanner requests={[req]} onRespond={onRespond} />);
  fireEvent.click(screen.getByText("更快重连"));
  const answer = screen.getByRole("textbox", { name: "延迟多久？" });
  expect(answer).toHaveValue("30 秒");
  fireEvent.change(answer, { target: { value: "15 秒" } });
  fireEvent.keyDown(answer, { key: "Enter", keyCode: 229 });
  expect(onRespond).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByText("提交回答")); });
  expect(onRespond).toHaveBeenCalledExactlyOnceWith(req, { answers: { delay: { answers: ["15 秒"] } } });
});
