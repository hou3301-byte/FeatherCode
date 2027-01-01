import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  Copy,
  Download,
  ExternalLink,
  FileUp,
  Globe,
  Hand,
  Layers,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { codexService, isTauriRuntime } from "@/services/codexService";
import { useAppStore } from "@/stores/useAppStore";
import {
  cancelHandoff,
  handoffKey,
  launchWeb,
  pending,
  updateReceived,
  useWebHandoffs,
  type Browser,
} from "./webHandoff";
import { ApprovalBanner } from "@/features/approvals/ApprovalBanner";
import { AgentIcon } from "@/components/AgentIcon";
import {
  groupStart,
  launchIssue,
  projectPath,
  instruction,
  makeFlow,
  manual,
  recover,
  removeFlow,
  retry,
  stopWaiting,
  saveFlow,
  setFlowState,
  step,
  supply,
  validate,
  type Flow,
  type Step,
} from "./flows";

export function templates(env?: string, path?: string) {
  const s = useAppStore.getState();
  const base = env || s.activeEnvId || s.envProfiles[0]?.id || "";
  const create = (e: string, name: string, prompt: string) =>
    step(e, manual(e) ? "" : (path ?? projectPath(e)), name, prompt);
  return [
    { title: "空白任务", input: "", steps: [create(base, "执行任务", "{{输入}}")] },
    {
      title: "起草与复核",
      input: "",
      steps: [
        create(base, "起草", "请完成以下任务，直接给出初稿。\n{{输入}}"),
        create(base, "独立复核", "对照需求核查初稿并给出修订版。\n需求\n{{输入}}\n初稿\n{{1}}"),
      ],
    },
    {
      title: "多角度分析",
      input: "",
      steps: [
        create(base, "分析可行性", "分析可行性和代价。\n{{输入}}"),
        { ...create(base, "识别风险", "独立分析风险与替代方案。\n{{输入}}"), parallel: true },
        create(base, "汇总结论", "根据以下两份分析给出建议。\n{{1}}\n\n{{2}}"),
      ],
    },
    {
      title: "章节创作",
      input: "",
      steps: [
        create(
          base,
          "剧情设计",
          "结合项目中的大纲和人物设定，为本章生成完整写作包。直接输出写作包全文。\n{{输入}}",
        ),
        create("web", "撰写正文", "请按照写作包写出本章正文，只输出正文。\n{{1}}"),
        {
          ...create(base, "复核正文", "对照之前的写作包和项目设定，复核本章正文并列出修改建议。\n{{2}}"),
          reuse: 0,
        },
      ],
    },
  ];
}
export function Actor({ env }: { env: string }) {
  const p = useAppStore((s) => s.envProfiles.find((p) => p.id === env));
  return (
    <span className="fc-actor">
      {env === "web" ? (
        <Globe />
      ) : env === "human" ? (
        <Hand />
      ) : (
        <AgentIcon kind={p?.agentKind ?? "acp"} className="" />
      )}
      <span className="truncate">
        {env === "web" ? "ChatGPT 网页版" : env === "human" ? "人工处理" : p?.name || "环境已移除"}
      </span>
    </span>
  );
}

