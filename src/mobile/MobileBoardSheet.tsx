import React, { useMemo, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Folder,
  Layers,
  Play,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { AgentIcon } from "@/components/AgentIcon";
import type { Board, Flow } from "@/features/overview/flows";
import { formatMessageTime } from "@/i18n/zhCN";
import type { EnvConnectionSnapshot, EnvProfile, WorkspaceProject } from "@/types/codex";

type LaneId = "todo" | "doing" | "review" | "done";

const LANES: Array<{ id: LaneId; label: string; dot: string }> = [
  { id: "todo", label: "待执行", dot: "bg-subtle" },
  { id: "doing", label: "进行中", dot: "bg-accent" },
  { id: "review", label: "待验收", dot: "bg-warning" },
  { id: "done", label: "已完成", dot: "bg-success" },
];

function laneOfFlow(f: Flow): LaneId | null {
  if (f.state === "template") return null;
  if (f.state === "draft") return "todo";
  if (f.state === "active" || f.state === "paused") return "doing";
  if (f.state === "review") return "review";
  return "done";
}

function boardKeyOf(env: string, cwd: string): string {
  return `${env}:${cwd.replace(/\/+$/, "") || "/"}`;
}

function flowBoardKey(f: Flow): string {
  if (f.boardId) return f.boardId;
  const first = f.steps[0];
  return first ? boardKeyOf(first.env, first.cwd) : "default";
}

interface MobileBoardViewProps {
  profiles: EnvProfile[];
  snapshots: Record<string, EnvConnectionSnapshot>;
  projectsByEnv: Record<string, WorkspaceProject[]>;
  activeEnvId: string | null;
  activeCwd: string | null;
  boards: Board[];
  flows: Flow[];
  loading: boolean;
  onSaveFlows: (nextBoards: Board[], nextFlows: Flow[]) => Promise<void>;
  onLaunchCard: (flow: Flow) => Promise<void>;
  onOpenThread: (envId: string, threadId: string) => void;
}

export const MobileBoardView: React.FC<MobileBoardViewProps> = ({
  profiles,
  snapshots,
  projectsByEnv,
  activeEnvId,
  activeCwd,
  boards,
  flows,
  loading,
  onSaveFlows,
  onLaunchCard,
  onOpenThread,
}) => {
  const [selectedBoardId, setSelectedBoardId] = useState("");
  const [lane, setLane] = useState<LaneId>("todo");
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const allBoards = useMemo(() => {
    const map = new Map<string, Board>();
    for (const b of boards) map.set(b.id, b);
    for (const f of flows) {
      if (f.state === "template" || !f.steps.length) continue;
      const key = flowBoardKey(f);
      if (!map.has(key)) {
        const s = f.steps[0];
        const name = s.cwd.replace(/\/+$/, "").split("/").pop() || "项目看板";
        map.set(key, { id: key, name, env: s.env, cwd: s.cwd });
      }
    }
    const env = activeEnvId || profiles[0]?.id || "";
    const cwd =
      activeCwd ||
      (env ? projectsByEnv[env]?.[0]?.path : undefined) ||
      profiles.find((p) => p.id === env)?.defaultCwd ||
      "";
    if (env && cwd) {
      const curId = boardKeyOf(env, cwd);
      if (!map.has(curId)) {
        map.set(curId, {
          id: curId,
          name: cwd.replace(/\/+$/, "").split("/").pop() || "当前项目",
          env,
          cwd,
        });
      }
    }
    return [...map.values()];
  }, [boards, flows, activeEnvId, activeCwd, profiles, projectsByEnv]);

  const currentBoard = useMemo(
    () => allBoards.find((b) => b.id === selectedBoardId) ?? allBoards[0] ?? null,
    [allBoards, selectedBoardId]
  );

  const boardCards = useMemo(() => {
    if (!currentBoard) return [];
    return flows
      .filter((f) => f.state !== "template" && flowBoardKey(f) === currentBoard.id)
      .sort((a, b) => b.time - a.time);
  }, [flows, currentBoard]);

  const laneCounts = useMemo(() => {
    const counts: Record<LaneId, number> = { todo: 0, doing: 0, review: 0, done: 0 };
    for (const f of boardCards) {
      const l = laneOfFlow(f);
      if (l) counts[l] += 1;
    }
    return counts;
  }, [boardCards]);

  const visibleCards = useMemo(
    () => boardCards.filter((f) => laneOfFlow(f) === lane),
    [boardCards, lane]
  );

  const profileFor = (envId: string) => profiles.find((p) => p.id === envId);

  const handleQuickAdd = async () => {
    if (!currentBoard) return;
    const t = title.trim();
    const p = prompt.trim() || t;
    if (!t) return;
    setError("");
    setBusyId("add");
    try {
      const card: Flow = {
        id: crypto.randomUUID(),
        boardId: currentBoard.id,
        title: t,
        input: p,
        state: "draft",
        time: Date.now(),
        results: {},
        steps: [
          {
            name: "执行",
            env: currentBoard.env,
            cwd: currentBoard.cwd,
            model: "",
            prompt: "{{输入}}",
            write: true,
          },
        ],
      };
      const nextBoards = boards.some((b) => b.id === currentBoard.id)
        ? boards
        : [currentBoard, ...boards];
      await onSaveFlows(nextBoards, [card, ...flows]);
      setTitle("");
      setPrompt("");
      setAdding(false);
      setLane("todo");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const updateCardState = async (card: Flow, nextState: Flow["state"]) => {
    setError("");
    setBusyId(card.id);
    try {
      const updated = flows.map((f) =>
        f.id === card.id ? { ...f, state: nextState, time: Date.now() } : f
      );
      await onSaveFlows(boards, updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const removeCard = async (cardId: string) => {
    setError("");
    setBusyId(cardId);
    try {
      await onSaveFlows(
        boards,
        flows.filter((f) => f.id !== cardId)
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const handleRun = async (card: Flow) => {
    setError("");
    setBusyId(card.id);
    try {
      await onLaunchCard(card);
      setLane("doing");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !allBoards.length) {
    return <div className="py-12 text-center text-xs text-subtle">正在同步项目看板…</div>;
  }

  if (!currentBoard) {
    return (
      <div className="py-12 text-center text-xs text-subtle">
        请先选择或连接工作项目以启用项目看板
      </div>
    );
  }

  const boardProfile = profileFor(currentBoard.env);
  const boardConnected = snapshots[currentBoard.env]?.state === "connected";

  return (
    <div className="space-y-3 pt-3">
      {/* 看板选择器与快速加卡 */}
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-border bg-surface px-2.5 py-1.5">
          <Folder className="size-3.5 shrink-0 text-subtle" />
          <select
            aria-label="选择项目看板"
            value={currentBoard.id}
            onChange={(e) => setSelectedBoardId(e.target.value)}
            className="min-w-0 flex-1 truncate bg-transparent text-xs font-medium text-foreground outline-none"
          >
            {allBoards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} · {profileFor(b.env)?.name ?? b.env}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-accent px-3 py-1.5 text-xs font-medium text-accent-fg active:opacity-85"
        >
          <Plus className="size-3.5" />
          新卡片
        </button>
      </div>

      {/* 快速加卡表单 */}
      {adding && (
        <div className="space-y-2 rounded-2xl border border-border bg-surface p-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="任务标题（如：修复登录超时）"
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground outline-none focus:border-accent"
          />
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="详细说明（留空默认同标题）"
            className="w-full resize-none rounded-xl border border-border bg-background px-3 py-2 text-xs leading-relaxed text-foreground outline-none focus:border-accent"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] text-subtle">
              {boardProfile?.name ?? currentBoard.env} · {currentBoard.name}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAdding(false)}
                className="rounded-lg px-2.5 py-1 text-xs text-muted hover:bg-surface-hover"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!title.trim() || busyId === "add"}
                onClick={() => void handleQuickAdd()}
                className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-accent-fg disabled:opacity-45"
              >
                添加
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      {/* 四列分段胶囊 */}
      <div className="grid grid-cols-4 gap-1 rounded-xl bg-surface p-1">
        {LANES.map((item) => {
          const active = lane === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => setLane(item.id)}
              className={`flex items-center justify-center gap-1 whitespace-nowrap rounded-lg py-1.5 text-[11.5px] font-medium transition-all ${
                active
                  ? "bg-background text-foreground shadow-2xs ring-1 ring-border/70"
                  : "text-muted"
              }`}
            >
              <span className={`size-1.5 rounded-full ${item.dot}`} />
              <span>{item.label}</span>
              <span className="font-mono text-[10.5px] text-subtle">{laneCounts[item.id]}</span>
            </button>
          );
        })}
      </div>

      {/* 当前列卡片列表 */}
      {visibleCards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border py-10 text-center text-xs text-subtle">
          「{LANES.find((l) => l.id === lane)?.label}」暂无任务卡片
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleCards.map((card) => {
            const firstStep = card.steps[0];
            const firstRes = card.results[0];
            const latestThread = Object.values(card.results)
              .reverse()
              .find((r) => r.thread)?.thread;
            const tInfo = formatMessageTime(card.time);
            const busy = busyId === card.id;
            return (
              <div
                key={card.id}
                className="rounded-2xl border border-border bg-surface p-3.5 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-semibold text-foreground">{card.title}</div>
                    {card.input && card.input !== card.title && (
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">
                        {card.input}
                      </p>
                    )}
                  </div>
                  {tInfo && (
                    <span className="shrink-0 font-mono text-[10.5px] text-subtle" title={tInfo.full}>
                      {tInfo.short}
                    </span>
                  )}
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-subtle">
                  {firstStep && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-background px-2 py-0.5">
                      <AgentIcon
                        kind={profileFor(firstStep.env)?.agentKind ?? "codex"}
                        className="size-3"
                      />
                      <span>{card.steps.length > 1 ? `${card.steps.length} 步小队` : firstStep.name}</span>
                    </span>
                  )}
                  {firstRes?.error && (
                    <span className="truncate text-danger">{firstRes.error}</span>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5 border-t border-border/70 pt-2.5">
                  {latestThread && firstStep && (
                    <button
                      type="button"
                      onClick={() => onOpenThread(firstStep.env, latestThread)}
                      className="mr-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-accent active:bg-accent-subtle"
                    >
                      查看会话
                      <ArrowRight className="size-3" />
                    </button>
                  )}

                  {lane === "todo" && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void removeCard(card.id)}
                        className="rounded-lg p-1.5 text-subtle hover:text-danger"
                        aria-label="删除卡片"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy || !boardConnected}
                        onClick={() => void handleRun(card)}
                        className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg disabled:opacity-45"
                      >
                        <Play className="size-3" />
                        开始执行
                      </button>
                    </>
                  )}

                  {lane === "doing" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void updateCardState(card, "review")}
                      className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-foreground"
                    >
                      移至待验收
                    </button>
                  )}

                  {lane === "review" && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void updateCardState(card, "draft")}
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-muted"
                      >
                        <RotateCcw className="size-3" />
                        退回修改
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void updateCardState(card, "done")}
                        className="inline-flex items-center gap-1 rounded-lg bg-success px-2.5 py-1 text-xs font-medium text-white"
                      >
                        <CheckCircle2 className="size-3" />
                        验收完成
                      </button>
                    </>
                  )}

                  {lane === "done" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void updateCardState(card, "draft")}
                      className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-muted"
                    >
                      <RotateCcw className="size-3" />
                      重新打开
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface MobileSquadViewProps {
  profiles: EnvProfile[];
  snapshots: Record<string, EnvConnectionSnapshot>;
  activeEnvId: string | null;
  activeCwd: string | null;
  flows: Flow[];
  onLaunchSquad: (name: string, goal: string, mode: "relay" | "parallel") => Promise<void>;
  onOpenThread: (envId: string, threadId: string) => void;
}

export const MobileSquadView: React.FC<MobileSquadViewProps> = ({
  profiles,
  snapshots,
  activeEnvId,
  activeCwd,
  flows,
  onLaunchSquad,
  onOpenThread,
}) => {
  const [goal, setGoal] = useState("");
  const [mode, setMode] = useState<"relay" | "parallel">("relay");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const squadRuns = useMemo(
    () =>
      flows
        .filter((f) => f.state !== "template" && f.steps.length > 1)
        .sort((a, b) => b.time - a.time),
    [flows]
  );

  const templates = useMemo(
    () => flows.filter((f) => f.state === "template"),
    [flows]
  );

  const connected = Boolean(activeEnvId && snapshots[activeEnvId]?.state === "connected");
  const activeProfile = profiles.find((p) => p.id === activeEnvId);

  const handleStart = async () => {
    if (!goal.trim() || !connected) return;
    setError("");
    setBusy(true);
    try {
      await onLaunchSquad(
        mode === "relay" ? "接力小队" : "并行小队",
        goal.trim(),
        mode
      );
      setGoal("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 pt-3">
      {/* 快速派发小队任务 */}
      <div className="space-y-2.5 rounded-2xl border border-border bg-surface p-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Layers className="size-3.5 text-accent" />
            <span>快速发起小队协作</span>
          </div>
          <div className="flex gap-1 rounded-lg bg-background p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setMode("relay")}
              className={`rounded-md px-2 py-0.5 ${mode === "relay" ? "bg-surface font-medium text-foreground shadow-2xs" : "text-muted"}`}
            >
              接力审查
            </button>
            <button
              type="button"
              onClick={() => setMode("parallel")}
              className={`rounded-md px-2 py-0.5 ${mode === "parallel" ? "bg-surface font-medium text-foreground shadow-2xs" : "text-muted"}`}
            >
              并行对比
            </button>
          </div>
        </div>
        <textarea
          rows={2}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="输入小队目标，将按当前环境与项目创建卡片并启动首步…"
          className="w-full resize-none rounded-xl border border-border bg-background px-3 py-2 text-xs leading-relaxed text-foreground outline-none focus:border-accent"
        />
        {error && <p className="text-xs text-danger">{error}</p>}
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[11px] text-subtle">
            {activeProfile?.name ?? "未选择环境"} · {activeCwd?.split("/").pop() || "默认目录"}
          </span>
          <button
            type="button"
            disabled={busy || !goal.trim() || !connected}
            onClick={() => void handleStart()}
            className="inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-1.5 text-xs font-medium text-accent-fg disabled:opacity-45"
          >
            <Play className="size-3" />
            派发执行
          </button>
        </div>
      </div>

      {/* 已保存的小队模板 */}
      {templates.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-semibold text-muted">小队模板 · {templates.length}</h3>
          <div className="space-y-2">
            {templates.map((tpl) => (
              <div key={tpl.id} className="rounded-2xl border border-border bg-surface p-3">
                <div className="text-xs font-semibold text-foreground">{tpl.title}</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {tpl.steps.map((s, idx) => (
                    <span
                      key={idx}
                      className="rounded-md bg-background px-2 py-0.5 text-[10.5px] text-muted"
                    >
                      {idx + 1}. {s.name}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 多步骤小队执行记录 */}
      <section className="space-y-2">
        <h3 className="text-xs font-semibold text-muted">多步小队记录 · {squadRuns.length}</h3>
        {squadRuns.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border py-8 text-center text-xs text-subtle">
            暂无多步骤小队运行记录
          </div>
        ) : (
          squadRuns.map((f) => (
            <div key={f.id} className="space-y-2 rounded-2xl border border-border bg-surface p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-foreground">{f.title}</span>
                <span className="rounded-full bg-background px-2 py-0.5 text-[10.5px] text-muted">
                  {f.state === "done"
                    ? "已完成"
                    : f.state === "review"
                      ? "待验收"
                      : f.state === "active"
                        ? "执行中"
                        : f.state === "paused"
                          ? "已暂停"
                          : "待执行"}
                </span>
              </div>
              <div className="space-y-1">
                {f.steps.map((s, idx) => {
                  const res = f.results[idx];
                  return (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-2 rounded-lg bg-background px-2.5 py-1.5 text-[11.5px]"
                    >
                      <span className="truncate text-foreground">
                        {idx + 1}. {s.name}
                      </span>
                      {res?.thread ? (
                        <button
                          type="button"
                          onClick={() => onOpenThread(s.env, res.thread!)}
                          className="inline-flex shrink-0 items-center gap-0.5 text-accent"
                        >
                          查看
                          <ArrowRight className="size-3" />
                        </button>
                      ) : (
                        <span className="shrink-0 text-subtle">
                          {res?.state === "done"
                            ? "完成"
                            : res?.state === "running"
                              ? "运行中"
                              : res?.state === "error"
                                ? "失败"
                                : "等待"}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
};
