import { useState, useEffect } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { listen } from "@tauri-apps/api/event";
import {
  LayoutDashboard,
  Layers,
  Clock3,
  Gauge,
  X,
  Search,
  RefreshCw,
  Columns3,
  List,
  ChevronDown,
  Folder,
  Inbox,
} from "lucide-react";
import { boardOf, projectBoard, ProjectBoard } from "./ProjectBoard";
import { Squad } from "./Squad";
import { useAppStore } from "@/stores/useAppStore";
import { isTauriRuntime } from "@/services/codexService";
import { ApprovalBanner } from "@/features/approvals/ApprovalBanner";
import { Quota, taskRows, type Source } from "./Overview";
import { Actor, Editor, Inspector } from "./FlowPanel";
import { initFlows, projectPath, useFlows, type Flow } from "./flows";
import { Schedules } from "./Schedules";

const tabs = ["看板", "任务", "小队", "定时", "额度"];
export function DesktopOverview() {
  const [open, setOpen] = useState(false);
  const [tab, change] = useState(0);
  const [selected, chooseBoard] = useState("");
  const [filter, search] = useState("");
  const [scope, choose] = useState("");
  const [now, tick] = useState(Date.now);
  const [busy, spin] = useState(false);
  const [editor, edit] = useState<Flow>();
  const [id, inspect] = useState("");

  const [error, report] = useState("");
  const { list, boards: saved, error: storageError } = useFlows();

  const flow = list.find((f) => f.id === id);
  const s = useAppStore();
  const select = async (env: string, id: string) => {
    setOpen(false);
    await s.switchEnv(env);
    if (useAppStore.getState().activeEnvId === env) await s.selectThread(env, id);
  };
  useEffect(() => {
    void initFlows();
    if (!isTauriRuntime()) return;
    const sub = listen("open-task-center", () => setOpen(true));
    return () => {
      void sub.then((unlisten) => unlisten());
    };
  }, []);
  async function refresh() {
    spin(true);
    report("");
    const state = useAppStore.getState();
    try {
      await Promise.all(
        state.envProfiles
          .filter((p) => state.envStates[p.id]?.connectionState === "connected")
          .flatMap((p) => [state.refreshThreads(p.id), state.refreshRateLimits(p.id)]),
      );
    } catch (e) {
      report(String(e));
    } finally {
      spin(false);
      tick(Date.now());
    }
  }
  useEffect(() => {
    if (!open) return;
    void refresh();
    const interval = setInterval(() => tick(Date.now()), 10000);
    return () => clearInterval(interval);
  }, [open]);
  const sources: Source[] = s.envProfiles.map((profile) => {
    const r = s.envStates[profile.id];
    return {
      profile,
      state: r?.connectionState ?? "disconnected",
      threads:
        r?.threads.map((t) => ({
          ...t,
          name: s.threadMetaByEnv[profile.id]?.[t.id]?.customLabel || t.name,
        })) ?? [],
      requests: r?.pendingRequests ?? [],
      limits: r?.rateLimits,
      latest: (key: string) => r?.turnsByThread[key]?.at(-1),
      plan: (key: string) => r?.planByThread[key]?.steps,
      unread: (key: string) => !!s.threadMetaByEnv[profile.id]?.[key]?.unreadCompleted,
    };
  });
  const filtered = sources.filter((src) => !scope || src.profile.id === scope);
  const visible = (text: string) => text.toLowerCase().includes(filter.trim().toLowerCase());
  const env = s.activeEnvId || s.envProfiles[0]?.id || "";
  const current = projectBoard(env, projectPath(env));
  const byId = new Map(saved.map((b) => [b.id, b]));
  for (const f of list) {
    if (!f.steps.length) continue;
    const first = f.steps[0];
    const id = boardOf(f);
    if (!byId.has(id)) byId.set(id, { ...projectBoard(first.env, first.cwd), id });
  }
  if (!byId.has(current.id)) byId.set(current.id, current);
  const boards = [...byId.values()];
  const board = byId.get(selected) ?? byId.get(current.id) ?? current;
  const rows = open
    ? filtered
        .flatMap(taskRows)
        .filter((row) => visible([row.title, row.project, row.source.profile.name].join(" ")))
        .sort((a, b) => b.time - a.time)
    : [];
  const count =
    sources.reduce((n, x) => n + x.requests.length, 0) +
    list.filter(
      (f) =>
        f.state === "review" ||
        f.state === "paused" ||
        (f.state === "active" && Object.values(f.results).some((r) => r.state === "waiting")),
    ).length;
  function back() {
    inspect("");
    edit(undefined);
    report("");
  }
  function show(key: string) {
    const f = useFlows.getState().list.find((f) => f.id === key);
    back();
    if (f) chooseBoard(boardOf(f));
    change(f?.state === "template" ? 2 : 0);
    inspect(key);
  }
  const panel = !!editor || !!flow;
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger
        title="任务中心"
        aria-label={"任务中心 · " + count + " 待处理"}
        className="relative flex size-9 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-surface-hover hover:text-foreground"
      >
        <LayoutDashboard size={18} />
        {count > 0 && (
          <span className="absolute -right-0.5 top-0 rounded-full bg-accent px-1 text-[10px] text-accent-fg">
            {count}
          </span>
        )}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="studio-scrim" />
        <Dialog.Content
          aria-describedby={undefined}
          className="studio board-window"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <header className="studio-row board-top">
            <Dialog.Title className="studio-row font-semibold">
              <LayoutDashboard />
              任务中心
            </Dialog.Title>
            <nav className="studio-row">
              {[Columns3, List, Layers, Clock3, Gauge].map((Icon, i) => (
                <button
                  key={i}
                  aria-pressed={tab === i && !panel}
                  onClick={() => {
                    back();
                    change(i);
                  }}
                >
                  <Icon />
                  {tabs[i]}
                </button>
              ))}
            </nav>
            <button
              className="studio-icon ml-auto"
              disabled={busy}
              title="刷新已连接环境"
              onClick={() => void refresh()}
            >
              <RefreshCw className={busy ? "animate-spin" : ""} />
            </button>
            <Dialog.Close className="studio-icon" aria-label="关闭任务中心">
              <X />
            </Dialog.Close>
          </header>
          {(storageError || error) && (
            <div className="mx-5 mt-2 text-danger" role="alert">
              {storageError || error}
            </div>
          )}
          {editor ? (
            <Editor initial={editor} update={edit} close={back} show={show} />
          ) : flow ? (
            <Inspector key={flow.id} flow={flow} close={back} select={select} edit={edit} />
          ) : (
            <>
              {(tab === 1 || tab === 4) && (
                <div className="studio-row board-tools">
                  <label className="studio-row scope">
                    <Folder />
                    <select aria-label="筛选环境" value={scope} onChange={(e) => choose(e.target.value)}>
                      <option value="">全部环境</option>
                      {sources.map((x) => (
                        <option key={x.profile.id} value={x.profile.id}>
                          {x.profile.name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown />
                  </label>
                  {tab === 1 && (
                    <label className="studio-search ml-auto">
                      <Search />
                      <input placeholder="搜索任务" value={filter} onChange={(e) => search(e.target.value)} />
                    </label>
                  )}
                </div>
              )}
              {tab === 0 && (
                <ProjectBoard
                  key={board.id}
                  boards={boards}
                  board={board}
                  choose={chooseBoard}
                  show={show}
                  select={select}
                  squads={() => change(2)}
                />
              )}
              {tab === 1 && (
                <div className="studio-scroll task-list fc-agent-view">
                  {!rows.length && (
                    <div className="studio-blank">
                      <Inbox />
                      {filter ? "没有匹配的任务" : "当前没有需要跟进的会话"}
                    </div>
                  )}
                  {["需要你", "工作中", "执行失败", "已完成未读"].map((label, n) => {
                    const group = rows.filter((row) => row.group === n);
                    return (
                      group.length > 0 && (
                        <section key={n}>
                          <h3>
                            {label} <span>{group.length}</span>
                          </h3>
                          {group.map(({ source, title, project, turn, req, id, time }) => {
                            const steps = source.plan?.(id) ?? turn?.plan?.steps ?? [];
                            const done = steps.filter((t) => t.status === "completed").length;
                            return (
                              <article key={JSON.stringify([source.profile.id, id, req?.id])}>
                                <button
                                  className="studio-row w-full text-left"
                                  disabled={!id || source.state !== "connected"}
                                  onClick={() => void select(source.profile.id, id)}
                                >
                                  <Actor env={source.profile.id} />
                                  <span className="min-w-0 flex-1">
                                    <strong className="block truncate">{title}</strong>
                                    <small className="block truncate text-subtle" title={project}>
                                      {project.split("/").pop()}
                                      {n === 1 &&
                                        steps.length > 0 &&
                                        " · " +
                                          done +
                                          "/" +
                                          steps.length +
                                          " " +
                                          (steps.find((t) => t.status === "inProgress")?.step ?? "")}
                                    </small>
                                  </span>
                                  <time className="text-xs text-subtle">
                                    {source.state !== "connected"
                                      ? "等待连接"
                                      : time
                                        ? new Date(time).toLocaleTimeString("zh-CN", {
                                            hour: "2-digit",
                                            minute: "2-digit",
                                          })
                                        : ""}
                                  </time>
                                </button>
                                {req && source.state === "connected" && (
                                  <ApprovalBanner requests={[req]} onRespond={s.respondApprovalRequest} />
                                )}
                              </article>
                            );
                          })}
                        </section>
                      )
                    );
                  })}
                </div>
              )}
              {tab === 2 && (
                <Squad boards={boards} board={board} choose={chooseBoard} edit={edit} show={show} />
              )}
              {tab === 3 && (
                <div className="studio-scroll">
                  <div className="library max-w-xl">
                    <Schedules active select={select} />
                  </div>
                </div>
              )}
              {tab === 4 && (
                <div className="studio-scroll">
                  <div className="quota-grid">
                    {filtered.map((x) => (
                      <Quota key={x.profile.id} source={x} now={now} />
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
