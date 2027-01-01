import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Bot,
  Check,
  ChevronDown,
  FolderOpen,
  GripVertical,
  MessageSquare,
  Paperclip,
  Pause,
  Play,
  Plus,
  Trash2,
  SlidersHorizontal,
  Undo2,
  X,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { isTauriRuntime } from "@/services/codexService";
import { Actor } from "./FlowPanel";
import {
  launchIssue,
  makeFlow,
  projectPath,
  removeFlow,
  saveBoard,
  saveFlow,
  setFlowState,
  step,
  useFlows,
  validate,
  type Board,
  type Flow,
} from "./flows";

export function projectBoard(env: string, cwd: string): Board {
  return {
    id: JSON.stringify([env, cwd]),
    name: cwd.split("/").filter(Boolean).at(-1) || cwd || "选择项目",
    env,
    cwd,
  };
}
export function boardOf(f: Flow) {
  return f.boardId || projectBoard(f.steps[0].env, f.steps[0].cwd).id;
}
const columns = ["待办", "进行中", "待验收", "完成"];
export function column(f: Flow) {
  return f.state === "draft" ? 0 : f.state === "done" ? 3 : f.state === "review" ? 2 : 1;
}
function target(f: Flow) {
  return f.state === "draft" ? 1 : f.state === "review" ? 3 : f.state === "done" ? 2 : -1;
}

function Settings({
  initial,
  close,
  saved,
}: {
  initial: Board;
  close: () => void;
  saved: (id: string) => void;
}) {
  const [board, set] = useState(initial);
  const [error, report] = useState("");
  const [busy, spin] = useState(false);
  const profiles = useAppStore((s) => s.envProfiles);
  const projects = useAppStore((s) => s.projectsByEnv[board.env]);
  const local = profiles.find((p) => p.id === board.env)?.kind === "local";
  async function commit() {
    spin(true);
    try {
      await saveBoard({ ...board, name: board.name.trim() || projectBoard(board.env, board.cwd).name });
      saved(board.id);
    } catch (e) {
      report(String(e));
    } finally {
      spin(false);
    }
  }
  return (
    <section className="studio-fields library w-full max-w-xl space-y-4">
      <div className="studio-row justify-between">
        <h2>看板设置</h2>
        <button className="studio-icon" title="关闭设置" onClick={close}>
          <X />
        </button>
      </div>
      <label>
        看板名称
        <input
          placeholder="默认使用文件夹名"
          value={board.name}
          onChange={(e) => set({ ...board, name: e.target.value })}
        />
      </label>
      <label>
        默认 Agent
        <select
          value={board.env}
          onChange={(e) => set({ ...board, env: e.target.value, cwd: projectPath(e.target.value) })}
        >
          {!profiles.some((p) => p.id === board.env) && <option value={board.env}>选择 Agent</option>}
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.agentKind}
            </option>
          ))}
        </select>
      </label>
      <label>
        项目文件夹
        <span className="studio-row">
          <input
            list="board-paths"
            value={board.cwd}
            placeholder="选择项目或填写绝对路径"
            onChange={(e) => set({ ...board, cwd: e.target.value })}
          />
          {local && isTauriRuntime() && (
            <button
              className="studio-icon"
              title="选择文件夹"
              onClick={async () => {
                try {
                  const path = await open({ directory: true });
                  if (path) set({ ...board, cwd: path });
                } catch (e) {
                  report(String(e));
                }
              }}
            >
              <FolderOpen />
            </button>
          )}
        </span>
      </label>
      <datalist id="board-paths">
        {projects?.map((p) => (
          <option key={p.path} value={p.path} />
        ))}
      </datalist>
      <p className="text-xs text-muted">设置应用于新卡片。已有卡片保留原来的 Agent 和目录。</p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <button
        className="studio-btn primary"
        disabled={busy || !board.cwd.startsWith("/") || !profiles.some((p) => p.id === board.env)}
        onClick={() => void commit()}
      >
        保存看板
      </button>
    </section>
  );
}

