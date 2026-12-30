import { useEffect, useState } from "react";
import { ArrowUp, Check, ChevronRight, Folder, FolderOpen, FolderPlus, X } from "lucide-react";
import type { WorkspaceProject } from "@/types/codex";
import { companionApi, type MobileFilePreviewData } from "./api";

interface Props {
  envId: string;
  envName: string;
  projects: WorkspaceProject[];
  recent: string[];
  cwd: string | null;
  canSave: boolean;
  onChoose: (path: string, project?: WorkspaceProject) => void;
  onClose: () => void;
}

function normal(path: string) {
  return path.trim().replace(/\/+$/, "") || "/";
}

export function MobileProjectPicker({ envId, envName, projects, recent, cwd, canSave, onChoose, onClose }: Props) {
  const [path, setPath] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [entries, setEntries] = useState<MobileFilePreviewData["entries"]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const paths = [...new Set([cwd, ...projects.map((p) => p.path), ...recent]
    .filter((p): p is string => Boolean(p)).map(normal))];
  const browse = (target: string) => {
    if (!target.trim().startsWith("/") || target.split("/").some((segment) => segment.startsWith("."))) {
      setError("请输入可见目录的完整绝对路径");
      return;
    }
    setError("");
    setInput(normal(target));
    if (path !== normal(target)) {
      setEntries(undefined);
      setPath(normal(target));
    }
  };
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    // 尾部斜杠令网关只列目录，不读取用户输入的文件内容。
    void companionApi.readFile(envId, path, path === "/" ? path : path + "/").then((result) => {
      if (cancelled) return;
      if (result.fileKind !== "directory") throw new Error("请选择目录");
      setEntries((result.entries ?? []).filter((entry) => entry.isDirectory && !entry.name.startsWith(".")));
    }).catch(() => {
      if (!cancelled) setError("无法打开目录，请检查路径和访问权限");
    });
    return () => { cancelled = true; };
  }, [envId, path]);

  const save = async () => {
    if (!path || busy || !entries || input.trim() !== path) return;
    if (!canSave) return onChoose(path);
    setBusy(true);
    setError("");
    try {
      const project = await companionApi.saveProject(envId, path, name?.trim());
      onChoose(project.path, project);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存项目失败");
    } finally {
      setBusy(false);
    }
  };
  const row = "flex w-full min-h-12 items-center gap-3 rounded-xl px-3 py-2 text-left text-[15px] active:bg-surface-hover";
  const button = "rounded-xl bg-accent px-4 py-2 text-[14px] font-medium text-accent-fg disabled:opacity-40";
  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end bg-black/35" onClick={() => !busy && onClose()}>
      <section
        role="dialog" aria-modal="true" aria-label="选择项目"
        className="flex max-h-[94%] flex-col overflow-hidden rounded-t-[22px] bg-background px-4 pt-3"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 pb-2">
          <h2 className="truncate pl-2 text-[16px] font-semibold">
            {name !== null ? "新建项目" : path ? "选择目录" : "选择项目"}
            <span className="ml-2 text-[13px] font-normal text-muted">{envName}</span>
          </h2>
          <button type="button" disabled={busy} className="p-3" onClick={onClose} aria-label="关闭项目选择"><X className="size-5" /></button>
        </div>
        {path === null ? (
          <div className="overflow-y-auto">
            <button className={row} onClick={() => browse(cwd || "/")}><FolderOpen className="size-5" />浏览目录</button>
            <button className={row} onClick={() => { setName(""); browse(cwd || "/"); }}>
              <FolderPlus className="size-5" />新建项目
            </button>
            {paths.length > 0 && <div className="my-2 border-t border-border px-3 pt-3 text-[12px] text-subtle">最近使用</div>}
            {paths.map((p) => (
              <button key={p} className={row} onClick={() => onChoose(p)}>
                <Folder className="size-5 shrink-0 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{projects.find((proj) => proj.path === p)?.name || p.split("/").at(-1) || "/"}</span>
                  <span className="block truncate text-[12px] text-muted">{p}</span>
                </span>
                {cwd && normal(cwd) === p && <Check className="size-5 text-accent" />}
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="flex shrink-0 items-center gap-2">
              <button aria-label="上一级目录" className="p-2" disabled={busy || path === "/"} onClick={() => browse(path.slice(0, path.lastIndexOf("/")) || "/")}>
                <ArrowUp className="size-5" />
              </button>
              <input
                aria-label="目录路径" className="min-w-0 flex-1 rounded-lg bg-surface-elevated p-2 text-[16px]"
                value={input} disabled={busy} autoCapitalize="none" autoCorrect="off" spellCheck={false}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) browse(input);
                }}
              />
              <button disabled={busy} className="p-2 text-accent" onClick={() => browse(input)}>前往</button>
            </div>
            <div className="my-2 min-h-0 overflow-y-auto">
              {!error && !entries && <p className="p-3 text-muted">正在读取目录…</p>}
              {entries?.length === 0 && <p className="p-3 text-muted">没有子目录</p>}
              {entries?.map((entry) => (
                <button key={entry.path} className={row} disabled={busy} onClick={() => browse(entry.path)}>
                  <Folder className="size-5 shrink-0 text-muted" />
                  <span className="flex-1 truncate">{entry.name}</span>
                  <ChevronRight className="size-4 text-muted" />
                </button>
              ))}
            </div>
            <div className="shrink-0 space-y-3 border-t border-border pt-3">
              {name !== null && canSave && (
                <>
                  <input
                    aria-label="项目名称" placeholder="项目名称" autoCapitalize="none" autoCorrect="off"
                    className="w-full rounded-xl bg-surface-elevated p-3 text-[16px]"
                    value={name} onChange={(e) => setName(e.target.value)} disabled={busy}
                  />
                  <p className="break-all text-[12px] text-muted">将在 {path} 下创建新文件夹</p>
                </>
              )}
              {!canSave && <p className="text-[13px] text-muted">可使用已有目录。创建文件夹或保存项目需将 Mac 端升级到 0.3.1。</p>}
              {error && <p role="alert" className="text-danger">{error}</p>}
              <div className="flex items-center justify-between">
                <button className="p-2 text-muted" disabled={busy} onClick={() => { setPath(null); setName(null); setError(""); }}>返回项目</button>
                {canSave && name === null && <button className="p-2 text-muted" disabled={busy} onClick={() => setName("")}>新建项目</button>}
                <button className={button} onClick={() => void save()}
                  disabled={busy || !entries || path !== input.trim() || (canSave && name !== null && (!name.trim() || /^[.]|[/\\]/.test(name.trim())))}>
                  {busy ? "保存中…" : name !== null && canSave ? "创建并使用" : "使用此目录"}
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
