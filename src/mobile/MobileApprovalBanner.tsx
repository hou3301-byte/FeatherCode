import React, { useState } from "react";
import { ShieldAlert } from "lucide-react";
import type { EnvProfile, PendingServerRequest } from "@/types/codex";

interface MobileApprovalBannerProps {
  request: PendingServerRequest;
  profiles: EnvProfile[];
  onRespond: (req: PendingServerRequest, result: unknown) => Promise<void>;
}

interface ActionBtn {
  id: string;
  label: string;
  style: "allow" | "neutral" | "deny";
  payload: unknown;
}

function buildApprovalButtons(req: PendingServerRequest): ActionBtn[] {
  if (req.method === "session/request_permission") {
    const rawOpts = Array.isArray(req.params?.options) ? req.params.options : [];
    const list: ActionBtn[] = [];
    for (const o of rawOpts) {
      if (!o || typeof o !== "object") continue;
      const obj = o as Record<string, unknown>;
      const optionId = String(obj.optionId ?? obj.id ?? "");
      if (!optionId) continue;
      const kind = String(obj.kind ?? "");
      const label = String(obj.name ?? (kind || optionId));
      const style: ActionBtn["style"] = kind.includes("allow")
        ? "allow"
        : kind.includes("reject")
          ? "deny"
          : "neutral";
      list.push({
        id: optionId,
        label,
        style,
        payload: { outcome: { outcome: "selected", optionId } },
      });
    }
    if (list.length > 0) return list;
    return [
      {
        id: "cancelled",
        label: "取消",
        style: "deny",
        payload: { outcome: { outcome: "cancelled" } },
      },
    ];
  }

  return [
    { id: "accept", label: "允许本次", style: "allow", payload: { decision: "accept" } },
    {
      id: "acceptForSession",
      label: "本会话允许",
      style: "neutral",
      payload: { decision: "acceptForSession" },
    },
    { id: "decline", label: "拒绝", style: "deny", payload: { decision: "decline" } },
  ];
}

export const MobileApprovalBanner: React.FC<MobileApprovalBannerProps> = ({
  request,
  profiles,
  onRespond,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const env = profiles.find((p) => p.id === request.envId);
  const buttons = buildApprovalButtons(request);

  const summary =
    typeof request.params?.command === "string"
      ? request.params.command
      : typeof request.params?.toolCall === "object" && request.params.toolCall
        ? JSON.stringify(request.params.toolCall, null, 2)
        : JSON.stringify(request.params ?? {}, null, 2);

  return (
    <div className="shrink-0 border-b border-warning/40 bg-warning/10 px-3.5 py-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <ShieldAlert className="h-4 w-4 shrink-0 text-warning" />
          <span>等待权限审批 · {env?.name ?? request.envId}</span>
        </div>
        <span className="truncate font-mono text-[10.5px] text-subtle">{request.method}</span>
      </div>

      <pre className="mb-2 max-h-24 overflow-auto rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-muted whitespace-pre-wrap break-all">
        {summary}
      </pre>

      <div className="flex flex-wrap gap-2">
        {buttons.map((b) => (
          <button
            key={b.id}
            type="button"
            disabled={submitting}
            onClick={async () => {
              setSubmitting(true);
              try {
                await onRespond(request, b.payload);
              } finally {
                setSubmitting(false);
              }
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity active:opacity-80 disabled:opacity-50 ${
              b.style === "allow"
                ? "bg-success text-white"
                : b.style === "deny"
                  ? "border border-danger/50 bg-danger/10 text-danger"
                  : "border border-border-strong bg-surface text-foreground"
            }`}
          >
            {b.label}
          </button>
        ))}
      </div>
    </div>
  );
};
