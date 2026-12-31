import { useState } from "react";
import { createPortal } from "react-dom";
import { FolderInput } from "lucide-react";
import { deriveThreadTitle } from "@/i18n/zhCN";
import type { ThreadSummary, WorkspaceProject } from "@/types/codex";

interface Props {
  thread: ThreadSummary;
  projects: WorkspaceProject[];
  onMove: (threadId: string, cwd: string) => Promise<void>;
  mobile?: boolean;
}

export function MoveThreadButton({ thread, projects, onMove, mobile }: Props) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const choices = projects.filter((p) => p.path !== thread.cwd);
  if (!choices.length) return null;
  const title = deriveThreadTitle(thread.name, thread.preview);
  const move = async () => {
    if (!path || busy) return;
    setBusy(true);
    setError("");
    try {
      await onMove(thread.id, path);
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" title="移动到其他项目" aria-label={`移动会话「${title}」`}
        className={`shrink-0 rounded-lg text-subtle hover:bg-surface hover:text-foreground ${mobile ? "p-2.5" : "p-1"}`}
        onClick={() => { setError(""); setPath(""); setOpen(true); }}>
        <FolderInput className={mobile ? "size-4" : "size-3"} />
      </button>
      {open && createPortal(
        <dialog ref={(node) => { if (node && !node.open) node.showModal(); }} aria-label="移动会话"
          onCancel={(e) => { if (busy) e.preventDefault(); else setOpen(false); }}
          className="fixed inset-0 m-auto w-[min(92vw,440px)] rounded-2xl border border-border bg-background p-5 text-left text-foreground shadow-xl backdrop:bg-black/35">
          <h2 className="text-base font-semibold">移动会话</h2>
          <p className="mt-2 truncate text-sm">{title}</p>
          <p className="mt-1 break-all text-xs text-muted">{thread.cwd}</p>
          <select aria-label="目标项目" value={path} disabled={busy} onChange={(e) => setPath(e.target.value)}
            className="mt-4 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm">
            <option value="" disabled>选择目标项目</option>
            {choices.map((p) => <option key={p.path} value={p.path}>{p.name} · {p.path}</option>)}
          </select>
          {path && <p className="mt-2 break-all text-xs">{path}</p>}
          <p className="mt-3 text-xs leading-relaxed text-muted">后续消息将使用新工作目录。历史消息保留，文件和 Git 变更不会移动。</p>
          {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
          <div className="mt-5 flex justify-end gap-2 text-sm">
            <button type="button" className="rounded-lg px-4 py-2 hover:bg-surface-hover" disabled={busy}
              onClick={() => setOpen(false)}>取消</button>
            <button type="button" className="rounded-lg bg-accent px-4 py-2 text-accent-fg disabled:opacity-40"
              disabled={busy || !path} onClick={() => void move()}>{busy ? "移动中…" : "确认移动"}</button>
          </div>
        </dialog>, document.body)}
    </>
  );
}