function QuickCard({ board, close, existing }: { board: Board; close: () => void; existing?: Flow }) {
  const [deleting, confirmDelete] = useState(false);
  const [title, setTitle] = useState(existing?.title ?? "");
  const [detail, setDetail] = useState(existing?.input.slice(existing.title.length + 2) ?? "");
  const [files, attach] = useState(existing?.attachments ?? []);
  const [write, allow] = useState(!!existing?.steps[0].write);
  const [error, report] = useState("");
  const [busy, spin] = useState(false);
  const env = existing?.steps[0].env ?? board.env;
  const cwd = existing?.steps[0].cwd ?? board.cwd;
  const profiles = useAppStore((s) => s.envProfiles);
  const profile = profiles.find((p) => p.id === env);
  async function commit() {
    if (!title.trim() || busy) return;
    const f = {
      ...(existing ?? makeFlow({ title, input: "", steps: [] })),
      boardId: board.id,
      title,
      input: detail ? title + "\n\n" + detail : title,
      attachments: files,
      steps: [{ ...step(env, cwd, "执行任务", "{{输入}}"), write }],
    };
    const issue = validate(f, profiles);
    if (issue) return report(issue);
    spin(true);
    try {
      await saveFlow(f);
      close();
    } catch (e) {
      report(String(e));
      spin(false);
    }
  }
  return (
    <div className="board-card quick-card">
      <input
        autoFocus
        aria-label="卡片标题"
        placeholder="要做什么？"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") {
            e.preventDefault();
            void commit();
          }
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
          }
        }}
      />
      <textarea
        rows={3}
        aria-label="卡片详情"
        placeholder="添加详情…"
        value={detail}
        onChange={(e) => setDetail(e.target.value)}
      />
      {files.map((path) => (
        <button
          key={path}
          title={path}
          className="studio-row max-w-full text-xs text-muted"
          onClick={() => attach(files.filter((f) => f !== path))}
        >
          <span className="truncate">{path.split("/").pop()}</span>
          <X />
        </button>
      ))}
      <div className="studio-row mb-2" title={cwd}>
        <Actor env={env} />
        {profile?.kind === "local" && isTauriRuntime() && (
          <button
            className="studio-icon ml-auto"
            title="添加图片或文件"
            onClick={async () => {
              try {
                const paths = await open({ multiple: true });
                if (paths) attach([...new Set([...files, ...paths])]);
              } catch (e) {
                report(String(e));
              }
            }}
          >
            <Paperclip />
          </button>
        )}
      </div>
      {profile?.agentKind === "codex" && (
        <label className="studio-check mb-3 text-xs text-muted">
          <input type="checkbox" checked={write} onChange={(e) => allow(e.target.checked)} />
          允许写入项目目录
        </label>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="studio-row justify-end">
        {existing && (
          <button
            className="studio-row mr-auto text-danger"
            title="删除卡片"
            onClick={() => {
              if (!deleting) return confirmDelete(true);
              void removeFlow(existing.id)
                .then(close)
                .catch((e) => report(String(e)));
            }}
          >
            <Trash2 />
            {deleting && "确认"}
          </button>
        )}
        <button onClick={close}>取消</button>
        <button className="studio-btn primary" disabled={busy || !title.trim()} onClick={() => void commit()}>
          {existing ? "保存" : "添加"}
        </button>
      </div>
    </div>
  );
}

