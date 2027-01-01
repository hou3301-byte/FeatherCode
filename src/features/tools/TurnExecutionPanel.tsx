import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ListChecks,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { ThoughtBlock, ToolActivityBlock } from "./ToolActivityBlock";
import type { DisplaySegment } from "./toolAggregator";
import type { AgentKind, TurnPlanStep } from "@/types/codex";

export type ExecutionProcessSegment = Extract<
  DisplaySegment,
  { kind: "thought" | "activityRun" | "agentMessage" | "process" }
>;

interface TurnExecutionPanelProps {
  /** 本轮专属步骤列表（仅属于当前 turn.id，绝不跨轮次复用） */
  plan: { explanation: string | null; steps: TurnPlanStep[] } | null;
  /** 本轮过程段（思考、工具调用、过程解说或合并后的 process） */
  processSegments: ExecutionProcessSegment[];
  /** 当前轮次是否正在执行 */
  isRunning: boolean;
  /** 当前轮次是否已完成且产生了最终回答（满足时自动收起，点击可回看） */
  collapsibleSummary: boolean;
  variant: "desktop" | "mobile";
  agentKind?: AgentKind;
  durationMs?: number | null;
  elapsedSec?: number;
  runningPhaseText?: string;
  onSyncThread?: () => void;
  onOpenFile: (path: string) => void;
  onOpenDiff?: () => void;
}

function summarizeProcessMetrics(segments: ExecutionProcessSegment[]): {
  toolCount: number;
  hasFailure: boolean;
  hasThoughtOrCommentary: boolean;
  contentFootprint: number;
} {
  let toolCount = 0;
  let hasFailure = false;
  let hasThoughtOrCommentary = false;
  let contentFootprint = 0;

  const inspect = (seg: ExecutionProcessSegment) => {
    if (seg.kind === "process") {
      for (const p of seg.parts) {
        inspect(p);
      }
      return;
    }
    if (seg.kind === "activityRun") {
      toolCount += seg.totalCount;
      if (seg.groups.some((g) => g.hasFailed)) hasFailure = true;
      for (const g of seg.groups) {
        for (const it of g.items) {
          contentFootprint +=
            (it.title?.length ?? 0) +
            (it.item.aggregatedOutput?.length ?? 0) +
            (it.item.status?.length ?? 0);
        }
      }
      return;
    }
    if (seg.kind === "thought") {
      hasThoughtOrCommentary = true;
      for (const it of seg.items) {
        contentFootprint += Array.isArray(it.summary) ? it.summary.join("").length : 0;
      }
      return;
    }
    if (seg.kind === "agentMessage") {
      hasThoughtOrCommentary = true;
      contentFootprint += seg.item.text?.length ?? 0;
    }
  };

  for (const s of segments) inspect(s);
  return { toolCount, hasFailure, hasThoughtOrCommentary, contentFootprint };
}

function isStepDone(status: string): boolean {
  const s = status.toLowerCase();
  return s === "completed" || s === "done";
}

function isStepActive(status: string): boolean {
  const s = status.toLowerCase();
  return s === "inprogress" || s === "in_progress" || s === "running";
}

function isStepFailed(status: string): boolean {
  const s = status.toLowerCase();
  return s === "failed" || s === "error" || s === "cancelled" || s === "declined";
}

/**
 * 统一轮次执行工作区（桌面端 & iOS 移动端共用）：
 * - 永远渲染在「本次提问下方、本次回答顶部」；
 * - 步骤列表固定在工作区最顶部（shrink-0），下方过程区在独立视口内滚动，
 *   过程滚动绝不带动步骤列表，而滚动整个会话列表时随本轮自然上下滚动；
 * - 答复完成后自动柔和收起为单行摘要条，点击可随时回看完整步骤与过程。
 */
