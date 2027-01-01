import { useState, useEffect } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { listen } from "@tauri-apps/api/event";
import {
  LayoutDashboard,
  Layers,
  Clock3,
  Gauge,
  X,
  Plus,
  Search,
  RefreshCw,
  Check,
  ArrowRight,
  Columns3,
  List,
  ChevronDown,
  Folder,
  Inbox,
  FileText,
  GitFork,
  BookOpen,
  SquarePen,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { isTauriRuntime } from "@/services/codexService";
import { ApprovalBanner } from "@/features/approvals/ApprovalBanner";
import { Quota, taskRows, type Source } from "./Overview";
import { Actor, Editor, Inspector, templates } from "./FlowPanel";
import { initFlows, makeFlow, setFlowState, useFlows, type Flow } from "./flows";
import { handoffKey, useWebHandoffs } from "./webHandoff";
import { Schedules } from "./Schedules";

const columns = ["待办", "进行中", "待验收", "完成"];
const tabs = ["看板", "工作流", "定时", "额度"];
const icons = [FileText, SquarePen, GitFork, BookOpen];
const flowColumn = (f: Flow) =>
  f.state === "draft"
    ? 0
    : f.state === "done"
      ? 3
      : f.state === "review" ||
          f.state === "paused" ||
          Object.values(f.results).some((r) => r.state === "waiting")
        ? 2
        : 1;
export function DesktopOverview() {
  const [open, setOpen] = useState(false);
  const [tab, change] = useState(0);
  const [linear, line] = useState(false);
  const [filter, search] = useState("");
  const [scope, choose] = useState("");
  const [now, tick] = useState(Date.now);
  const [busy, spin] = useState(false);
  const [editor, edit] = useState<Flow>();
  const [id, inspect] = useState("");
  const [drag, grab] = useState("");
  const [error, report] = useState("");
  const { list, error: storageError, loaded } = useFlows();
  const web = useWebHandoffs((st) => st.entries);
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
      threads: r?.threads ?? [],
      requests: r?.pendingRequests ?? [],
      limits: r?.rateLimits,
      latest: (key: string) => r?.turnsByThread[key]?.at(-1),
      plan: (key: string) => r?.planByThread[key]?.steps,
      unread: (key: string) => !!s.threadMetaByEnv[profile.id]?.[key]?.unreadCompleted,
    };
  });
  const filtered = sources.filter((src) => !scope || src.profile.id === scope);
  const visible = (text: string) => text.toLowerCase().includes(filter.trim().toLowerCase());
  const tasks = open
    ? list.filter(
        (f) => f.state !== "template" && visible(f.title) && (!scope || f.steps.some((x) => x.env === scope)),
      )
    : [];
  const rows = open
    ? filtered
        .flatMap(taskRows)
        .filter(
          (row) =>
            visible([row.title, row.project, row.source.profile.name].join(" ")) &&
            (row.req ||
              !tasks.some((f) =>
                f.steps.some((x, i) => {
                  const result = f.results[i];
                  return (
                    x.env === row.source.profile.id &&
                    result?.thread === row.id &&
                    (row.turn ? result.turn === row.turn.id : result.state === "running")
                  );
                }),
              )),
        )
        .sort((a, b) => b.time - a.time)
    : [];
  const count =
    sources.reduce((n, x) => n + x.requests.length, 0) + list.filter((f) => flowColumn(f) === 2).length;
  function back() {
    inspect("");
    edit(undefined);
    report("");
  }
  function start() {
    back();
    edit(makeFlow({ ...templates()[0], title: "" }));
  }
  function show(key: string) {
    back();
    change(0);
    inspect(key);
  }
  function move(f: Flow, n: number) {
    if (f.state === "draft" && n === 1) edit(f);
    if (f.state === "review" && n === 3) void setFlowState(f.id, "done");
    if (f.state === "done" && n === 2) void setFlowState(f.id, "review");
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
              {[Columns3, Layers, Clock3, Gauge].map((Icon, i) => (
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
              {(tab === 0 || tab === 3) && (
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
                  {tab === 0 && (
                    <>
                      <label className="studio-search ml-auto">
                        <Search />
                        <input
                          placeholder="搜索任务"
                          value={filter}
                          onChange={(e) => search(e.target.value)}
                        />
                      </label>
                      <div className="studio-segment">
                        {[Columns3, List].map((Icon, i) => (
                          <button
                            key={i}
                            title={i ? "列表视图" : "看板视图"}
                            aria-pressed={linear === !!i}
                            onClick={() => line(!!i)}
                          >
                            <Icon />
                          </button>
                        ))}
                      </div>
                      <button className="studio-btn primary" disabled={!loaded} onClick={start}>
                        <Plus />
                        新建任务
                      </button>
                    </>
                  )}
                </div>
              )}
              {tab === 0 && (
                <div className={"board-grid " + (linear ? "linear" : "")}>
                  {columns.map((label, n) => {
                    const cards = tasks.filter((f) => flowColumn(f) === n);
                    const group = rows.filter((row) => (row.group === 1 ? 1 : row.group === 3 ? 3 : 2) === n);
                    const total = cards.length + group.length;
                    const moving = tasks.find((f) => f.id === drag);
                    const drop =
                      moving &&
                      ((n === 1 && moving.state === "draft") ||
                        (n === 3 && moving.state === "review") ||
                        (n === 2 && moving.state === "done"));
                    return (
                      <section
                        key={n}
                        className={"board-col " + (drop ? "drop" : "")}
                        onDragOver={(e) => {
                          if (drop) e.preventDefault();
                        }}
                        onDrop={(e) => {
                          if (drop) {
                            e.preventDefault();
                            move(moving, n);
                            grab("");
                          }
                        }}
                      >
                        <div className="studio-row col-head">
                          <i />
                          {label}
                          <span>{total}</span>
                          {n === 0 && (
                            <button
                              className="studio-icon ml-auto"
                              disabled={!loaded}
                              title="添加待办"
                              onClick={start}
                            >
                              <Plus />
                            </button>
                          )}
                        </div>
                        <div className="col-scroll">
                          {group.map(({ source, title, project, turn, req, id, group }) => {
                            const p = source.profile,
                              steps = source.plan?.(id) ?? turn?.plan?.steps ?? [];
                            const done = steps.filter((t) => t.status === "completed").length;
                            return (
                              <article className="board-card" key={JSON.stringify([p.id, id, req?.id])}>
                                <button
                                  className="block w-full text-left"
                                  disabled={!id || source.state !== "connected"}
                                  onClick={() => void select(p.id, id)}
                                >
                                  <strong>{title}</strong>
                                  <div className="card-note" title={project}>
                                    {project.split("/").pop()}{" "}
                                    {source.state !== "connected"
                                      ? "· 等待连接"
                                      : req
                                        ? "· 需要处理"
                                        : group === 2
                                          ? "· 执行失败"
                                          : group === 3
                                            ? "· 未读"
                                            : ""}
                                  </div>
                                  {n === 1 && steps.length > 0 && (
                                    <div className="mt-2">
                                      <div className="card-note truncate">
                                        {done}/{steps.length}{" "}
                                        {steps.find((t) => t.status === "inProgress")?.step}
                                      </div>
                                      <progress max={steps.length} value={done} />
                                    </div>
                                  )}
                                  <div className="studio-row card-foot">
                                    <Actor env={p.id} />
                                    {n === 1 && turn?.startedAt && (
                                      <time>
                                        {Math.max(
                                          0,
                                          Math.floor(
                                            (now -
                                              (turn.startedAt > 1e12
                                                ? turn.startedAt
                                                : turn.startedAt * 1000)) /
                                              60000,
                                          ),
                                        )}{" "}
                                        分钟
                                      </time>
                                    )}
                                  </div>
                                </button>
                                {req && source.state === "connected" && (
                                  <ApprovalBanner requests={[req]} onRespond={s.respondApprovalRequest} />
                                )}
                              </article>
                            );
                          })}
                          {cards.map((f) => {
                            const done = Object.values(f.results).filter((r) => r.state === "done").length;
                            const needsInput = f.steps.findIndex((_, j) =>
                              ["waiting", "error"].includes(f.results[j]?.state),
                            );
                            const i =
                              needsInput >= 0
                                ? needsInput
                                : Math.max(
                                    0,
                                    f.steps.findIndex((_, j) => f.results[j]?.state !== "done"),
                                  );
                            return (
                              <article
                                key={f.id}
                                className="board-card"
                                draggable={["draft", "review", "done"].includes(f.state)}
                                onDragStart={(e) => {
                                  grab(f.id);
                                  e.dataTransfer.setData("text/plain", f.id);
                                }}
                                onDragEnd={() => grab("")}
                              >
                                <button className="block w-full text-left" onClick={() => show(f.id)}>
                                  <strong>{f.title}</strong>
                                  <div className="card-note">
                                    {f.results[i]?.state === "error"
                                      ? "执行失败 · "
                                      : f.state === "paused"
                                        ? "已暂停 · "
                                        : f.results[i]?.state === "waiting"
                                          ? web[handoffKey(f.id, i)]?.status === "received"
                                            ? "网页回复待确认 · "
                                            : "等待交接 · "
                                          : ""}
                                    {done === f.steps.length ? "所有步骤已交付" : f.steps[i].name}
                                  </div>
                                  {f.steps.length > 1 && (
                                    <div className="stage-bars">
                                      {f.steps.map((x, j) => (
                                        <i title={x.name} key={j} data-state={f.results[j]?.state} />
                                      ))}
                                    </div>
                                  )}
                                  <div className="studio-row card-foot">
                                    <Actor env={f.steps[done === f.steps.length ? done - 1 : i].env} />
                                    <time>
                                      {done}/{f.steps.length} 步
                                    </time>
                                  </div>
                                </button>
                                {f.state === "review" && (
                                  <button className="studio-btn mt-3 w-full" onClick={() => move(f, 3)}>
                                    <Check />
                                    验收完成
                                  </button>
                                )}
                              </article>
                            );
                          })}
                          {!total &&
                            (n === 0 ? (
                              <button className="add-task" disabled={!loaded} onClick={start}>
                                <Plus />
                                添加任务
                              </button>
                            ) : (
                              <div className="col-empty">
                                {
                                  ["", "这里会显示运行中的任务", "等待交接或验收", "已完成的任务会留在这里"][
                                    n
                                  ]
                                }
                              </div>
                            ))}
                        </div>
                      </section>
                    );
                  })}
                </div>
              )}
              {tab === 1 && (
                <div className="studio-scroll">
                  <div className="library">
                    <div className="studio-row justify-between mb-4">
                      <h2>工作流模板</h2>
                      <button className="studio-btn primary" disabled={!loaded} onClick={start}>
                        <Plus />
                        新建工作流
                      </button>
                    </div>
                    <div className="preset-grid">
                      {templates().map((spec, i) => {
                        const Icon = icons[i];
                        return (
                          <button
                            disabled={!loaded}
                            key={i}
                            onClick={() => edit(makeFlow({ ...spec, title: i ? spec.title : "" }))}
                          >
                            <Icon />
                            <strong>{spec.title}</strong>
                            <small>{spec.steps.map((s) => s.name).join(" → ")}</small>
                            <ArrowRight />
                          </button>
                        );
                      })}
                    </div>
                    <h3 className="studio-caption mt-8">我的模板</h3>
                    {list
                      .filter((f) => f.state === "template")
                      .map((f) => (
                        <div className="studio-row py-3 border-b border-border" key={f.id}>
                          <Layers />
                          <button className="mr-auto truncate" onClick={() => inspect(f.id)}>
                            {f.title}
                          </button>
                          <small>{f.steps.length} 步</small>
                          <button className="studio-btn" onClick={() => edit(f)}>
                            编辑
                          </button>
                          <button
                            className="studio-btn"
                            onClick={() => edit(makeFlow({ title: f.title, steps: f.steps, input: "" }))}
                          >
                            使用模板
                          </button>
                        </div>
                      ))}
                    {!list.some((f) => f.state === "template") && (
                      <div className="studio-blank">
                        <Inbox />
                        保存模板后，下次只需更换任务输入
                      </div>
                    )}
                  </div>
                </div>
              )}
              {tab === 2 && (
                <div className="studio-scroll">
                  <div className="library max-w-xl">
                    <Schedules active select={select} />
                  </div>
                </div>
              )}
              {tab === 3 && (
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
