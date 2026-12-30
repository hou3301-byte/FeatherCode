import { ChevronDown } from "lucide-react";
import type { EnvConnectionSnapshot, ThreadSummary } from "@/types/codex";
import { effortLabel } from "@/features/models/effortLabel";

export interface ModelChoice {
  model?: string;
  effort?: string;
}

export function resolveModelChoice(
  snapshot: EnvConnectionSnapshot | undefined,
  thread: ThreadSummary | null,
  choice?: ModelChoice
) {
  const models = (snapshot?.models ?? []).filter((model) => !model.hidden);
  const config = snapshot?.config?.config;
  const find = (id: unknown) => typeof id === "string" ? models.find((m) => m.id === id || m.model === id) : undefined;
  const model = find(choice?.model) ?? find(thread?.model) ?? find(config?.model) ??
    models.find((m) => m.isDefault) ?? models[0];
  const efforts = model?.supportedReasoningEfforts ?? [];
  const effort = [
    choice?.model === model?.id ? choice?.effort : undefined,
    find(thread?.model) === model ? thread?.reasoningEffort : undefined,
    find(config?.model) === model ? config?.model_reasoning_effort : undefined,
    model?.defaultReasoningEffort,
  ].find((value): value is string => typeof value === "string" &&
    efforts.some((e) => e.reasoningEffort === value));
  return { models, model, efforts, effort };
}

interface Props {
  selection: ReturnType<typeof resolveModelChoice>;
  disabled: boolean;
  onChange: (value: ModelChoice) => void;
}

export function MobileModelPicker({ selection, disabled, onChange }: Props) {
  const { models, model, efforts, effort } = selection;
  if (!model) return <span className="text-[12px] text-subtle">暂无可用模型</span>;
  const control = "relative inline-flex min-h-10 items-center gap-1 rounded-lg px-1.5 text-[13px] active:bg-surface-hover";
  const select = "absolute inset-0 h-full w-full cursor-pointer text-[16px] opacity-0";
  return (
    <div className={`flex min-w-0 items-center ${disabled ? "opacity-60" : ""}`}>
      <label className={`${control} min-w-0`}>
        <span className="truncate">{model.displayName || model.id}</span>
        <ChevronDown className="size-3.5 shrink-0 text-subtle" />
        <select
          aria-label="选择模型" className={select} value={model.id} disabled={disabled}
          onChange={(e) => {
            const next = models.find((m) => m.id === e.target.value);
            if (!next) return;
            const supported = next.supportedReasoningEfforts ?? [];
            onChange({
              model: next.id,
              effort: supported.some((v) => v.reasoningEffort === effort) ? effort : next.defaultReasoningEffort,
            });
          }}
        >
          {models.map((m) => <option key={m.id} value={m.id}>{m.displayName || m.id}</option>)}
        </select>
      </label>
      {efforts.length > 0 && (
        <label className={`${control} shrink-0 text-muted`}>
          {effort ? effortLabel(effort) : "思考深度"}
          <ChevronDown className="size-3.5 text-subtle" />
          <select
            aria-label="选择思考深度" className={select} value={effort ?? ""} disabled={disabled}
            onChange={(e) => onChange({ model: model.id, effort: e.target.value })}
          >
            {!effort && <option value="" disabled>思考深度</option>}
            {efforts.map(({ reasoningEffort: value }) => (
              <option key={value} value={value}>{effortLabel(value)}</option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
