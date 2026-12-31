import {
  formatDisplayDiffPath,
  isPathScopedToSession,
  normalizeDiffMatchKey,
  parseUnifiedDiff,
} from "./diffParser";
import type { TurnRecord } from "@/types/codex";

export interface TurnFileSummaryEntry {
  /** 原始路径（尽量保留绝对路径便于打开原文件） */
  path: string;
  /** 相对工作区的清爽展示路径 */
  displayPath: string;
  fileName: string;
  added: number;
  removed: number;
  status: "added" | "modified" | "deleted";
}

export interface TurnFileSummary {
  files: TurnFileSummaryEntry[];
  totalAdded: number;
  totalRemoved: number;
  diffText: string;
}

function countDiffLines(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) added += 1;
    else if (line.startsWith("-")) removed += 1;
  }
  return { added, removed };
}

/**
 * 提取单个轮次中属于当前会话项目的统一文件变更列表（过滤跨项目串入、同文件多次编辑自动合并）
 */
export function summarizeTurnFileChanges(
  turn: TurnRecord,
  cwd?: string | null,
  threadId?: string | null
): TurnFileSummary | null {
  return summarizeTurnsFileChanges([turn], cwd, threadId);
}

/**
 * 提取一组轮次（如整个会话）中属于当前会话项目的文件变更汇总，
 * 严格隔离其他项目路径并按归一化相对路径合并重复编辑。
 */
export function summarizeTurnsFileChanges(
  turns: TurnRecord[],
  cwd?: string | null,
  threadId?: string | null
): TurnFileSummary | null {
  const byKey = new Map<string, TurnFileSummaryEntry>();
  const diffChunks: string[] = [];
  const seenDiffChunks = new Set<string>();

  const pushDiffChunk = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed || seenDiffChunks.has(trimmed)) return;
    seenDiffChunks.add(trimmed);
    diffChunks.push(trimmed);
  };

  for (const turn of turns) {
    if (turn.turnDiff?.trim()) {
      const parsed = parseUnifiedDiff(turn.turnDiff, "agentTurn");
      for (const f of parsed) {
        if (!isPathScopedToSession(f.path, cwd, threadId)) continue;
        if (f.rawDiff.trim()) pushDiffChunk(f.rawDiff);
        const key = normalizeDiffMatchKey(f.path, cwd);
        const prev = byKey.get(key);
        if (prev) {
          prev.added += f.additions;
          prev.removed += f.deletions;
          if (prev.status !== "added" && f.status === "deleted") {
            prev.status = "deleted";
          }
        } else {
          const displayPath = formatDisplayDiffPath(f.path, cwd);
          byKey.set(key, {
            path: f.path,
            displayPath,
            fileName: displayPath.split("/").pop() || displayPath,
            added: f.additions,
            removed: f.deletions,
            status:
              f.status === "added" ? "added" : f.status === "deleted" ? "deleted" : "modified",
          });
        }
      }
    }

    for (const item of turn.items ?? []) {
      if (item.type !== "fileChange" || !Array.isArray(item.changes)) continue;
      for (const ch of item.changes) {
        if (!ch.path) continue;
        if (!isPathScopedToSession(ch.path, cwd, threadId)) continue;
        if (ch.diff?.trim()) {
          pushDiffChunk(ch.diff);
        }
        const key = normalizeDiffMatchKey(ch.path, cwd);
        const existing = byKey.get(key);
        if (existing) {
          // 用真实绝对路径覆盖 diff header 剥离掉前导斜杠的路径，便于点击查看原文件
          if (ch.path.startsWith("/") && !existing.path.startsWith("/")) {
            existing.path = ch.path;
          }
          continue;
        }
        const stats = ch.diff ? countDiffLines(ch.diff) : { added: 0, removed: 0 };
        const st =
          ch.kind?.type === "add" ? "added" : ch.kind?.type === "delete" ? "deleted" : "modified";
        const displayPath = formatDisplayDiffPath(ch.path, cwd);
        byKey.set(key, {
          path: ch.path,
          displayPath,
          fileName: displayPath.split("/").pop() || displayPath,
          added: stats.added,
          removed: stats.removed,
          status: st,
        });
      }
    }
  }

  const files = Array.from(byKey.values());
  if (files.length === 0) return null;
  let totalAdded = 0;
  let totalRemoved = 0;
  for (const f of files) {
    totalAdded += f.added;
    totalRemoved += f.removed;
  }
  return {
    files,
    totalAdded,
    totalRemoved,
    diffText: diffChunks.join("\n"),
  };
}