export function ProjectBoard({
  boards,
  board,
  choose,
  show,
  select,
  squads,
}: {
  boards: Board[];
  board: Board;
  choose: (id: string) => void;
  show: (id: string) => void;
  select: (env: string, id: string) => void;
  squads: () => void;
}) {
  const { list, loaded, error: storageError } = useFlows();
  const envStates = useAppStore((s) => s.envStates);
  const connect = useAppStore((s) => s.connectEnv);
  const profiles = useAppStore((s) => s.envProfiles);
  const [config, configure] = useState<Board>();
  const [draft, create] = useState("");
  const [feedback, reply] = useState("");
  const [notes, write] = useState("");
  const [error, report] = useState("");
  const [confirm, ask] = useState(false);
  const [queue, run] = useState<string[]>([]);
  const [drag, grab] = useState("");
  const [over, hover] = useState(-1);
  const ghost = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  const cards = list.filter((f) => f.state !== "template" && boardOf(f) === board.id);
  const drafts = cards.filter((f) => f.state === "draft");
  const connected = envStates[board.env]?.connectionState === "connected";

  const needsSetup = !profiles.some((p) => p.id === board.env) || !board.cwd.startsWith("/");
  const enabled = loaded && !storageError;
  // A batch is a snapshot of explicitly confirmed cards. Never pick up future drafts.
  useEffect(() => {
    if (!queue.length) return;
    const head = list.find((f) => f.id === queue[0]);
    if (!head || head.state === "done" || head.state === "review") {
      run(queue.slice(1));
      return;
    }
    if (head.state === "paused" || storageError) {
      run([]);
      return;
    }
    if (head.state !== "draft") return;
    const issue = launchIssue(head);
    if (issue) {
      report(issue);
      run([]);
      return;
    }
    void setFlowState(head.id, "active").catch((e) => {
      report(String(e));
      run([]);
    });
  }, [queue, list, storageError]);
  function move(f: Flow, n: number) {
    if (!enabled || target(f) !== n || useFlows.getState().list.find((x) => x.id === f.id) !== f) return;
    report("");
    if (n === 1) {
      const issue = launchIssue(f);
      if (issue) {
        report(issue);
        return;
      }
    }
    void setFlowState(f.id, n === 1 ? "active" : n === 3 ? "done" : "review").catch((e) => report(String(e)));
  }
  async function sendBack(f: Flow) {
    const i = f.steps.length - 1;
    const thread = f.results[i]?.thread;
    if (!thread || !notes.trim()) return;
    const next = {
      ...f,
      state: "draft" as const,
      steps: [
        ...f.steps,
        {
          ...step(f.steps[i].env, f.steps[i].cwd, "按反馈修改", notes),
          literal: true,
          reuse: i,
          write: f.steps[i].write,
          model: f.steps[i].model,
        },
      ],
    };
    const issue = launchIssue(next);
    if (issue) return report(issue);
    if (!useFlows.getState().list.includes(f)) return;
    try {
      await saveFlow(next);
      await setFlowState(f.id, "active");
      reply("");
      write("");
    } catch (e) {
      report(String(e));
    }
  }
  function reset() {
    create("");
    reply("");
    write("");
    report("");
    ask(false);
  }
  function settings() {
    configure(board);
  }
  if (config)
    return (
      <Settings
        initial={config}
        close={() => configure(undefined)}
        saved={(id) => {
          configure(undefined);
          choose(id);
        }}
      />
    );
  return (
    <>
      <div className="studio-row board-tools">
        <label className="studio-row scope" title={board.cwd}>
          <select
            aria-label="切换看板"
            value={board.id}
            onChange={(e) => {
              reset();
              if (e.target.value === "new") configure({ ...board, id: crypto.randomUUID(), name: "" });
              else choose(e.target.value);
            }}
          >
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {boards.some((x) => x.id !== b.id && x.name === b.name)
                  ? " · " + (profiles.find((p) => p.id === b.env)?.name ?? b.env)
                  : ""}
              </option>
            ))}
            <option value="new">＋ 新建看板</option>
          </select>
          <ChevronDown />
        </label>
        <button
          className="board-auto studio-row"
          disabled={!enabled || (!drafts.length && !queue.length) || !!draft}
          onClick={() => (queue.length ? run([]) : ask(!confirm))}
        >
          {queue.length ? <Pause /> : <Play />}
          {queue.length ? "停止排队" : "自动运行"}
        </button>
        <div className="studio-row ml-auto" title={board.cwd}>
          <Actor env={board.env} />
          {!connected && !needsSetup && (
            <button
              className="studio-btn"
              onClick={() => void connect(board.env).catch((e) => report(String(e)))}
            >
              连接
            </button>
          )}
          <button className="studio-icon" title="组建小队" onClick={squads}>
            <Bot />
          </button>
          <button className="studio-icon" title="看板设置" disabled={!enabled} onClick={settings}>
            <SlidersHorizontal />
          </button>
        </div>
      </div>
      {confirm && (
        <div className="studio-row mx-5 mb-3 text-xs">
          按顺序执行当前 {drafts.length} 张待办，共调用 Agent{" "}
          {drafts.reduce((n, f) => n + f.steps.filter((s) => !["web", "human"].includes(s.env)).length, 0)}{" "}
          次。离开看板后停止排队。
          <button className="studio-btn" onClick={() => ask(false)}>
            取消
          </button>
          <button
            className="studio-btn primary"
            onClick={() => {
              run(drafts.map((f) => f.id));
              ask(false);
              report("");
            }}
          >
            确认运行
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mx-5 mb-3 text-danger">
          {error}
        </p>
      )}
      <div className="board-ghost" ref={ghost} hidden={!drag}>
        {cards.find((f) => f.id === drag)?.title}
      </div>
      <div className="board-grid">
        {columns.map((label, n) => {
          const items = cards.filter((f) => column(f) === n);
          return (
            <section key={n} data-column={n} className={"board-col" + (over === n ? " drop" : "")}>
              <div className="studio-row col-head">
                {label}
                <span>{items.length}</span>
              </div>
              <div className="col-scroll">
                {n === 0 && draft === "new" && <QuickCard board={board} close={() => create("")} />}
                {items.map((f) => {
                  if (n === 0 && draft === f.id)
                    return <QuickCard key={f.id} board={board} existing={f} close={() => create("")} />;
                  const results = Object.values(f.results);
                  const pending = f.steps.findIndex(
                    (s, i) =>
                      f.results[i]?.thread &&
                      envStates[s.env]?.pendingRequests.some((req) => req.threadId === f.results[i].thread),
                  );
                  const i =
                    pending >= 0
                      ? pending
                      : Math.max(
                          0,
                          f.steps.findIndex((_, i) => f.results[i]?.state !== "done"),
                        );
                  const j = n >= 2 ? f.steps.length - 1 : i;
                  const r = f.results[j];
                  const attention =
                    pending >= 0 ||
                    f.state === "paused" ||
                    results.some((x) => ["waiting", "error"].includes(x.state));
                  const simple =
                    f.steps.length === 1 &&
                    f.steps[0].name === "执行任务" &&
                    f.steps[0].prompt === "{{输入}}" &&
                    !f.steps[0].model &&
                    !f.steps[0].thread &&
                    !f.steps[0].review &&
                    !f.steps[0].file &&
                    (f.input === f.title || f.input.startsWith(f.title + "\n\n"));
                  return (
                    <article
                      key={f.id}
                      className={
                        "board-card" +
                        (attention && n === 1 ? " attention" : "") +
                        (drag === f.id ? " dragging" : "")
                      }
                    >
                      <div className="studio-row">
                        <button
                          className="card-handle flex-1 text-left"
                          title={f.steps[0].cwd}
                          onPointerDown={(e) => {
                            pointer.current = null;
                            if (e.button !== 0 || target(f) < 0 || draft) return;
                            pointer.current = { x: e.clientX, y: e.clientY, dragging: false };
                            e.currentTarget.setPointerCapture(e.pointerId);
                          }}
                          onPointerMove={(e) => {
                            const p = pointer.current;
                            if (!p || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                            if (!p.dragging && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
                            p.dragging = true;
                            grab(f.id);
                            const col = document
                              .elementFromPoint(e.clientX, e.clientY)
                              ?.closest<HTMLElement>("[data-column]");
                            hover(Number(col?.dataset.column) === target(f) ? target(f) : -1);
                            if (ghost.current)
                              ghost.current.style.transform =
                                "translate(" +
                                (e.clientX + 10) +
                                "px," +
                                (e.clientY + 8) +
                                "px) rotate(2deg)";
                          }}
                          onPointerUp={(e) => {
                            if (pointer.current?.dragging) {
                              const col = document
                                .elementFromPoint(e.clientX, e.clientY)
                                ?.closest<HTMLElement>("[data-column]");
                              grab("");
                              hover(-1);
                              move(f, Number(col?.dataset.column));
                            }
                          }}
                          onLostPointerCapture={() => {
                            grab("");
                            hover(-1);
                          }}
                          onClick={(e) => {
                            if (e.detail && pointer.current?.dragging) {
                              pointer.current = null;
                              return;
                            }
                            if (n === 0 && simple) create(f.id);
                            else show(f.id);
                          }}
                        >
                          {attention && n === 1 && <span className="attention-label">● 需要你</span>}
                          <strong>{f.title}</strong>
                        </button>
                        {n === 0 && (
                          <button
                            className="card-action"
                            title={"开始执行 · " + f.steps[0].cwd}
                            aria-label={"开始执行 " + f.title}
                            disabled={!enabled || !!draft}
                            onClick={() => move(f, 1)}
                          >
                            <Play />
                          </button>
                        )}
                        {r?.thread && n !== 3 && (
                          <button
                            className="card-action"
                            title="打开会话"
                            onClick={() => select(f.steps[j].env, r.thread!)}
                          >
                            <MessageSquare />
                          </button>
                        )}
                        {n === 3 && (
                          <button className="card-action" title="移回待验收" onClick={() => move(f, 2)}>
                            <Undo2 />
                          </button>
                        )}
                      </div>
                      {n === 1 && !attention && (
                        <button className="studio-row card-note" onClick={() => show(f.id)}>
                          <GripVertical />
                          工作中{f.steps.length > 1 ? " · " + f.steps[j].name : ""}
                        </button>
                      )}
                      {n === 1 && attention && (
                        <button className="card-note text-left" onClick={() => show(f.id)}>
                          {r?.error ||
                            (pending >= 0 ? "等待答复" : f.state === "paused" ? "已暂停" : "等待交接")}
                        </button>
                      )}
                      {n === 2 && (
                        <>
                          <button className="card-note text-left" onClick={() => show(f.id)}>
                            {r?.output}
                          </button>
                          <div className="studio-row mt-2 text-xs text-subtle">
                            <span className="mr-auto">● 已停下</span>
                            {r?.thread && (
                              <button
                                onClick={() => {
                                  reply(f.id);
                                  write("");
                                }}
                              >
                                附说明退回
                              </button>
                            )}
                            <button className="studio-row text-foreground" onClick={() => move(f, 3)}>
                              <Check />
                              验收
                            </button>
                          </div>
                          {feedback === f.id && (
                            <div className="studio-fields mt-2">
                              <textarea
                                rows={3}
                                placeholder="还需要哪些修改？"
                                value={notes}
                                onChange={(e) => write(e.target.value)}
                              />
                              <div className="studio-row mt-2 justify-end">
                                <button onClick={() => reply("")}>取消</button>
                                <button
                                  disabled={!notes.trim()}
                                  className="studio-btn primary"
                                  onClick={() => void sendBack(f)}
                                >
                                  发回修改
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </article>
                  );
                })}
                {n === 0 && !draft && (
                  <button
                    className="add-task"
                    disabled={!enabled}
                    onClick={() => (needsSetup ? settings() : create("new"))}
                  >
                    <Plus />
                    添加卡片
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
