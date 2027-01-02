import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Shield, ShieldAlert, ShieldCheck } from "lucide-react";
import type { ThreadRuntimeSettings } from "@/stores/useAppStore";
import { zhCN } from "@/i18n/zhCN";

type Policy = Pick<ThreadRuntimeSettings, "approvalPolicy" | "sandboxMode">;

interface PermissionPickerProps {
  agy: boolean;
  running: boolean;
  settings: Policy;
  config?: Record<string, unknown> | null;
  compact?: boolean;
  onChange: (policy: Policy) => void;
}

export function PermissionPicker({ agy, running, settings, config, compact = false, onChange }: PermissionPickerProps) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const fullAccess: Policy = { approvalPolicy: "never", sandboxMode: "danger-full-access" };
  const modes: { id: keyof typeof zhCN.permissions; Icon: typeof Shield; policy: Policy }[] = [
    {
      id: "ask", Icon: Shield,
      policy: agy
        ? { approvalPolicy: "default", sandboxMode: "default" }
        : { approvalPolicy: "on-request", sandboxMode: "read-only" },
    },
    { id: "auto", Icon: ShieldCheck, policy: { approvalPolicy: "on-request", sandboxMode: "workspace-write" } },
    { id: "full", Icon: ShieldAlert, policy: fullAccess },
  ];

  // 旧会话可能分别设置了审批与沙箱。只在完全匹配时勾选，不自动改写已保存的组合。
  const inherited = !agy && settings.approvalPolicy === "default" && settings.sandboxMode === "default";
  const approval = inherited ? config?.approval_policy : settings.approvalPolicy;
  const sandbox = inherited ? config?.sandbox_mode : settings.sandboxMode;
  const current = modes.find(({ policy }) =>
    policy.approvalPolicy === approval && policy.sandboxMode === sandbox
  );
  const elevated = sandbox === "danger-full-access" || approval === "never" ||
    (!agy && settings.sandboxMode === "default" && config?.sandbox_mode === "danger-full-access");
  const Icon = current?.Icon ?? (elevated ? ShieldAlert : Shield);
  const label = current ? zhCN.permissions[current.id].label : inherited ? "默认权限" : "自定义权限";
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (next) setConfirming(false);
  };
  const apply = (policy: Policy) => {
    onChange(policy);
    changeOpen(false);
  };

  return (
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger asChild>
        <button type="button" aria-label={`权限模式，${label}`}
          title={running ? "更改将在下一轮生效" : "会话权限"}
          className={`inline-flex shrink-0 items-center whitespace-nowrap transition-colors ${
            compact
              ? `h-8 gap-1 rounded-full border border-border/75 bg-background/80 px-2.5 text-[12px] font-medium active:bg-surface-hover data-[state=open]:bg-surface-elevated ${elevated ? "border-warning/40 text-warning" : "text-foreground/85"}`
              : `gap-1.5 rounded-lg px-2 py-1 text-[12px] hover:bg-surface-hover data-[state=open]:bg-surface-elevated ${elevated ? "text-warning" : "text-muted"}`
          }`}>
          <Icon className="size-3.5 shrink-0" /><span>{label}</span><ChevronDown className="size-3 shrink-0 text-subtle" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={8} collisionPadding={12} aria-label="会话权限"
          className="fc-popover-card z-50 w-[min(292px,calc(100vw-24px))] overflow-y-auto rounded-2xl border border-border bg-surface p-1.5 text-[13px] outline-none">
          {confirming ? (
            <div className="p-2.5">
              <h3 className="flex items-center gap-2 font-semibold"><ShieldAlert className="size-4 text-warning" />开启完全访问？</h3>
              <p className="my-3 text-[12px] leading-relaxed text-muted">
                本会话将记住此选择。Agent 可执行命令、联网和修改项目外的文件，无需再次询问。{running && "从下一轮开始生效。"}
              </p>
              <div className="flex justify-end gap-2">
                <button type="button" autoFocus className="fc-action" onClick={() => changeOpen(false)}>取消</button>
                <button type="button" className="rounded-lg bg-danger px-3 py-1.5 text-xs font-medium text-white"
                  onClick={() => apply(fullAccess)}>确认开启</button>
              </div>
            </div>
          ) : (
            <>
              <div className="px-2.5 py-1.5 text-[11.5px] text-subtle">
                {running ? "下轮生效，不影响当前任务" : "会话权限"}
                {inherited ? " · 沿用 Codex 配置" : !current ? " · 保留原有设置" : ""}
              </div>
              {!current && elevated && (
                <p className="px-2.5 pb-1.5 text-[11.5px] text-warning">
                  {sandbox === "danger-full-access" || (settings.sandboxMode === "default" && config?.sandbox_mode === "danger-full-access")
                    ? "当前配置允许访问项目外的文件" : "当前配置不会请求审批"}
                </p>
              )}
              {modes.map(({ id, Icon: ModeIcon, policy }) => (
                <button key={id} type="button" aria-pressed={current?.id === id}
                  className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-surface-hover aria-pressed:bg-surface-elevated"
                  onClick={() => {
                    if (id === current?.id) changeOpen(false);
                    else if (id === "full") setConfirming(true);
                    else apply(policy);
                  }}>
                  <ModeIcon className={`mt-0.5 size-4 shrink-0 ${id === "full" ? "text-warning" : "text-muted"}`} />
                  <span className="flex-1">
                    <span className="block font-medium">{zhCN.permissions[id].label}</span>
                    <span className="block text-[11.5px] leading-relaxed text-muted">{zhCN.permissions[id][agy ? "agy" : "codex"]}</span>
                  </span>
                  {id === current?.id && <Check className="mt-1 size-3.5 text-accent" />}
                </button>
              ))}
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
