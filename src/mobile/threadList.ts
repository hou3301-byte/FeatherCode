import type { ThreadSummary } from "@/types/codex";

// 服务端通常返回秒，手机端的活动时间使用毫秒，避免同一秒内连续发送时排序不稳定。
export function activityTime(ts?: number | null) {
  if (!ts || !Number.isFinite(ts)) return 0;
  return ts < 1_000_000_000_000 ? ts * 1000 : ts;
}

export function mergeSummary(previous: ThreadSummary | undefined, next: ThreadSummary): ThreadSummary {
  const summary = { ...next };
  delete summary.turns;
  if (!previous) return summary;
  const newer = activityTime(previous.updatedAt) > activityTime(next.updatedAt);
  return {
    ...previous,
    ...summary,
    updatedAt: newer ? previous.updatedAt : next.updatedAt,
    status: newer ? previous.status : next.status,
    cwd: next.cwd || previous.cwd,
    preview: next.preview?.trim() || previous.preview,
    name: next.name && next.name !== "(untitled)" ? next.name : previous.name,
    forkedFromId: next.forkedFromId ?? previous.forkedFromId,
  };
}

export function upsertSummary(list: ThreadSummary[], next: ThreadSummary) {
  const previous = list.find((t) => t.id === next.id);
  return [mergeSummary(previous, next), ...list.filter((t) => t.id !== next.id)];
}

// 首轮写入到 thread/list 的索引可能落后于 start、read 和完成通知。
// 只短时保留手机最近操作的缺失项，避免长期保留已归档会话。
export function reconcileThreads(list: ThreadSummary[], incoming: ThreadSummary[], now: number) {
  const previous = new Map(list.map((t) => [t.id, t]));
  const result = incoming.map((thread) => {
    const current = previous.get(thread.id);
    previous.delete(thread.id);
    return mergeSummary(current, thread);
  });
  for (const thread of previous.values()) {
    if (thread.updatedAt >= now - 300_000 && !thread.archived) result.push(thread);
  }
  return result;
}