export const TurnExecutionPanel: React.FC<TurnExecutionPanelProps> = ({
  plan,
  processSegments,
  isRunning,
  collapsibleSummary,
  variant,
  agentKind = "codex",
  durationMs,
  elapsedSec = 0,
  runningPhaseText,
  onSyncThread,
  onOpenFile,
  onOpenDiff,
}) => {
  const steps = useMemo(() => plan?.steps ?? [], [plan?.steps]);
  const hasSteps = steps.length > 0;
  const hasProcess = processSegments.length > 0;

  // 已完成且有最终回答的轮次默认折叠；执行中、失败或无最终答复的轮次默认展开
  const [panelExpanded, setPanelExpanded] = useState(!collapsibleSummary);
  const [stepsListOpen, setStepsListOpen] = useState(true);
  const [tallViewport, setTallViewport] = useState(false);
  const [followProcessBottom, setFollowProcessBottom] = useState(true);

  const prevCollapsibleRef = useRef(collapsibleSummary);
  const userToggledPanelRef = useRef(false);
  const processScrollRef = useRef<HTMLDivElement | null>(null);
  const processContentRef = useRef<HTMLDivElement | null>(null);
  const followProcessBottomRef = useRef(true);
  const lastProcessScrollTopRef = useRef(0);
  const lastProcessScrollHeightRef = useRef(0);
  const processProgrammaticUntilRef = useRef(0);
  const processUserUpAtRef = useRef(0);

  // 当轮次从「执行中」平滑切换到「已完成且有最终答复」时，自动收起整个执行区把焦点让给回答
  useEffect(() => {
    if (prevCollapsibleRef.current !== collapsibleSummary) {
      prevCollapsibleRef.current = collapsibleSummary;
      if (collapsibleSummary) {
        userToggledPanelRef.current = false;
        setPanelExpanded(false);
      } else if (!userToggledPanelRef.current) {
        setPanelExpanded(true);
      }
    }
  }, [collapsibleSummary]);

  const metrics = useMemo(() => summarizeProcessMetrics(processSegments), [processSegments]);

  const doneCount = useMemo(() => steps.filter((s) => isStepDone(s.status)).length, [steps]);
  const allStepsDone = hasSteps && doneCount === steps.length;
  const activeStep = useMemo(
    () =>
      steps.find((s) => isStepActive(s.status)) ??
      steps.find((s) => !isStepDone(s.status)) ??
      steps[steps.length - 1] ??
      null,
    [steps]
  );
  const progressPct = hasSteps ? Math.round((doneCount / steps.length) * 100) : 0;

  const pinProcessToBottom = (smooth = false) => {
    const el = processScrollRef.current;
    if (!el) return;
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    processProgrammaticUntilRef.current = Date.now() + (smooth ? 420 : 100);
    if (smooth && typeof el.scrollTo === "function") {
      el.scrollTo({ top: maxTop, behavior: "smooth" });
    } else {
      el.scrollTop = maxTop;
    }
    lastProcessScrollTopRef.current = smooth ? el.scrollTop : maxTop;
    lastProcessScrollHeightRef.current = el.scrollHeight;
  };

  // 仅在过程视口内部自动滚动到底部，完全不带动上方的固定步骤列表
  useEffect(() => {
    if (!panelExpanded || !isRunning || !followProcessBottomRef.current || !hasProcess) return;
    pinProcessToBottom(false);
  }, [panelExpanded, isRunning, followProcessBottom, hasProcess, metrics.contentFootprint, metrics.toolCount, processSegments.length]);

  useEffect(() => {
    const content = processContentRef.current;
    if (!panelExpanded || !isRunning || !hasProcess || !content || typeof ResizeObserver === "undefined") {
      return;
    }
    const ro = new ResizeObserver(() => {
      if (followProcessBottomRef.current) pinProcessToBottom(false);
    });
    ro.observe(content);
    return () => ro.disconnect();
  }, [panelExpanded, isRunning, hasProcess]);

  const handleProcessWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY < 0) {
      processUserUpAtRef.current = Date.now();
      processProgrammaticUntilRef.current = 0;
      followProcessBottomRef.current = false;
      setFollowProcessBottom(false);
    } else if (e.deltaY > 0) {
      const el = processScrollRef.current;
      if (el && el.scrollHeight - el.scrollTop - el.clientHeight <= 24) {
        followProcessBottomRef.current = true;
        setFollowProcessBottom(true);
      }
    }
  };

  const handleProcessScroll = () => {
    const el = processScrollRef.current;
    if (!el) return;
    const prevTop = lastProcessScrollTopRef.current;
    const prevHeight = lastProcessScrollHeightRef.current;
    const curTop = el.scrollTop;
    const curHeight = el.scrollHeight;
    lastProcessScrollTopRef.current = curTop;
    lastProcessScrollHeightRef.current = curHeight;
    const now = Date.now();
    const distanceFromBottom = curHeight - curTop - el.clientHeight;
    if (now > processProgrammaticUntilRef.current && curHeight >= prevHeight - 2 && curTop < prevTop - 1) {
      processUserUpAtRef.current = now;
      followProcessBottomRef.current = false;
      setFollowProcessBottom(false);
    } else if (distanceFromBottom <= 24 && curTop > prevTop && now - processUserUpAtRef.current > 250) {
      followProcessBottomRef.current = true;
      setFollowProcessBottom(true);
    }
  };

  const jumpProcessToBottom = () => {
    followProcessBottomRef.current = true;
    setFollowProcessBottom(true);
    pinProcessToBottom(true);
  };

  if (!hasSteps && !hasProcess && !isRunning) return null;

  // 执行刚刚开始、尚未收到步骤或过程输出时：展示轻盈克制的单行状态提示，不画空盒子
  if (isRunning && !hasSteps && !hasProcess) {
    return (
      <div className="my-2 flex items-center justify-between gap-2 py-1 text-[12.5px] text-muted">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`fc-pulse-dot h-2 w-2 shrink-0 rounded-full ${
              agentKind === "agy" ? "bg-accent" : "bg-codex"
            }`}
          />
          <span className="truncate font-medium text-foreground/85">
            {runningPhaseText || `${agentKind === "acp"?"ACP":agentKind === "agy" ? "AGY" : "Codex"} 正在思考中…`}
          </span>
          {elapsedSec > 0 && (
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-subtle">
              {elapsedSec >= 60
                ? `${Math.floor(elapsedSec / 60)}m ${elapsedSec % 60}s`
                : `${elapsedSec}s`}
            </span>
          )}
        </div>
        {onSyncThread && (
          <button
            type="button"
            onClick={onSyncThread}
            title="从服务端同步当前会话最新状态"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
          >
            <RefreshCw className="h-3 w-3" />
            <span>同步状态</span>
          </button>
        )}
      </div>
    );
  }

  const accentBarClass =
    allStepsDone ? "bg-success" : agentKind === "agy" ? "bg-accent" : "bg-codex";
  const accentTextClass = agentKind === "agy" ? "text-accent" : "text-codex";
  const accentDotClass = agentKind === "agy" ? "bg-accent" : "bg-codex";

  const summaryLabel = (() => {
    if (hasProcess) {
      return metrics.hasThoughtOrCommentary ? "思考过程" : "执行过程";
    }
    return `已完成 ${doneCount}/${steps.length} 步`;
  })();

  const formattedDuration =
    typeof durationMs === "number" && durationMs > 0
      ? `${(durationMs / 1000).toFixed(1)}s`
      : null;

  const processMaxHeightClass = tallViewport
    ? "max-h-[65vh]"
    : variant === "mobile"
      ? "max-h-[210px]"
      : "max-h-[300px]";

  const stepsMaxHeightClass = variant === "mobile" ? "max-h-[148px]" : "max-h-[188px]";

  // 保持可折叠触发按钮在展开/收起间复用同一个 DOM 节点，保留键盘焦点并避免重挂载抖动
  return (
    <div
      data-execution-panel="true"
      className={
        panelExpanded
          ? "my-2 flex min-w-0 max-w-full flex-col overflow-hidden rounded-2xl border border-border/80 bg-surface-elevated/45"
          : "my-1.5 min-w-0"
      }
    >
      {collapsibleSummary && (
        <div
          className={
            panelExpanded
              ? "flex shrink-0 items-center justify-between gap-2 border-b border-border/65 bg-surface/55 px-3 py-1.5"
              : "flex items-center"
          }
        >
          <button
            type="button"
            aria-expanded={panelExpanded}
            onClick={() => {
              userToggledPanelRef.current = true;
              setPanelExpanded((v) => !v);
            }}
            className={
              panelExpanded
                ? "inline-flex min-w-0 flex-1 items-center gap-1.5 text-left text-[12.5px] font-medium text-foreground/90 transition-colors hover:text-foreground"
                : "group -ml-1.5 inline-flex max-w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[13px] text-muted transition-colors hover:bg-surface-hover/75 hover:text-foreground active:scale-[0.99]"
            }
          >
            <ChevronRight
              aria-hidden="true"
              className={`size-3.5 shrink-0 text-subtle motion-safe:transition-transform ${
                panelExpanded ? "rotate-90" : "group-hover:text-foreground"
              }`}
            />
            {!panelExpanded && hasSteps && allStepsDone && (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
            )}
            <span className={panelExpanded ? "" : "font-medium text-muted group-hover:text-foreground"}>
              {summaryLabel}
            </span>
            {hasSteps && hasProcess && (
              <span className="text-[12px] font-normal tabular-nums text-subtle">
                · {doneCount}/{steps.length} 步
              </span>
            )}
            {metrics.toolCount > 0 && (
              <span className="text-[12px] font-normal tabular-nums text-subtle">
                · {metrics.toolCount} 次工具调用
              </span>
            )}
            {metrics.hasFailure && (
              <span className="text-[11.5px] font-normal text-warning">· 部分调用未完成</span>
            )}
            {!panelExpanded && formattedDuration && (
              <span className="font-mono text-[11.5px] tabular-nums text-subtle/85">
                · {formattedDuration}
              </span>
            )}
          </button>
          {panelExpanded && hasProcess && (
            <button
              type="button"
              onClick={() => setTallViewport((v) => !v)}
              title={tallViewport ? "恢复紧凑过程高度" : "展开更大过程视野"}
              className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              {tallViewport ? (
                <Minimize2 className="h-3 w-3" />
              ) : (
                <Maximize2 className="h-3 w-3" />
              )}
              <span className="hidden sm:inline">{tallViewport ? "收紧" : "放大"}</span>
            </button>
          )}
        </div>
      )}

      {/* 固定区域：本轮任务步骤清单（固定在本次回答顶部，下方过程滚动绝不带动它） */}
      {panelExpanded && hasSteps && (
        <div
          data-pinned-steps="true"
          className={`shrink-0 bg-surface/80 ${hasProcess || isRunning ? "border-b border-border/70" : ""}`}
        >
          <div className="flex items-center justify-between gap-2 px-3.5 py-2">
            <button
              type="button"
              onClick={() => setStepsListOpen((v) => !v)}
              aria-expanded={stepsListOpen}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
            >
              {isRunning && !allStepsDone ? (
                <Loader2 className={`h-3.5 w-3.5 shrink-0 animate-spin ${accentTextClass}`} />
              ) : allStepsDone ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
              ) : (
                <ListChecks className="h-3.5 w-3.5 shrink-0 text-muted" />
              )}
              <span className="shrink-0 text-[12.5px] font-semibold text-foreground">
                执行步骤
              </span>
              <span className="shrink-0 rounded-md bg-surface-elevated px-1.5 py-0.2 font-mono text-[11px] font-medium tabular-nums text-muted">
                {doneCount}/{steps.length}
              </span>
              {!stepsListOpen && activeStep && (
                <span className="min-w-0 truncate text-[12px] text-muted">
                  {activeStep.step}
                </span>
              )}
            </button>

            <div className="flex shrink-0 items-center gap-2">
              {!collapsibleSummary && hasProcess && (
                <button
                  type="button"
                  onClick={() => setTallViewport((v) => !v)}
                  title={tallViewport ? "恢复紧凑过程高度" : "展开更大过程视野"}
                  className="rounded-md p-1 text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
                >
                  {tallViewport ? (
                    <Minimize2 className="h-3 w-3" />
                  ) : (
                    <Maximize2 className="h-3 w-3" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setStepsListOpen((v) => !v)}
                aria-label={stepsListOpen ? "收起步骤列表" : "展开步骤列表"}
                className="rounded-md p-1 text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <ChevronDown
                  className={`h-3.5 w-3.5 motion-safe:transition-transform ${
                    stepsListOpen ? "" : "-rotate-90"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* 极细 2px 进度条 */}
          <div className="h-[2px] w-full bg-border/45">
            <div
              className={`h-full transition-all duration-300 ${accentBarClass}`}
              style={{
                width: `${
                  allStepsDone ? 100 : Math.max(isRunning ? 8 : 0, progressPct)
                }%`,
              }}
            />
          </div>

          {stepsListOpen && (
            <div
              className={`${stepsMaxHeightClass} overflow-y-auto px-3 py-2`}
              style={{ WebkitOverflowScrolling: "touch" }}
            >
              {plan?.explanation && (
                <p className="mb-1.5 px-1 text-[11.5px] leading-relaxed text-muted">
                  {plan.explanation}
                </p>
              )}
              <ol className="space-y-1">
                {steps.map((st, idx) => {
                  const done = isStepDone(st.status);
                  const active = isRunning && isStepActive(st.status);
                  const failed = isStepFailed(st.status);
                  return (
                    <li
                      key={`${idx}-${st.step}`}
                      className={`flex items-start gap-2 rounded-lg px-2 py-1 text-[12.5px] leading-snug transition-colors ${
                        active ? "bg-surface-elevated/90 font-medium text-foreground" : ""
                      }`}
                    >
                      {done ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                      ) : active ? (
                        <Loader2
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin ${accentTextClass}`}
                        />
                      ) : failed ? (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
                      ) : (
                        <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-border-strong" />
                      )}
                      <span
                        className={
                          done
                            ? "text-muted"
                            : active
                              ? "text-foreground"
                              : failed
                                ? "text-danger"
                                : "text-subtle"
                        }
                      >
                        {st.step}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </div>
      )}

      {/* 下方独立过程滚动区：只在步骤下方滚动，不带动步骤列表；边缘滚完自然衔接整个会话列表 */}
      {panelExpanded && hasProcess && (
        <div className="relative min-w-0">
          <div
            ref={processScrollRef}
            onScroll={handleProcessScroll}
            onWheel={handleProcessWheel}
            data-process-scroll-area="true"
            className={`fc-process ${processMaxHeightClass} min-w-0 overflow-y-auto overflow-x-hidden px-3 py-2.5 text-[12.5px] leading-relaxed [overflow-anchor:none]`}
            style={{ WebkitOverflowScrolling: "touch" }}
          >
            <div ref={processContentRef} className="space-y-1.5">
              {processSegments.map((seg) => {
                if (seg.kind === "process") {
                  return (
                    <React.Fragment key={seg.id}>
                      {seg.parts.map((part) => {
                        if (part.kind === "activityRun") {
                          return (
                            <ToolActivityBlock
                              key={part.id}
                              groups={part.groups}
                              totalCount={part.totalCount}
                              hasRunning={false}
                              defaultExpanded={part.totalCount <= 4}
                              flat
                              onOpenFile={onOpenFile}
                              onOpenDiff={onOpenDiff}
                            />
                          );
                        }
                        if (part.kind === "agentMessage") {
                          return (
                            <div
                              key={part.item.id}
                              className="border-l border-border-strong/70 py-0.5 pl-3 text-[12.5px] leading-relaxed text-muted"
                            >
                              <MarkdownRenderer
                                content={part.item.text ?? ""}
                                onFileClick={onOpenFile}
                              />
                            </div>
                          );
                        }
                        return (
                          <div
                            key={part.id}
                            className="space-y-1.5 border-l border-border-strong/70 py-0.5 pl-3 text-[12.5px] leading-relaxed text-muted"
                          >
                            {part.items.map((item) => (
                              <p key={item.id} className="whitespace-pre-wrap break-words">
                                {item.summary?.join("\n\n")}
                              </p>
                            ))}
                          </div>
                        );
                      })}
                    </React.Fragment>
                  );
                }

                if (seg.kind === "thought") {
                  return (
                    <ThoughtBlock
                      key={seg.id}
                      items={seg.items}
                      isRunning={isRunning && seg.isRunning}
                      compact
                    />
                  );
                }

                if (seg.kind === "activityRun") {
                  return (
                    <ToolActivityBlock
                      key={seg.id}
                      groups={seg.groups}
                      totalCount={seg.totalCount}
                      hasRunning={isRunning && seg.hasRunning}
                      defaultExpanded={seg.hasRunning || seg.totalCount <= 3}
                      flat
                      onOpenFile={onOpenFile}
                      onOpenDiff={onOpenDiff}
                    />
                  );
                }

                if (seg.kind === "agentMessage" && seg.item.text) {
                  return (
                    <div
                      key={seg.item.id}
                      className="border-l border-border-strong/70 py-0.5 pl-3 text-[12.5px] leading-relaxed text-muted"
                    >
                      <MarkdownRenderer
                        content={seg.item.text}
                        isStreaming={isRunning}
                        onFileClick={onOpenFile}
                      />
                    </div>
                  );
                }

                return null;
              })}
            </div>
          </div>

          {/* 过程区手动上翻时浮现柔和「跟随最新」按钮 */}
          {isRunning && !followProcessBottom && (
            <button
              type="button"
              onClick={jumpProcessToBottom}
              className="absolute right-3 bottom-2 inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface/95 px-2.5 py-1 text-[11px] font-medium text-foreground shadow-sm backdrop-blur-xs transition-colors hover:bg-surface-hover"
            >
              <ArrowDown className="h-3 w-3" />
              <span>跟随最新</span>
            </button>
          )}
        </div>
      )}

      {/* 执行中实时状态底栏 */}
      {panelExpanded && isRunning && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 bg-surface/60 px-3.5 py-1.5 text-[11.5px] text-muted">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`fc-pulse-dot h-1.5 w-1.5 shrink-0 rounded-full ${accentDotClass}`} />
            <span className="truncate font-medium text-foreground/85">
              {runningPhaseText || `${agentKind === "acp"?"ACP":agentKind === "agy" ? "AGY" : "Codex"} 正在执行任务…`}
            </span>
            {elapsedSec > 0 && (
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-subtle">
                {elapsedSec >= 60
                  ? `${Math.floor(elapsedSec / 60)}m ${elapsedSec % 60}s`
                  : `${elapsedSec}s`}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!hasSteps && hasProcess && (
              <button
                type="button"
                onClick={() => setTallViewport((v) => !v)}
                title={tallViewport ? "恢复紧凑过程高度" : "展开更大过程视野"}
                className="rounded-md p-1 text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                {tallViewport ? (
                  <Minimize2 className="h-3 w-3" />
                ) : (
                  <Maximize2 className="h-3 w-3" />
                )}
              </button>
            )}
            {onSyncThread && (
              <button
                type="button"
                onClick={onSyncThread}
                title="从服务端同步当前会话最新状态"
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <RefreshCw className="h-3 w-3" />
                <span>同步</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
