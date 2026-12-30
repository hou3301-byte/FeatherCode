import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FileDiff, Gauge, RefreshCw, X } from "lucide-react";
import { parseUnifiedDiff } from "@/features/diff/diffParser";
import type { EnvConnectionSnapshot, GitWorkspaceSnapshot } from "@/types/codex";

interface MobileDiffSheetProps {
  open: boolean;
  onClose: () => void;
  diffText: string;
  gitSnapshot: GitWorkspaceSnapshot | null;
  loading: boolean;
  onRefresh: () => void;
}

export const MobileDiffSheet: React.FC<MobileDiffSheetProps> = ({
  open,
  onClose,
  diffText,
  gitSnapshot,
  loading,
  onRefresh,
}) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const effectiveDiff = diffText.trim() || gitSnapshot?.unifiedDiff?.trim() || "";
  const files = useMemo(
    () => parseUnifiedDiff(effectiveDiff, "agentTurn", false),
    [effectiveDiff]
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className="relative z-10 flex max-h-[86dvh] flex-col rounded-t-2xl border-t border-border bg-background shadow-2xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <FileDiff className="h-4 w-4 text-accent" />
            <span>代码变更审查（只读）</span>
            {gitSnapshot?.branch && (
              <span className="rounded-full bg-surface-elevated px-2 py-0.5 font-mono text-[11px] font-normal text-muted">
                {gitSnapshot.branch}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
              aria-label="刷新 Diff"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-3">
          {files.length === 0 ? (
            <div className="py-16 text-center text-xs text-subtle">
              {loading ? "正在加载工作区 Diff..." : "当前没有未提交的代码变更"}
            </div>
          ) : (
            <div className="space-y-3">
              {files.map((f) => {
                const isClosed = !!collapsed[f.path];
                return (
                  <div
                    key={f.path}
                    className="overflow-hidden rounded-xl border border-border bg-surface"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsed((prev) => ({ ...prev, [f.path]: !prev[f.path] }))
                      }
                      className="flex w-full items-center justify-between gap-2 bg-surface-elevated/60 px-3 py-2 text-left text-xs"
                    >
                      <span className="flex min-w-0 items-center gap-1.5 font-mono text-foreground">
                        {isClosed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-subtle" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-subtle" />
                        )}
                        <span className="truncate">{f.path}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px]">
                        <span className="text-success">+{f.additions}</span>{" "}
                        <span className="text-danger">-{f.deletions}</span>
                      </span>
                    </button>

                    {!isClosed && (
                      <div className="overflow-x-auto border-t border-border font-mono text-[11.5px] leading-[1.55]">
                        {f.lines.slice(0, 350).map((line, idx) => (
                          <div
                            key={idx}
                            className={`flex whitespace-pre px-2 py-0.5 ${
                              line.type === "add"
                                ? "bg-diff-add-bg text-diff-add-fg"
                                : line.type === "del"
                                  ? "bg-diff-del-bg text-diff-del-fg"
                                  : line.type === "hunk"
                                    ? "bg-surface-elevated/70 text-subtle"
                                    : "text-foreground"
                            }`}
                          >
                            <span className="w-8 shrink-0 select-none pr-2 text-right text-[10px] text-subtle/70">
                              {line.newLineNo ?? line.oldLineNo ?? ""}
                            </span>
                            <span className="w-3 shrink-0 select-none">
                              {line.type === "add" ? "+" : line.type === "del" ? "-" : " "}
                            </span>
                            <span>{line.content}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface MobileStatusSheetProps {
  open: boolean;
  onClose: () => void;
  snapshot: EnvConnectionSnapshot | undefined;
  envName: string;
  onRefreshUsage: () => void;
}

export const MobileStatusSheet: React.FC<MobileStatusSheetProps> = ({
  open,
  onClose,
  snapshot,
  envName,
  onRefreshUsage,
}) => {
  if (!open) return null;

  const rl = snapshot?.rateLimits?.rateLimits;
  const primaryRem = rl?.primary
    ? Math.max(0, Math.min(100, Math.round(100 - rl.primary.usedPercent)))
    : null;
  const secondaryRem = rl?.secondary
    ? Math.max(0, Math.min(100, Math.round(100 - rl.secondary.usedPercent)))
    : null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className="relative z-10 rounded-t-2xl border-t border-border bg-background p-4 shadow-2xl"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Gauge className="h-4 w-4 text-accent" />
            <span>环境与实时额度 · {envName}</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onRefreshUsage}
              className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="space-y-3 text-xs">
          <div className="rounded-xl border border-border bg-surface p-3.5">
            <div className="flex items-center justify-between text-muted">
              <span>连接状态</span>
              <span className="font-medium text-foreground">
                {snapshot?.state === "connected" ? "已连接" : snapshot?.state ?? "未连接"}
              </span>
            </div>
            {snapshot?.capabilities?.codexVersion && (
              <div className="mt-1.5 flex items-center justify-between text-muted">
                <span>引擎版本</span>
                <span className="font-mono text-foreground">
                  {snapshot.capabilities.codexVersion}
                </span>
              </div>
            )}
            {snapshot?.account?.account?.emailMasked && (
              <div className="mt-1.5 flex items-center justify-between text-muted">
                <span>官方账号（脱敏）</span>
                <span className="font-mono text-foreground">
                  {snapshot.account.account.emailMasked}
                  {snapshot.account.account.planType ? ` (${snapshot.account.account.planType})` : ""}
                </span>
              </div>
            )}
          </div>

          <div className="space-y-2.5 rounded-xl border border-border bg-surface p-3.5">
            <div className="font-semibold text-foreground">订阅额度窗口</div>
            {primaryRem !== null ? (
              <div>
                <div className="mb-1 flex justify-between text-muted">
                  <span>5 小时窗口</span>
                  <span className="font-mono text-foreground">剩余 {primaryRem}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-surface-elevated">
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{ width: `${primaryRem}%` }}
                  />
                </div>
              </div>
            ) : (
              <div className="text-subtle">当前环境暂未上报 5 小时额度</div>
            )}

            {secondaryRem !== null && (
              <div>
                <div className="mb-1 flex justify-between text-muted">
                  <span>每周窗口</span>
                  <span className="font-mono text-foreground">剩余 {secondaryRem}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-surface-elevated">
                  <div
                    className="h-full rounded-full bg-codex"
                    style={{ width: `${secondaryRem}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
