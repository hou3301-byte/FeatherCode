import React, { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Gauge, Minimize2, RefreshCw } from "lucide-react";
import { formatNumberCompact, formatResetTime } from "@/i18n/zhCN";
import type { AccountPayload, RateLimitsPayload, ThreadTokenUsage } from "@/types/codex";

interface UsagePopoverProps {
  account: AccountPayload | null;
  rateLimits: RateLimitsPayload | null;
  tokenUsage: ThreadTokenUsage | null;
  supportsRateLimits: boolean;
  onRefresh: () => void | Promise<void>;
  onCompact?: () => void;
}

function ProgressBar({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, percent));
  const color =
    clamped >= 90 ? "bg-danger" : clamped >= 75 ? "bg-warning" : "bg-accent";
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-elevated">
      <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${clamped}%` }} />
    </div>
  );
}

export const UsagePopover: React.FC<UsagePopoverProps> = ({
  account,
  rateLimits,
  tokenUsage,
  supportsRateLimits,
  onRefresh,
  onCompact,
}) => {
  const [refreshing, setRefreshing] = useState(false);

  const triggerRefresh = () => {
    if (!supportsRateLimits) return;
    const result = onRefresh();
    if (result && typeof (result as Promise<void>).finally === "function") {
      setRefreshing(true);
      void (result as Promise<void>).finally(() => setRefreshing(false));
    }
  };

  const primary = rateLimits?.rateLimits?.primary;
  const secondary = rateLimits?.rateLimits?.secondary;
  const remainingPrimary = primary ? Math.max(0, 100 - primary.usedPercent) : null;

  const ctxUsed = tokenUsage?.last?.totalTokens ?? tokenUsage?.total?.totalTokens ?? null;
  const ctxWindow = tokenUsage?.modelContextWindow ?? null;
  const ctxPct =
    ctxUsed != null && ctxWindow && ctxWindow > 0
      ? Math.min(100, Math.round((ctxUsed / ctxWindow) * 100))
      : null;

  const extraBuckets = Object.entries(rateLimits?.rateLimitsByLimitId ?? {}).filter(
    ([id, bucket]) => id !== "codex" && bucket != null
  );

  return (
    <Popover.Root
      onOpenChange={(open) => {
        if (open) triggerRefresh();
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
          title="查看账号额度与上下文占用"
        >
          <Gauge className="h-3.5 w-3.5 text-subtle" />
          {ctxPct !== null && (
            <span className="hidden font-mono text-[11px] @[680px]:inline">上下文 {ctxPct}%</span>
          )}
          {remainingPrimary !== null ? (
            <span
              className={`hidden font-mono text-[11px] @[530px]:inline ${
                remainingPrimary <= 10 ? "font-medium text-danger" : ""
              }`}
            >
              5h 剩 {remainingPrimary}%
            </span>
          ) : (
            <span className="hidden text-[12px] text-muted @[530px]:inline">
              {supportsRateLimits ? "额度" : "额度暂不可用"}
            </span>
          )}
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          className="fc-popover-card z-50 w-80 rounded-2xl border border-border bg-surface p-4 text-xs outline-none"
        >
          <div className="mb-3 flex items-center justify-between">
            <div>
              <div className="font-semibold text-foreground">额度与上下文</div>
              <div className="text-[11px] text-subtle">
                {account?.account?.emailMasked
                  ? `${account.account.emailMasked} · ${account.account.planType ?? account.account.type ?? ""}`
                  : "由官方 Codex CLI 提供认证"}
              </div>
            </div>
            <button
              type="button"
              onClick={triggerRefresh}
              disabled={refreshing}
              className="rounded p-1 text-muted hover:bg-surface-hover hover:text-foreground disabled:opacity-60"
              title="刷新额度"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            </button>
          </div>

          {/* 额度信息 */}
          <div className="space-y-2.5 border-b border-border pb-3">
            {!supportsRateLimits ? (
              <div className="text-subtle">当前 Codex 版本或账号协议暂不支持额度查询</div>
            ) : primary || secondary ? (
              <>
                {primary && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-muted">
                        {primary.windowDurationMins
                          ? `${Math.round(primary.windowDurationMins / 60)} 小时窗口`
                          : "5 小时额度"}
                      </span>
                      <span className="font-mono text-foreground">
                        剩余 {Math.max(0, 100 - primary.usedPercent)}%
                      </span>
                    </div>
                    <ProgressBar percent={primary.usedPercent} />
                    <div className="text-[11px] text-subtle">
                      已用 {primary.usedPercent}% · 预计 {formatResetTime(primary.resetsAt)} 恢复
                    </div>
                  </div>
                )}

                {secondary && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-muted">每周额度</span>
                      <span className="font-mono text-foreground">
                        剩余 {Math.max(0, 100 - secondary.usedPercent)}%
                      </span>
                    </div>
                    <ProgressBar percent={secondary.usedPercent} />
                    <div className="text-[11px] text-subtle">
                      已用 {secondary.usedPercent}% · 预计 {formatResetTime(secondary.resetsAt)} 恢复
                    </div>
                  </div>
                )}

                {extraBuckets.map(([limitId, bucket]) =>
                  bucket?.primary ? (
                    <div key={limitId} className="space-y-1 pt-1">
                      <div className="flex items-center justify-between">
                        <span className="text-muted">
                          独立额度 · {bucket.limitName || limitId}
                        </span>
                        <span className="font-mono text-foreground">
                          剩余 {Math.max(0, 100 - bucket.primary.usedPercent)}%
                        </span>
                      </div>
                      <ProgressBar percent={bucket.primary.usedPercent} />
                    </div>
                  ) : null
                )}
              </>
            ) : (
              <div className="text-subtle">暂无额度快照，点击右上角刷新</div>
            )}
          </div>

          {/* 上下文 Token 详情 */}
          <div className="space-y-2 pt-3">
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">当前会话上下文</span>
              {onCompact && (
                <button
                  type="button"
                  onClick={onCompact}
                  className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px] text-muted hover:bg-surface-hover hover:text-foreground"
                >
                  <Minimize2 className="h-3 w-3" />
                  压缩上下文
                </button>
              )}
            </div>

            {tokenUsage ? (
              <>
                {ctxPct !== null && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-muted">窗口占用</span>
                      <span className="font-mono text-foreground">
                        {formatNumberCompact(ctxUsed)} / {formatNumberCompact(ctxWindow)} ({ctxPct}%)
                      </span>
                    </div>
                    <ProgressBar percent={ctxPct} />
                  </div>
                )}
                <div className="grid grid-cols-2 gap-1.5 rounded bg-surface-elevated p-2 font-mono text-[11px]">
                  <div className="text-subtle">输入 Token</div>
                  <div className="text-right text-foreground">
                    {formatNumberCompact(tokenUsage.total.inputTokens)}
                  </div>
                  <div className="text-subtle">缓存命中</div>
                  <div className="text-right text-foreground">
                    {formatNumberCompact(tokenUsage.total.cachedInputTokens)}
                  </div>
                  <div className="text-subtle">输出 Token</div>
                  <div className="text-right text-foreground">
                    {formatNumberCompact(tokenUsage.total.outputTokens)}
                  </div>
                  {tokenUsage.total.reasoningOutputTokens ? (
                    <>
                      <div className="text-subtle">推理输出</div>
                      <div className="text-right text-foreground">
                        {formatNumberCompact(tokenUsage.total.reasoningOutputTokens)}
                      </div>
                    </>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="text-[11px] text-subtle">发送消息后将实时显示当前上下文 Token 占用</div>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};
