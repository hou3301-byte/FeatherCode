import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAppStore } from "@/stores/useAppStore";

import { codexService, isTauriRuntime } from "@/services/codexService";
import { Plus, ChevronLeft, Clock3 } from "lucide-react";
interface Job {
  id: string;
  envId: string;
  cwd: string;
  prompt: string;
  minute: number;
  weekday: number | null;
  enabled: boolean;
  result?: string;
  last?: string;
  threadId?: string;
}
const schedule = (action: string, job?: Job) => invoke<Job[]>("schedules", { action, job });
export function Schedules({
  select,
  active,
}: {
  select: (env: string, id: string) => void;
  active: boolean;
}) {
  const s = useAppStore();
  const [adding, add] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [env, setEnv] = useState(
    s.envProfiles.find((p) => p.id === s.activeEnvId && p.agentKind !== "acp")?.id ?? "",
  );
  const [cwd, setCwd] = useState(s.selectedProjectPathByEnv[env] ?? "");
  const [prompt, setPrompt] = useState("");
  const [time, setTime] = useState("09:00");
  const [weekday, setDay] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [projects, setProjects] = useState<Array<{ path: string }>>([]);
  useEffect(() => {
    let stale = false;
    setProjects([]);
    if (env && isTauriRuntime())
      void codexService
        .listProjects(env)
        .then((list) => {
          if (!stale) setProjects(list);
        })
        .catch((e) => {
          if (!stale) setError(String(e));
        });
    return () => {
      stale = true;
    };
  }, [env]);
  const days = ["每天", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  useEffect(() => {
    if (!active || !isTauriRuntime()) return;
    let stale = false;
    const load = () =>
      schedule("list")
        .then((list) => {
          if (!stale) setJobs(list);
        })
        .catch((e) => {
          if (!stale) setError(String(e));
        });
    void load();
    const timer = setInterval(load, 15000);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [active]);
  async function change(action: string, j: Job) {
    setBusy(true);
    setError("");
    try {
      setJobs(await schedule(action, j));
      if (action === "create") {
        setPrompt("");
        add(false);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3 pt-4">
      <div className="studio-row justify-between">
        <h3 className="font-semibold">{adding ? "新建定时任务" : "定时任务"}</h3>
        <button className="studio-btn" onClick={() => add(!adding)}>
          {adding ? (
            <>
              <ChevronLeft />
              返回
            </>
          ) : (
            <>
              <Plus />
              新建
            </>
          )}
        </button>
      </div>
      {!adding && !jobs.length && (
        <div className="studio-blank">
          <Clock3 />
          <strong>还没有定时任务</strong>
          <span>为重复的工作设定每天或每周的执行时间</span>
        </div>
      )}
      {adding && (
        <>
          <p className="text-xs leading-relaxed text-muted">
            按 Mac
            本地时间在已连接的环境新建会话，使用默认模型，指令原文保存在本机。启用后每次执行会消耗额度。休眠、离线错过时不补跑。
          </p>
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="任务环境"
              className="fc-field"
              value={env}
              onChange={(e) => {
                setEnv(e.target.value);
                setCwd("");
              }}
            >
              <option value="">选择环境</option>
              {s.envProfiles
                .filter((p) => p.agentKind !== "acp")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            <select
              aria-label="任务项目"
              className="fc-field"
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
            >
              <option value="">选择已保存项目</option>
              {projects.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.path}
                </option>
              ))}
            </select>
            <select
              aria-label="执行频率"
              className="fc-field"
              value={weekday}
              onChange={(e) => setDay(e.target.value)}
            >
              {days.map((d, i) => (
                <option key={i} value={i || ""}>
                  {d}
                </option>
              ))}
            </select>
            <input
              aria-label="执行时间"
              type="time"
              value={time}
              className="fc-field"
              onChange={(e) => setTime(e.target.value)}
            />
          </div>
          <textarea
            className="fc-field"
            rows={3}
            placeholder="每次发送给 Agent 的指令"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <button
            className="fc-action"
            disabled={busy || !time || !prompt.trim() || !projects.some((p) => p.path === cwd)}
            onClick={() => {
              const [h, m] = time.split(":").map(Number);
              void change("create", {
                id: "",
                envId: env,
                cwd,
                prompt,
                weekday: weekday ? Number(weekday) : null,
                minute: h * 60 + m,
                enabled: false,
              });
            }}
          >
            保存为停用任务
          </button>
        </>
      )}
      {error && (
        <div role="alert" className="text-danger">
          {error}
        </div>
      )}
      {!adding &&
        jobs.map((j) => (
          <section key={j.id} className="space-y-2 border-t border-border py-3">
            <div className="flex items-center gap-2">
              <strong>
                {days[j.weekday ?? 0]} {String(Math.floor(j.minute / 60)).padStart(2, "0")}:
                {String(j.minute % 60).padStart(2, "0")}
              </strong>
              <span className="mr-auto truncate text-muted">
                {s.envProfiles.find((p) => p.id === j.envId)?.name}
              </span>
              <button disabled={busy} className="fc-action" onClick={() => void change("toggle", j)}>
                {j.enabled ? "暂停" : "启用"}
              </button>
              <button disabled={busy} className="text-danger" onClick={() => void change("delete", j)}>
                删除
              </button>
            </div>
            <div className="break-all text-xs text-subtle">{j.cwd}</div>
            <p className="max-h-24 overflow-auto whitespace-pre-wrap break-words">{j.prompt}</p>
            {j.result && (
              <div>
                {j.last} · {j.result}{" "}
                {j.threadId && (
                  <button className="text-accent" onClick={() => select(j.envId, j.threadId!)}>
                    打开会话
                  </button>
                )}
              </div>
            )}
          </section>
        ))}
    </div>
  );
}
