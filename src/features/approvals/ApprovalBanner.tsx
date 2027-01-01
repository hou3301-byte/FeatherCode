import React, { useState } from "react";
import { AlertTriangle, Check, FileEdit, HelpCircle, Shield, Terminal, X } from "lucide-react";
import type { PendingServerRequest } from "@/types/codex";

interface ApprovalBannerProps {
  requests: PendingServerRequest[];
  onRespond: (req: PendingServerRequest, response: unknown) => Promise<void>;
}

const SingleApprovalCard: React.FC<{
  req: PendingServerRequest;
  onRespond: (req: PendingServerRequest, response: unknown) => Promise<void>;
}> = ({ req, onRespond }) => {
  const [submitting, setSubmitting] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});

  const submit = async (payload: unknown) => {
    setSubmitting(true);
    try {
      await onRespond(req, payload);
    } finally {
      setSubmitting(false);
    }
  };

  // 1. 命令执行审批（官方 CommandExecutionRequestApprovalResponse）
  if (req.method === "item/commandExecution/requestApproval" || req.method === "execCommandApproval") {
    const command = String(req.params.command ?? "");
    const cwd = req.params.cwd ? String(req.params.cwd) : "";
    const reason = req.params.reason ? String(req.params.reason) : "";
    return (
      <div className="fc-composer-card rounded-2xl border border-warning/45 bg-surface p-3.5">
        <div className="flex items-start gap-2">
          <Terminal className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">等待命令执行审批</span>
              {cwd && <span className="truncate font-mono text-[11px] text-subtle">{cwd}</span>}
            </div>
            {reason && <p className="text-xs text-muted">{reason}</p>}
            {command && (
              <pre className="overflow-x-auto rounded border border-border bg-surface-elevated px-2.5 py-1.5 font-mono text-xs text-foreground">
                $ {command}
              </pre>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => submit({ decision: "accept" })}
                className="inline-flex items-center gap-1 rounded bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                允许本次
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => submit({ decision: "acceptForSession" })}
                className="inline-flex items-center gap-1 rounded border border-border bg-surface-elevated px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50"
              >
                本会话允许
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => submit({ decision: "decline" })}
                className="inline-flex items-center gap-1 rounded border border-danger/40 px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger/10 disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
                拒绝
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => submit({ decision: "cancel" })}
                className="ml-auto text-xs text-subtle hover:text-foreground"
              >
                取消并中断
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. 文件变更审批（官方 FileChangeRequestApprovalResponse）
  if (req.method === "item/fileChange/requestApproval" || req.method === "applyPatchApproval") {
    const reason = req.params.reason ? String(req.params.reason) : "";
    const grantRoot = req.params.grantRoot ? String(req.params.grantRoot) : "";
    return (
      <div className="fc-composer-card rounded-2xl border border-warning/45 bg-surface p-3.5">
        <div className="flex items-start gap-2">
          <FileEdit className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="text-xs font-semibold text-foreground">等待文件修改审批</div>
            {reason && <p className="text-xs text-muted">{reason}</p>}
            {grantRoot && (
              <div className="font-mono text-[11px] text-subtle">请求写入根目录：{grantRoot}</div>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => submit({ decision: "accept" })}
                className="inline-flex items-center gap-1 rounded bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                允许修改
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => submit({ decision: "acceptForSession" })}
                className="rounded border border-border bg-surface-elevated px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50"
              >
                本会话允许
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => submit({ decision: "decline" })}
                className="rounded border border-danger/40 px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger/10 disabled:opacity-50"
              >
                拒绝
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 3. 用户输入请求（官方 ToolRequestUserInputParams）
  if (req.method === "item/tool/requestUserInput") {
    const questions = Array.isArray(req.params.questions)
      ? (req.params.questions as Array<{
          id: string;
          header?: string;
          question: string;
          options?: Array<{ label: string; description?: string }>;
        }>)
      : [];

    return (
      <div className="rounded-md border border-accent/50 bg-surface p-3 shadow-xs">
        <div className="flex items-start gap-2">
          <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="text-xs font-semibold text-foreground">Codex 需要你的进一步输入</div>
            {questions.map((q) => (
              <div key={q.id} className="space-y-1">
                <div className="text-xs font-medium text-foreground">
                  {q.header ? `[${q.header}] ` : ""}
                  {q.question}
                </div>
                {q.options && q.options.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {q.options.map((opt) => {
                      const active = answers[q.id] === opt.label;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt.label }))}
                          className={`rounded border px-2 py-1 text-xs transition-colors ${
                            active
                              ? "border-accent bg-accent-subtle text-accent"
                              : "border-border bg-surface-elevated text-foreground hover:bg-surface-hover"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                )}
                <input
                  type="text"
                  value={answers[q.id] ?? ""}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="输入回答或点击上方选项..."
                  className="w-full rounded border border-border bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-accent"
                />
              </div>
            ))}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  const formatted: Record<string, { answers: string[] }> = {};
                  for (const q of questions) {
                    const val = answers[q.id]?.trim();
                    formatted[q.id] = { answers: val ? [val] : [] };
                  }
                  void submit({ answers: formatted });
                }}
                className="rounded bg-accent px-3 py-1 text-xs font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
              >
                提交回答
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 3.5 AGY ACP 权限审批（session/request_permission）
  if (req.method === "session/request_permission") {
    const toolCall = (req.params.toolCall ?? {}) as { title?: string; kind?: string; rawInput?: unknown };
    const options = Array.isArray(req.params.options)
      ? (req.params.options as Array<{ optionId: string; name: string; kind?: string }>)
      : [];
    return (
      <div className="fc-composer-card rounded-2xl border border-warning/45 bg-surface p-3.5">
        <div className="flex items-start gap-2.5">
          <Shield className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="text-xs font-semibold text-foreground">
              ACP 等待权限审批：{toolCall.title || toolCall.kind || "执行操作"}
            </div>
            {toolCall.rawInput !== undefined && (
              <pre className="max-h-32 overflow-auto rounded-xl border border-border bg-surface-elevated p-2 font-mono text-[11px] text-muted">
                {typeof toolCall.rawInput === "string"
                  ? toolCall.rawInput
                  : JSON.stringify(toolCall.rawInput, null, 2)}
              </pre>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {options.map((opt) => {
                const isReject = (opt.kind ?? "").includes("reject");
                const isAllow = (opt.kind ?? "").includes("allow");
                return (
                  <button
                    key={opt.optionId}
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      submit({ outcome: { outcome: "selected", optionId: opt.optionId } })
                    }
                    className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-opacity disabled:opacity-50 ${
                      isReject
                        ? "border border-danger/40 text-danger hover:bg-danger/10"
                        : isAllow
                          ? "bg-accent text-accent-fg hover:bg-accent-hover"
                          : "border border-border bg-surface-elevated text-foreground hover:bg-surface-hover"
                    }`}
                  >
                    {opt.name}
                  </button>
                );
              })}
              <button
                type="button"
                disabled={submitting}
                onClick={() => submit({ outcome: { outcome: "cancelled" } })}
                className="ml-auto text-xs text-subtle hover:text-foreground"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 4. 权限审批或其他服务端交互请求（兜底严格不自动放行）
  return (
    <div className="rounded-md border border-warning/50 bg-surface p-3 shadow-xs">
      <div className="flex items-start gap-2">
        {req.method.includes("permissions") ? (
          <Shield className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        ) : (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <div className="text-xs font-semibold text-foreground">
            等待交互确认：{req.method}
          </div>
          <pre className="max-h-32 overflow-auto rounded border border-border bg-surface-elevated p-2 font-mono text-[11px] text-muted">
            {JSON.stringify(req.params, null, 2)}
          </pre>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => submit({ decision: "accept" })}
              className="rounded bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg"
            >
              允许
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => submit({ decision: "decline" })}
              className="rounded border border-danger/40 px-2.5 py-1 text-xs font-medium text-danger"
            >
              拒绝
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ApprovalBanner: React.FC<ApprovalBannerProps> = ({ requests, onRespond }) => {
  if (requests.length === 0) return null;
  return (
    <div className="mx-auto mb-2.5 w-full max-w-3xl space-y-2 px-4">
      {requests.map((req) => (
        <SingleApprovalCard key={req.id} req={req} onRespond={onRespond} />
      ))}
    </div>
  );
};