function ImportText({ apply }: { apply: (text: string) => void }) {
  const [error, setError] = useState("");
  return (
    <>
      <label className="studio-btn cursor-pointer">
        <FileUp />
        导入文本
        <input
          className="sr-only"
          type="file"
          accept=".txt,.md,.markdown,.csv,.json"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            try {
              if (
                file.size > 2 * 1024 * 1024 ||
                !/^(?!auth\.json$).+\.(txt|md|markdown|csv|json)$/i.test(file.name)
              )
                throw Error("请选择 2 MB 以内的普通文本文件");
              const text = await file.text();
              if (text.includes("\0") || !text.trim()) throw Error("文件为空或非文本");
              setError("");
              apply(text);
            } catch (e) {
              setError(String(e));
            }
          }}
        />
      </label>
      {error && <small className="text-danger">{error}</small>}
    </>
  );
}
function StepEditor({
  i,
  f,
  edit,
  reorder,
}: {
  i: number;
  f: Flow;
  edit: (patch: Partial<Step>) => void;
  reorder: (to: number) => void;
}) {
  const s = f.steps[i];
  const profiles = useAppStore((st) => st.envProfiles);
  const runtime = useAppStore((st) => st.envStates[s.env]);
  const profile = profiles.find((p) => p.id === s.env);
  const [paths, setPaths] = useState<string[]>([]);
  useEffect(() => {
    let stale = false;
    setPaths([]);
    if (!manual(s.env) && isTauriRuntime())
      void codexService
        .listProjects(s.env)
        .then((list) => {
          if (!stale) setPaths(list.map((p) => p.path));
        })
        .catch(() => {});
    return () => {
      stale = true;
    };
  }, [s.env]);
  const active = runtime?.threads.find(
    (t) => t.id === (s.thread ?? runtime.activeThreadId) && t.cwd === s.cwd,
  );
  const previous = f.steps.slice(0, groupStart(f.steps, i));
  return (
    <div className="space-y-4">
      <div className="studio-row">
        <input
          aria-label="步骤名称"
          className="studio-title-input"
          value={s.name}
          placeholder="步骤名称"
          onChange={(e) => edit({ name: e.target.value })}
        />
        <button className="studio-icon" disabled={!i} title="上移" onClick={() => reorder(i - 1)}>
          <ArrowUp />
        </button>
        <button
          className="studio-icon"
          disabled={i === f.steps.length - 1}
          title="下移"
          onClick={() => reorder(i + 1)}
        >
          <ArrowDown />
        </button>
        <button
          className="studio-icon"
          disabled={f.steps.length === 1}
          title="删除步骤"
          onClick={() => reorder(-1)}
        >
          <Trash2 />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label>
          执行者
          <select
            aria-label="执行者"
            value={s.env}
            onChange={(e) => {
              const env = e.target.value;
              edit({
                env,
                thread: undefined,
                cwd: projectPath(env),
                model: "",
                write: false,
                reuse: undefined,
                file: undefined,
              });
            }}
          >
            <option value="" disabled>
              选择环境
            </option>
            {profiles.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name} · {p.agentKind}
              </option>
            ))}
            <option value="web">ChatGPT 网页版</option>
            <option value="human">人工处理</option>
          </select>
        </label>
        {!manual(s.env) && (
          <label>
            模型
            <select
              disabled={!runtime?.models.length}
              value={s.model}
              onChange={(e) => edit({ model: e.target.value })}
            >
              <option value="">跟随环境</option>
              {runtime?.models
                .filter((m) => !m.hidden)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName || m.id}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
      {!manual(s.env) && (
        <label>
          项目目录
          <input
            list="workflow-projects"
            placeholder="选择项目或填写绝对路径"
            value={s.cwd}
            onChange={(e) => edit({ cwd: e.target.value, thread: undefined, reuse: undefined })}
          />
          <datalist id="workflow-projects">
            {paths.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </label>
      )}
      <label>
        指令
        <textarea
          aria-label="步骤指令"
          rows={5}
          value={s.prompt}
          onChange={(e) => edit({ prompt: e.target.value })}
        />
      </label>
      <div className="studio-row flex-wrap">
        <span className="text-xs text-subtle">插入</span>
        {["输入", ...previous.map((_, j) => String(j + 1))].map((ref, j) => (
          <button
            className="studio-chip"
            key={ref}
            onClick={() => edit({ prompt: s.prompt + "{{" + ref + "}}" })}
          >
            {j ? j + " · " + previous[j - 1].name : "任务输入"}
          </button>
        ))}
      </div>
      {i > 0 && (
        <label className="studio-check">
          <input
            type="checkbox"
            checked={!!s.parallel}
            onChange={(e) =>
              edit({
                parallel: e.target.checked,
                reuse: undefined,
                prompt: e.target.checked && s.prompt === "{{" + i + "}}" ? "{{输入}}" : s.prompt,
              })
            }
          />
          与上一步并行
        </label>
      )}
      {!manual(s.env) && (
        <>
          {!i && (active || s.thread) && (
            <label className="studio-check">
              <input
                type="checkbox"
                checked={!!s.thread}
                onChange={(e) => edit({ thread: e.target.checked ? active?.id : undefined })}
              />
              接续会话 · {(active?.name || active?.preview || "当前会话").slice(0, 32)}
            </label>
          )}
          {i > 0 &&
            !s.parallel &&
            !f.steps[i + 1]?.parallel &&
            previous.some((x) => x.env === s.env && x.cwd === s.cwd) && (
              <label>
                会话
                <select
                  value={s.reuse ?? ""}
                  onChange={(e) =>
                    edit({ reuse: e.target.value === "" ? undefined : Number(e.target.value) })
                  }
                >
                  <option value="">新建会话</option>
                  {previous.map(
                    (x, j) =>
                      x.env === s.env &&
                      x.cwd === s.cwd && (
                        <option key={j} value={j}>
                          接着第 {j + 1} 步 · {x.name}
                        </option>
                      ),
                  )}
                </select>
              </label>
            )}
          {profile?.agentKind === "codex" && (
            <label className="studio-check">
              <input
                type="checkbox"
                checked={!!s.write}
                onChange={(e) => edit({ write: e.target.checked })}
              />
              允许写入项目目录
            </label>
          )}
          <label className="studio-check">
            <input
              type="checkbox"
              checked={!!s.review}
              onChange={(e) => edit({ review: e.target.checked })}
            />
            交接前由我审阅
          </label>
          <details>
            <summary>交付内容 · {s.file || "最终回复"}</summary>
            <label className="mt-3">
              改用项目内文本文件（需要 Python 3，最多 2 MB）
              <input
                value={s.file ?? ""}
                onChange={(e) => edit({ file: e.target.value })}
                placeholder="如 output/brief.md，留空交接最终回复"
              />
            </label>
          </details>
          {runtime?.connectionState !== "connected" && (
            <p className="text-warning">请在开始前连接 {profile?.name || "此环境"}</p>
          )}
        </>
      )}
      {s.env === "web" && (
        <p className="studio-help">
          用 Chrome 或 Edge 扩展预填指令。你在网页发送后，点回复下的「交回 FeatherCode」即可继续工作流。
        </p>
      )}
    </div>
  );
}

export function Editor({
  initial,
  close,
  show,
  update,
}: {
  update: (f: Flow) => void;
  initial: Flow;
  close: () => void;
  show: (id: string) => void;
}) {
  const f = initial,
    set = update;
  const [i, focus] = useState(0);
  const [error, setError] = useState("");
  const [saving, busy] = useState(false);
  const profiles = useAppStore((st) => st.envProfiles);
  const calls = f.steps.filter((s) => !manual(s.env)).length;
  function reorder(to: number) {
    const order = f.steps.map((_, j) => j);
    order.splice(i, 1);
    if (to >= 0) order.splice(to, 0, i);
    const steps = order.map((old, j) => {
      const s = f.steps[old];
      return {
        ...s,
        thread: j === 0 ? s.thread : undefined,
        parallel: j > 0 && s.parallel,
        reuse: s.reuse === undefined || !order.includes(s.reuse) ? undefined : order.indexOf(s.reuse),
        prompt: s.prompt.replace(/\{\{(\d+)\}\}/g, (_, key) =>
          order.includes(Number(key) - 1) ? "{{" + (order.indexOf(Number(key) - 1) + 1) + "}}" : "{{输入}}",
        ),
      };
    });
    set({ ...f, steps });
    focus(to >= 0 ? to : Math.min(i, steps.length - 1));
  }
  async function commit(mode: "draft" | "template" | "active") {
    const issue = mode === "active" ? launchIssue(f) : validate(f, profiles);
    if (issue && (mode !== "draft" || !f.title.trim())) return setError(issue);
    busy(true);
    try {
      const item: Flow =
        mode === "template"
          ? {
              ...makeFlow(
                {
                  boardId: f.boardId,
                  title: f.title,
                  input: "",
                  steps: f.steps.map((s) => ({ ...s, thread: undefined })),
                },
                "template",
              ),
              id: initial.state === "template" ? f.id : crypto.randomUUID(),
            }
          : { ...f, state: "draft", time: Date.now() };
      await saveFlow(item);
      if (mode === "active") await setFlowState(f.id, "active");
      show(item.id);
    } catch (e) {
      setError(String(e));
    } finally {
      busy(false);
    }
  }
  return (
    <div className="flow-panel">
      <div className="studio-row flow-top">
        <button className="studio-icon" title="返回" onClick={close}>
          <ChevronLeft />
        </button>
        <input
          aria-label="任务名称"
          className="studio-title-input"
          placeholder="任务名称"
          value={f.title}
          onChange={(e) => set({ ...f, title: e.target.value })}
        />
        <button
          className="studio-btn"
          title="小队不保存本次输入和已有会话"
          disabled={saving}
          onClick={() => void commit("template")}
        >
          <Layers />
          保存小队
        </button>
        {initial.state !== "template" && (
          <>
            <button className="studio-btn" disabled={saving} onClick={() => void commit("draft")}>
              存到待办
            </button>
            <button className="studio-btn primary" disabled={saving} onClick={() => void commit("active")}>
              <Play />
              开始
            </button>
          </>
        )}
      </div>
      <div className="flow-body">
        <aside>
          <div className="studio-row justify-between">
            <strong>任务输入</strong>
            <ImportText apply={(input) => set({ ...f, input })} />
          </div>
          <textarea
            aria-label="任务输入"
            rows={5}
            placeholder="填写目标，或导入文本文件…"
            value={f.input}
            onChange={(e) => set({ ...f, input: e.target.value })}
          />
          {f.attachments?.map((path) => (
            <button
              key={path}
              className="studio-btn mt-1 max-w-full"
              title="移除附件"
              onClick={() => set({ ...f, attachments: f.attachments?.filter((x) => x !== path) })}
            >
              <span className="truncate">{path.split("/").pop()}</span>
              <Trash2 />
            </button>
          ))}
          <h3 className="studio-caption mt-6">执行顺序</h3>
          {f.steps.map((s, j) => (
            <button className="flow-step" key={j} aria-pressed={i === j} onClick={() => focus(j)}>
              <b>{j + 1}</b>
              <span className="min-w-0">
                <strong className="block truncate">{s.name || "未命名"}</strong>
                <Actor env={s.env} />
              </span>
              {s.parallel && <small>并行</small>}
            </button>
          ))}
          <button
            className="studio-btn mt-2"
            onClick={() => {
              const last = f.steps.at(-1)!;
              const n = f.steps.length;
              set({ ...f, steps: [...f.steps, step(last.env, last.cwd, "新步骤", "{{" + n + "}}")] });
              focus(n);
            }}
          >
            <Plus />
            添加步骤
          </button>
        </aside>
        <section className="studio-fields">
          <StepEditor
            key={i}
            f={f}
            i={i}
            edit={(patch) => set({ ...f, steps: f.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) })}
            reorder={reorder}
          />
        </section>
      </div>
      <footer>
        {error ? (
          <span role="alert" className="text-danger">
            {error}
          </span>
        ) : (
          <>
            开始后按上述指令执行 {calls} 次 Agent 调用，会消耗额度。
            {new Set(f.steps.map((s) => s.env)).size > 1 && "引用内容会交给指定的其他执行者。"}
            输入与结果保存在本机。
          </>
        )}
      </footer>
    </div>
  );
}

