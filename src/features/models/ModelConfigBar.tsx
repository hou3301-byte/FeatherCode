import React, { useMemo, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Brain, Check, ChevronDown, Search, Shield, Zap } from "lucide-react";
import { zhCN } from "@/i18n/zhCN";
import type { ThreadRuntimeSettings } from "@/stores/useAppStore";
import type { ApprovalPolicyOption, CodexModel, SandboxModeOption } from "@/types/codex";

interface ModelConfigBarProps {
  models: CodexModel[];
  settings: ThreadRuntimeSettings;
  onChange: (patch: Partial<ThreadRuntimeSettings>) => void;
}

const EFFORT_LABELS: Record<string, string> = {
  minimal: "极简",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "最大",
  ultra: "极深",
  persistent: "持久",
};

export const ModelConfigBar: React.FC<ModelConfigBarProps> = ({
  models,
  settings,
  onChange,
}) => {
  const [modelOpen, setModelOpen] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [permOpen, setPermOpen] = useState(false);

  const selectedModel = useMemo(() => {
    return (
      models.find((m) => m.id === settings.model || m.model === settings.model) ??
      models.find((m) => m.isDefault) ??
      models[0] ??
      null
    );
  }, [models, settings.model]);

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = models.filter((m) => !m.hidden);
    if (!q) return visible;
    return visible.filter(
      (m) =>
        m.displayName.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        (m.description ?? "").toLowerCase().includes(q)
    );
  }, [models, query]);

  const supportedEfforts = selectedModel?.supportedReasoningEfforts ?? [];
  const fastTier = selectedModel?.serviceTiers?.find(
    (t) => t.id === "priority" || t.name.toLowerCase() === "fast"
  );
  const isFastEnabled = Boolean(fastTier && settings.serviceTier === fastTier.id);

  const hasCustomPermissions =
    settings.approvalPolicy !== "default" || settings.sandboxMode !== "default";

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      {/* 动态模型选择 */}
      <Popover.Root open={modelOpen} onOpenChange={setModelOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-medium text-foreground transition-colors hover:bg-surface-hover"
            title="选择当前会话模型（从官方 Codex 动态读取）"
          >
            <span className="max-w-[160px] truncate">
              {selectedModel ? selectedModel.displayName : "未加载模型"}
            </span>
            <ChevronDown className="h-3 w-3 text-subtle" />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={8}
            className="fc-popover-card z-50 w-72 rounded-2xl border border-border bg-surface p-2 outline-none"
          >
            <div className="mb-2 flex items-center gap-1.5 rounded-xl bg-surface-elevated px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 text-subtle" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索账号支持的模型..."
                className="w-full bg-transparent text-xs text-foreground outline-none"
              />
            </div>
            <div className="max-h-64 space-y-0.5 overflow-y-auto">
              {filteredModels.length === 0 ? (
                <div className="py-4 text-center text-xs text-subtle">暂无匹配模型</div>
              ) : (
                filteredModels.map((m) => {
                  const active = selectedModel?.id === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        const nextEffort =
                          m.supportedReasoningEfforts?.some(
                            (e) => e.reasoningEffort === settings.effort
                          )
                            ? settings.effort
                            : (m.defaultReasoningEffort ??
                              m.supportedReasoningEfforts?.[0]?.reasoningEffort ??
                              null);
                        const supportsFast = m.serviceTiers?.some(
                          (t) => t.id === settings.serviceTier
                        );
                        onChange({
                          model: m.id,
                          effort: nextEffort,
                          serviceTier: supportsFast ? settings.serviceTier : null,
                        });
                        setModelOpen(false);
                      }}
                      className={`flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                        active ? "bg-accent-subtle text-accent" : "hover:bg-surface-hover"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-foreground">
                            {m.displayName}
                          </span>
                          {m.isDefault && (
                            <span className="rounded bg-surface-elevated px-1 py-0.2 text-[10px] text-subtle">
                              默认
                            </span>
                          )}
                        </div>
                        {m.description && (
                          <div className="line-clamp-1 text-[11px] text-subtle">
                            {m.description}
                          </div>
                        )}
                      </div>
                      {active && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />}
                    </button>
                  );
                })
              )}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {/* 思考强度（仅显示当前模型真实支持的选项） */}
      {supportedEfforts.length > 0 && (() => {
        const currentEffort =
          settings.effort ?? selectedModel?.defaultReasoningEffort ?? supportedEfforts[0].reasoningEffort;
        return (
          <Popover.Root open={effortOpen} onOpenChange={setEffortOpen}>
            <Popover.Trigger asChild>
              <button
                type="button"
                aria-label="思考强度"
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                title="切换思考强度（仅显示当前模型真实支持档位）"
              >
                <Brain className="h-3 w-3 text-subtle" />
                <span className="text-foreground">
                  {EFFORT_LABELS[currentEffort] ?? currentEffort}
                </span>
                <ChevronDown className="h-3 w-3 text-subtle" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="start"
                sideOffset={8}
                className="fc-popover-card z-50 w-64 rounded-2xl border border-border bg-surface p-1.5 outline-none"
              >
                <div className="px-2.5 py-1 text-[10.5px] font-medium text-subtle">思考强度</div>
                <div className="space-y-0.5">
                  {supportedEfforts.map((opt) => {
                    const active = currentEffort === opt.reasoningEffort;
                    return (
                      <button
                        key={opt.reasoningEffort}
                        type="button"
                        onClick={() => {
                          onChange({ effort: opt.reasoningEffort });
                          setEffortOpen(false);
                        }}
                        className={`flex w-full items-start gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                          active ? "bg-accent-subtle text-accent" : "hover:bg-surface-hover"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-foreground">
                            {EFFORT_LABELS[opt.reasoningEffort] ?? opt.reasoningEffort}
                            <span className="ml-1 font-mono text-[10.5px] text-subtle">
                              ({opt.reasoningEffort})
                            </span>
                          </div>
                          {opt.description && (
                            <div className="line-clamp-2 text-[10.5px] text-subtle">
                              {opt.description}
                            </div>
                          )}
                        </div>
                        {active && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />}
                      </button>
                    );
                  })}
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        );
      })()}

      {/* Fast 速度模式（仅当当前模型真实返回 Fast tier 时显示） */}
      {fastTier && (
        <button
          type="button"
          onClick={() => onChange({ serviceTier: isFastEnabled ? null : fastTier.id })}
          title={fastTier.description || "切换快速模式"}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] transition-colors ${
            isFastEnabled
              ? "bg-accent-subtle font-medium text-accent"
              : "text-muted hover:bg-surface-hover hover:text-foreground"
          }`}
        >
          <Zap className="h-3 w-3" />
          <span>{fastTier.name}</span>
        </button>
      )}

      {/* 权限与沙箱模式（默认遵循 Codex 原生权限配置，绝不擅自变更） */}
      <Popover.Root open={permOpen} onOpenChange={setPermOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] transition-colors ${
              hasCustomPermissions
                ? "bg-warning/15 font-medium text-warning"
                : "text-muted hover:bg-surface-hover hover:text-foreground"
            }`}
            title="审批策略与沙箱权限（默认遵循 Codex 原生配置）"
          >
            <Shield className="h-3 w-3" />
            <span>
              {hasCustomPermissions
                ? `${settings.approvalPolicy !== "default" ? settings.approvalPolicy : "默认审批"} / ${settings.sandboxMode !== "default" ? settings.sandboxMode : "默认沙箱"}`
                : "原生权限"}
            </span>
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={8}
            className="fc-popover-card z-50 w-72 space-y-3 rounded-2xl border border-border bg-surface p-3.5 text-xs outline-none"
          >
            <div className="space-y-1">
              <div className="font-semibold text-foreground">审批策略 (Approval Policy)</div>
              <select
                value={settings.approvalPolicy}
                onChange={(e) =>
                  onChange({ approvalPolicy: e.target.value as ApprovalPolicyOption })
                }
                className="w-full rounded border border-border bg-background px-2 py-1.5 text-xs text-foreground outline-none focus:border-accent"
              >
                {(Object.keys(zhCN.approvalPolicy) as ApprovalPolicyOption[]).map((key) => (
                  <option key={key} value={key}>
                    {zhCN.approvalPolicy[key]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-foreground">沙箱模式 (Sandbox)</div>
              <select
                value={settings.sandboxMode}
                onChange={(e) =>
                  onChange({ sandboxMode: e.target.value as SandboxModeOption })
                }
                className="w-full rounded border border-border bg-background px-2 py-1.5 text-xs text-foreground outline-none focus:border-accent"
              >
                {(Object.keys(zhCN.sandboxMode) as SandboxModeOption[]).map((key) => (
                  <option key={key} value={key}>
                    {zhCN.sandboxMode[key]}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-[11px] leading-relaxed text-subtle">
              默认遵循远端或本机{" "}
              <code className="rounded bg-surface-elevated px-1 py-0.5 font-mono text-[10.5px]">
                ~/.codex/config.toml
              </code>{" "}
              / AGY 原生权限，绝不默认开启 Full Access；当前会话的权限与模型设置会自动持久化保存。
            </p>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
};
