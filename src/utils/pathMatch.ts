import type { TurnRecord } from "@/types/codex";

/**
 * 收集当前会话已知的真实文件路径（最近出现优先），用于点击正文短相对路径或裸文件名时 0ms 精准定位。
 */
export function collectKnownThreadPaths(
  turns: TurnRecord[] | undefined,
  agentModifiedPaths?: string[] | null
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: string | null | undefined) => {
    if (!raw) return;
    const norm = raw.trim().replace(/\\/g, "/");
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    out.push(norm);
  };

  // 先倒序遍历最新轮次的变更与读取路径（最近修改的文件命中优先级最高）
  if (Array.isArray(turns)) {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      const turn = turns[i];
      for (let j = (turn.items?.length ?? 0) - 1; j >= 0; j -= 1) {
        const it = turn.items[j];
        if (it.type === "fileChange" && Array.isArray(it.changes)) {
          for (const ch of it.changes) push(ch.path);
        }
        if (Array.isArray(it.commandActions)) {
          for (const act of it.commandActions) push(act.path);
        }
      }
      if (turn.turnDiff) {
        for (const line of turn.turnDiff.split(/\r?\n/)) {
          const m = /^diff --git a\/.+? b\/(.+)$/.exec(line);
          if (m?.[1]) push(m[1]);
        }
      }
    }
  }

  if (Array.isArray(agentModifiedPaths)) {
    for (let i = agentModifiedPaths.length - 1; i >= 0; i -= 1) {
      push(agentModifiedPaths[i]);
    }
  }

  return out;
}

/**
 * 当用户点击正文里的相对路径（如 `策划/设定与边界总览.md`）或裸文件名（如 `第二十一章写作包-v1.md`）时，
 * 先在本会话已知文件路径中按多段后缀优先匹配，命中则直接返回真实路径，彻底避免工作区子目录找不到文件。
 */
export function resolvePathFromKnownThreadFiles(
  targetPath: string,
  workspaceRoot: string | null | undefined,
  knownPaths: string[]
): string {
  const trimmed = targetPath.trim();
  if (!trimmed || knownPaths.length === 0) return targetPath;
  if (trimmed.startsWith("~/")) return targetPath;

  const cleanRoot = (workspaceRoot ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
  const normTarget = trimmed.replace(/\\/g, "/").replace(/^\.\//, "");

  let rel = "";
  if (!normTarget.startsWith("/")) {
    rel = normTarget.replace(/^\/+/, "");
  } else if (cleanRoot && cleanRoot !== "/" && normTarget.startsWith(`${cleanRoot}/`)) {
    rel = normTarget.slice(cleanRoot.length + 1).replace(/^\/+/, "");
  } else {
    return targetPath;
  }

  if (!rel || rel.includes("..")) return targetPath;
  const suffix = `/${rel}`;
  const basename = rel.split("/").pop() ?? rel;

  // 1. 精确一致或带前导斜杠的多段后缀匹配（如 `/策划/设定与边界总览.md`）
  const exactHit = knownPaths.find((p) => p === rel || p.endsWith(suffix));
  if (exactHit) return exactHit;

  // 2. 裸文件名回退（仅当目标本身不含 `/` 时，避免误匹配同名异目录文件）
  if (!rel.includes("/") && basename) {
    const nameSuffix = `/${basename}`;
    const nameHit = knownPaths.find((p) => p === basename || p.endsWith(nameSuffix));
    if (nameHit) return nameHit;
  }

  return targetPath;
}
