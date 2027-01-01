import { useState } from "react";
import { ArrowRight, Check, ChevronDown, GitFork, Globe, Hand, Play, Settings2 } from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { Actor, templates } from "./FlowPanel";
import {
  launchIssue,
  makeFlow,
  manual,
  projectPath,
  saveFlow,
  setFlowState,
  useFlows,
  validate,
  type Board,
  type Flow,
  type Step,
} from "./flows";

const formations = [
  [ArrowRight, "接力", "先起草，再独立复核"],
  [GitFork, "并行", "分别分析，再汇总"],
  [Hand, "逐步确认", "每步交付后由你确认"],
  [Globe, "网页协作", "设计、网页创作、复核"],
] as const;
export function Squad({
  boards,
  board,
  choose,
  edit,
  show,
}: {
  boards: Board[];
  board: Board;
  choose: (id: string) => void;
  edit: (f: Flow) => void;
  show: (id: string) => void;
}) {
  const { list, loaded, error: storageError } = useFlows();
  const profiles = useAppStore((s) => s.envProfiles);
  const states = useAppStore((s) => s.envStates);
  const connect = useAppStore((s) => s.connectEnv);
  const projects = useAppStore((s) => s.projectsByEnv);
  const [goal, write] = useState("");
  const [name, rename] = useState("");
  const [index, pick] = useState(0);
  const [custom, set] = useState<Step[]>();
  const [error, report] = useState("");
  const [busy, spin] = useState(false);
  const presets = templates(board.env, board.cwd);
  const options = [
    presets[1],
    presets[2],
    { ...presets[1], steps: presets[1].steps.map((s) => ({ ...s, review: true })) },
    presets[3],
  ];
  const steps = custom ?? options[index].steps;
  const calls = steps.filter((s) => !manual(s.env)).length;
  const offline = [...new Set(steps.map((s) => s.env))].filter(
    (env) => !manual(env) && states[env]?.connectionState !== "connected",
  );
  const disabled = busy || !loaded || !!storageError;
  function update(i: number, patch: Partial<Step>) {
    set(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));
    report("");
  }
  function spec(template = false) {
    return {
      boardId: board.id,
      title:
        name.trim() ||
        (!template && goal.trim().split("\n")[0].slice(0, 56)) ||
        options[index]?.title ||
        "我的小队",
      input: template ? "" : goal,
      steps,
    };
  }
  async function commit(mode: "active" | "draft" | "template") {
    const f = makeFlow(spec(mode === "template"), mode === "template" ? "template" : "draft");
    const issue = mode === "active" ? launchIssue(f) : validate(f, profiles);
    if (issue) return report(issue);
    spin(true);
    try {
      await saveFlow(f);
      if (mode === "active") await setFlowState(f.id, "active");
      show(f.id);
    } catch (e) {
      report(String(e));
    } finally {
      spin(false);
    }
  }
  return (
    <div className="studio-scroll squad">
      <div className="studio-row board-tools">
        <label className="studio-row scope">
          <select
            aria-label="小队项目"
            value={board.id}
            onChange={(e) => {
              choose(e.target.value);
              set(undefined);
              report("");
            }}
          >
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <ChevronDown />
        </label>
        <span className="truncate text-xs text-subtle">{board.cwd}</span>
        <button className="studio-btn ml-auto" disabled={disabled} onClick={() => void commit("template")}>
          保存小队
        </button>
        <button
          className="studio-btn primary"
          disabled={disabled || !goal.trim()}
          onClick={() => void commit("active")}
        >
          <Play />
          出征
        </button>
      </div>
      <section className="library">
        {list.some((f) => f.state === "template") && (
          <div className="mb-5">
            <h3>我的小队</h3>
            {list
              .filter((f) => f.state === "template")
              .map((f) => (
                <div className="studio-row py-1" key={f.id}>
                  <button className="truncate mr-auto" onClick={() => show(f.id)}>
                    {f.title}
                  </button>
                  <span className="text-xs text-muted">{f.steps.length} 名成员</span>
                  <button className="studio-btn" onClick={() => edit(f)}>
                    编辑
                  </button>
                  <button
                    className="studio-btn"
                    onClick={() => {
                      set(f.steps);
                      rename(f.title);
                      pick(-1);
                      report("");
                    }}
                  >
                    使用小队
                  </button>
                </div>
              ))}
          </div>
        )}
        <div className="studio-row justify-between">
          <h3>成员</h3>
          <button className="studio-row text-xs text-muted" onClick={() => edit(makeFlow(spec()))}>
            <Settings2 />
            自定义步骤
          </button>
        </div>
        <div className="member-grid">
          {steps.map((s, i) => (
            <div key={i} className="member">
              <div className="studio-row justify-between">
                <strong>{s.name}</strong>
                <span className="text-xs text-subtle">
                  {s.parallel ? "并行" : s.review ? "需确认" : s.reuse !== undefined ? "接续会话" : i + 1}
                </span>
              </div>
              {manual(s.env) ? (
                <Actor env={s.env} />
              ) : (
                <>
                  <select
                    aria-label={s.name + " Agent"}
                    value={s.env}
                    onChange={(e) => {
                      const env = e.target.value;
                      update(i, {
                        env,
                        cwd: env === board.env ? board.cwd : projectPath(env),
                        model: "",
                        reuse: undefined,
                        write: false,
                      });
                    }}
                  >
                    {!profiles.some((p) => p.id === s.env) && <option value={s.env}>选择 Agent</option>}
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.agentKind}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label={s.name + " 目录"}
                    list={"dirs-" + i}
                    value={s.cwd}
                    title={s.cwd}
                    placeholder="项目绝对路径"
                    onChange={(e) => update(i, { cwd: e.target.value, reuse: undefined })}
                  />
                  <datalist id={"dirs-" + i}>
                    {projects[s.env]?.map((p) => (
                      <option key={p.path} value={p.path} />
                    ))}
                  </datalist>
                </>
              )}
              <details className="studio-fields">
                <summary>查看和编辑指令</summary>
                <textarea
                  rows={5}
                  aria-label={s.name + " 指令"}
                  value={s.prompt}
                  onChange={(e) => update(i, { prompt: e.target.value })}
                />
                {profiles.find((p) => p.id === s.env)?.agentKind === "codex" && (
                  <label className="studio-check mt-2 text-xs">
                    <input
                      type="checkbox"
                      checked={!!s.write}
                      onChange={(e) => update(i, { write: e.target.checked })}
                    />
                    允许写入项目目录
                  </label>
                )}
              </details>
            </div>
          ))}
        </div>
        <h3>队形</h3>
        <div className="formation-grid">
          {formations.map(([Icon, title, detail], i) => (
            <button
              key={i}
              className="member"
              aria-pressed={index === i}
              onClick={() => {
                pick(i);
                set(undefined);
                report("");
              }}
            >
              <span className="studio-row justify-between">
                <Icon />
                {index === i && <Check />}
              </span>
              <strong>{title}</strong>
              <small>{detail}</small>
            </button>
          ))}
        </div>
        <h3>任务目标</h3>
        <div className="member">
          <input
            aria-label="小队名称"
            placeholder="小队名称（可选）"
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
          <textarea
            aria-label="任务目标"
            rows={3}
            placeholder="描述这次要完成的任务…"
            value={goal}
            onChange={(e) => write(e.target.value)}
          />
        </div>
        {offline.map((env) => (
          <div className="studio-row mt-2" key={env}>
            {profiles.find((p) => p.id === env)?.name || "未知环境"} 未连接
            {profiles.some((p) => p.id === env) && (
              <button
                className="studio-btn"
                onClick={() => void connect(env).catch((e) => report(String(e)))}
              >
                连接
              </button>
            )}
          </div>
        ))}
        {error && (
          <p className="text-danger mt-2" role="alert">
            {error}
          </p>
        )}
        <div className="studio-row mt-3">
          <span className="text-xs text-muted">
            启动后按成员指令调用 Agent {calls} 次。
            {new Set(steps.map((s) => s.env)).size > 1 && "引用的结果将交给其他执行者。"}
          </span>
          <button
            className="studio-btn ml-auto"
            disabled={disabled || !goal.trim()}
            onClick={() => void commit("draft")}
          >
            存到待办
          </button>
          <button
            className="studio-btn primary"
            disabled={disabled || !goal.trim()}
            onClick={() => void commit("active")}
          >
            <Play />
            出征
          </button>
        </div>
      </section>
    </div>
  );
}