export const states = {
  draft: "待办",
  active: "进行中",
  paused: "已暂停",
  review: "待验收",
  done: "已完成",
  template: "模板",
};
const status = {
  sending: "提交中",
  running: "执行中",
  waiting: "等待交接",
  error: "需要处理",
  done: "已交付",
};
export function Inspector({
  flow: f,
  close,
  edit,
  select,
}: {
  flow: Flow;
  close: () => void;
  edit: (flow: Flow) => void;
  select: (env: string, id: string) => void;
}) {
  const [focus, setFocus] = useState<number>();
  const [drafts, write] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [confirm, ask] = useState("");
  const [copied, copy] = useState("");
  const current = f.steps.findIndex((_, i) => f.results[i]?.state !== "done");
  const waiting = f.steps.findIndex((_, j) => ["waiting", "error"].includes(f.results[j]?.state));
  const i = focus ?? (waiting !== -1 ? waiting : current === -1 ? f.steps.length - 1 : current);
  const s = f.steps[i],
    r = f.results[i];
  const requests = useAppStore((st) => st.envStates[s.env]?.pendingRequests);
  const approvals = requests?.filter((req) => r?.thread && req.threadId === r.thread);
  const respond = useAppStore((st) => st.respondApprovalRequest);
  const busy = Object.values(f.results).some((x) => x.state === "running" || x.state === "sending");
  const run = async (fn: () => Promise<unknown> | undefined) => {
    try {
      setError("");
      await fn();
    } catch (e) {
      setError(String(e));
    }
  };
  const [browser, chooseBrowser] = useState<Browser>(() =>
    globalThis.localStorage?.getItem("flow.browser") === "edge" ? "edge" : "chrome",
  );
  const key = handoffKey(f.id, i);
  const handoff = useWebHandoffs((st) => st.entries[key]);
  const connecting = pending(handoff);
  const text = handoff?.text ?? drafts[i] ?? r?.output ?? "";
  const setText = (value: string) => {
    if (handoff?.status === "received") updateReceived(key, value);
    else write({ ...drafts, [i]: value });
  };
  const prompt = (() => {
    try {
      return instruction(f, i);
    } catch {
      return s.prompt;
    }
  })();
  async function copyText(value: string, kind: string) {
    await navigator.clipboard.writeText(value);
    copy(kind);
    setTimeout(() => copy(""), 1300);
  }
  const next = (action: string, fn: () => void) => {
    if (confirm === action) {
      ask("");
      fn();
    } else ask(action);
  };
  return (
    <div className="flow-panel">
      <div className="studio-row flow-top">
        <button className="studio-icon" onClick={close} title="返回看板">
          <ChevronLeft />
        </button>
        <strong className="mr-auto truncate text-base">{f.title}</strong>
        {f.state === "template" && (
          <button className="studio-btn" onClick={() => edit(f)}>
            编辑
          </button>
        )}
        <button
          className="studio-btn"
          onClick={() =>
            edit(
              makeFlow({
                boardId: f.boardId,
                title: f.state === "template" ? f.title : f.title + " · 副本",
                input: f.input,
                steps: f.steps.map((s) => ({ ...s, thread: undefined })),
              }),
            )
          }
        >
          <Copy />
          {f.state === "template" ? "使用小队" : "再用一次"}
        </button>
        {f.state === "active" && (
          <button className="studio-btn" onClick={() => void run(() => setFlowState(f.id, "paused"))}>
            <Pause />
            暂停后续
          </button>
        )}
        {f.state === "paused" && !Object.values(f.results).some((x) => x.state === "error") && (
          <button className="studio-btn primary" onClick={() => void run(() => setFlowState(f.id, "active"))}>
            继续
          </button>
        )}
        {f.state === "review" && (
          <button
            className="studio-btn primary"
            onClick={() => void run(() => setFlowState(f.id, "done").then(close))}
          >
            <Check />
            验收完成
          </button>
        )}
        {f.state === "draft" && (
          <button className="studio-btn primary" onClick={() => edit(f)}>
            检查并启动
          </button>
        )}
        {!busy && (
          <button
            title="删除记录"
            className="studio-btn text-danger"
            onClick={() => next("delete", () => void run(() => removeFlow(f.id).then(close)))}
          >
            <Trash2 />
            {confirm === "delete" ? "确认删除" : ""}
          </button>
        )}
      </div>
      <div className="flow-body">
        <aside>
          <h3 className="studio-caption">
            {states[f.state]} · {f.steps.length} 步
          </h3>
          {f.steps.map((x, j) => (
            <button
              className="flow-step"
              key={j}
              onClick={() => {
                setFocus(j);
                ask("");
                setError("");
              }}
              aria-pressed={i === j}
            >
              <b>{f.results[j]?.state === "done" ? <Check /> : j + 1}</b>
              <span className="min-w-0">
                <strong className="block truncate">{x.name}</strong>
                <Actor env={x.env} />
              </span>
              <small>{f.results[j] ? status[f.results[j].state] : "待执行"}</small>
            </button>
          ))}
        </aside>
        <section className="studio-fields space-y-4">
          <div className="studio-row">
            <strong className="mr-auto text-base">{s.name}</strong>
            {r?.thread && (
              <button className="studio-btn" onClick={() => select(s.env, r.thread!)}>
                原会话
                <ExternalLink />
              </button>
            )}
          </div>
          {!!approvals?.length && <ApprovalBanner requests={approvals} onRespond={respond} />}
          <details key={i} open={(r?.state === "waiting" && s.env !== "web") || !r}>
            <summary>本步指令</summary>
            <pre className="flow-output">{prompt}</pre>
          </details>
          {r?.state === "running" && (
            <div className="studio-row">
              <span>等待本轮完整回复</span>
              <button className="studio-btn" onClick={() => void run(() => recover(f, i))}>
                同步结果
              </button>
              <button
                className="studio-btn"
                onClick={() => void run(() => codexService.interruptTurn(s.env, r.thread!, r.turn!))}
              >
                停止本步
              </button>
              {f.state === "paused" && (
                <button
                  className="studio-btn"
                  onClick={() => next("detach" + i, () => void run(() => stopWaiting(f, i)))}
                >
                  {confirm === "detach" + i ? "确认脱离，原会话可能继续运行" : "放弃等待"}
                </button>
              )}
            </div>
          )}
          {r?.state === "error" && (
            <>
              <p className="text-danger">{r.error}</p>
              <button className="studio-btn" onClick={() => next("retry", () => void run(() => retry(f, i)))}>
                <RotateCcw />
                {confirm === "retry" ? "确认重新调用并消耗额度" : "重试此步"}
              </button>
            </>
          )}
          {r?.state === "waiting" ? (
            <>
              {s.env === "web" && (
                <div className="web-handoff space-y-3">
                  <div className="studio-row flex-wrap">
                    <Globe />
                    <strong className="mr-auto" aria-live="polite">
                      {handoff?.status === "received"
                        ? "已收到网页回复"
                        : handoff?.status === "filled"
                          ? "等待交回回复"
                          : handoff?.status === "claimed"
                            ? "正在填写指令…"
                            : connecting
                              ? "正在连接扩展…"
                              : "ChatGPT 网页版"}
                    </strong>
                    {connecting ? (
                      <button className="studio-btn" onClick={() => cancelHandoff(key)}>
                        取消连接
                      </button>
                    ) : (
                      !text.trim() && (
                        <>
                          <select
                            aria-label="交接浏览器"
                            className="web-browser"
                            value={browser}
                            onChange={(e) => {
                              chooseBrowser(e.target.value as Browser);
                              localStorage.setItem("flow.browser", e.target.value);
                            }}
                          >
                            <option value="chrome">Chrome</option>
                            <option value="edge">Edge</option>
                          </select>
                          <button
                            className="studio-btn primary"
                            onClick={() => void launchWeb(f, i, browser)}
                          >
                            打开并预填 <ExternalLink />
                          </button>
                        </>
                      )
                    )}
                  </div>
                  {handoff?.status === "received" ? (
                    <p className="studio-help">
                      共 {Array.from(text).length} 字符。检查完整性后确认，才会交给下一步。
                    </p>
                  ) : (
                    <p className="studio-help">
                      在专用标签页发送指令，一小时内点击回复下的「交回
                      FeatherCode」即可继续，后续调用会消耗额度。需要先编辑时可选中文字右键交回预览。
                    </p>
                  )}
                  {handoff?.error && (
                    <p className="text-danger" role="alert">
                      {handoff.error}
                    </p>
                  )}
                  {!connecting && !text.trim() && (
                    <div className="studio-row flex-wrap">
                      <button
                        className="studio-btn"
                        title="在扩展管理页打开开发者模式，再加载此文件夹"
                        onClick={() => void run(() => codexService.installWebExtension(browser))}
                      >
                        安装扩展
                      </button>
                      <button
                        className="studio-btn"
                        onClick={() =>
                          void run(async () => {
                            await copyText(prompt, "input");
                            await openUrl("https://chatgpt.com/");
                          })
                        }
                      >
                        {copied === "input" ? "已复制" : "手动复制并打开"}
                      </button>
                    </div>
                  )}
                  {!connecting && !text.trim() && (
                    <p className="studio-help">
                      首次安装请在 {browser === "edge" ? "edge" : "chrome"}://extensions 开启开发者模式，将
                      Finder 选中的扩展文件夹拖入该页。
                    </p>
                  )}
                </div>
              )}
              {!connecting && (
                <>
                  <div className="studio-row justify-between">
                    <strong>交付内容</strong>
                    <ImportText apply={setText} />
                  </div>
                  <textarea
                    rows={8}
                    placeholder="粘贴回复，或导入文本文件"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                  />
                  <button
                    className="studio-btn primary"
                    disabled={!text.trim()}
                    onClick={() =>
                      void run(async () => {
                        setFocus(undefined);
                        await supply(f.id, i, text);
                      })
                    }
                  >
                    确认交接
                  </button>
                </>
              )}
            </>
          ) : (
            r?.output && (
              <>
                <div className="studio-row">
                  <strong className="mr-auto">交付内容</strong>
                  <button
                    className="studio-btn"
                    onClick={() => void run(() => copyText(r.output!, "output"))}
                  >
                    <Copy />
                    {copied === "output" ? "已复制" : "复制"}
                  </button>
                  <button
                    className="studio-btn"
                    onClick={() =>
                      void run(async () => {
                        const path = await save({ defaultPath: s.name.replace(/[/\\:]/g, "-") + ".md" });
                        if (path) await codexService.exportMarkdownFile(path, r.output!);
                      })
                    }
                  >
                    <Download />
                    导出
                  </button>
                </div>
                <pre className="flow-output">{r.output}</pre>
              </>
            )
          )}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
