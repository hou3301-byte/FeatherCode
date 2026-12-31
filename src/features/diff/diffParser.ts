export type DiffChangeOrigin = "agentTurn" | "agentSession" | "workspaceOriginal";

export interface DiffLine {
  type: "context" | "add" | "del" | "hunk" | "meta";
  content: string;
  oldLineNo: number | null;
  newLineNo: number | null;
}

export interface ParsedDiffFile {
  path: string;
  oldPath?: string;
  status: "added" | "modified" | "deleted" | "renamed";
  additions: number;
  deletions: number;
  lines: DiffLine[];
  rawDiff: string;
  origin: DiffChangeOrigin;
  isLarge: boolean;
}

export interface SideBySideRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

const LARGE_DIFF_LINE_LIMIT = 1500;

/**
 * 解析标准 Unified Diff 文本为按文件分组的结构化模型
 */
export function parseUnifiedDiff(
  diffText: string,
  origin: DiffChangeOrigin,
  ignoreWhitespace = false
): ParsedDiffFile[] {
  if (!diffText || !diffText.trim()) return [];
  const rawLines = diffText.split(/\r?\n/);
  const files: ParsedDiffFile[] = [];

  let current: ParsedDiffFile | null = null;
  let oldLine = 0;
  let newLine = 0;
  let rawBuf: string[] = [];

  const finalizeCurrent = () => {
    if (!current) return;
    current.rawDiff = rawBuf.join("\n");
    if (ignoreWhitespace) {
      current.lines = filterWhitespaceOnlyHunks(current.lines);
      current.additions = current.lines.filter((l) => l.type === "add").length;
      current.deletions = current.lines.filter((l) => l.type === "del").length;
    }
    current.isLarge = current.lines.length > LARGE_DIFF_LINE_LIMIT;
    files.push(current);
    current = null;
    rawBuf = [];
  };

  for (const line of rawLines) {
    if (line.startsWith("diff --git ")) {
      finalizeCurrent();
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      const oldPath = match?.[1];
      const newPath = match?.[2] ?? line.replace("diff --git ", "").trim();
      current = {
        path: newPath,
        oldPath: oldPath !== newPath ? oldPath : undefined,
        status: "modified",
        additions: 0,
        deletions: 0,
        lines: [],
        rawDiff: "",
        origin,
        isLarge: false,
      };
      rawBuf = [line];
      continue;
    }

    // 兼容无 `diff --git` 头的单文件补丁（例如 FileUpdateChange.diff）
    if (!current && (line.startsWith("--- ") || line.startsWith("@@ "))) {
      current = {
        path: "变更补丁",
        status: "modified",
        additions: 0,
        deletions: 0,
        lines: [],
        rawDiff: "",
        origin,
        isLarge: false,
      };
      rawBuf = [];
    }

    if (!current) continue;
    rawBuf.push(line);

    if (line.startsWith("new file mode")) {
      current.status = "added";
      continue;
    }
    if (line.startsWith("deleted file mode")) {
      current.status = "deleted";
      continue;
    }
    if (line.startsWith("rename from ")) {
      current.status = "renamed";
      current.oldPath = line.slice("rename from ".length).trim();
      continue;
    }
    if (line.startsWith("rename to ")) {
      current.path = line.slice("rename to ".length).trim();
      continue;
    }
    if (line.startsWith("+++ ")) {
      const p = line.slice(4).trim().replace(/^b\//, "");
      if (p && p !== "/dev/null" && (current.path === "变更补丁" || !current.path)) {
        current.path = p;
      }
      continue;
    }
    if (line.startsWith("--- ") || line.startsWith("index ")) {
      continue;
    }

    if (line.startsWith("@@ ")) {
      const hunkMatch = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (hunkMatch) {
        oldLine = Number.parseInt(hunkMatch[1], 10);
        newLine = Number.parseInt(hunkMatch[2], 10);
      }
      current.lines.push({
        type: "hunk",
        content: line,
        oldLineNo: null,
        newLineNo: null,
      });
      continue;
    }

    if (line.startsWith("+")) {
      current.additions += 1;
      current.lines.push({
        type: "add",
        content: line.slice(1),
        oldLineNo: null,
        newLineNo: newLine++,
      });
    } else if (line.startsWith("-")) {
      current.deletions += 1;
      current.lines.push({
        type: "del",
        content: line.slice(1),
        oldLineNo: oldLine++,
        newLineNo: null,
      });
    } else if (line.startsWith(" ")) {
      current.lines.push({
        type: "context",
        content: line.slice(1),
        oldLineNo: oldLine++,
        newLineNo: newLine++,
      });
    } else if (line.startsWith("\\ No newline")) {
      current.lines.push({
        type: "meta",
        content: line,
        oldLineNo: null,
        newLineNo: null,
      });
    }
  }

  finalizeCurrent();
  return files;
}

/**
 * 忽略纯空白变更：若相邻 del 与 add 仅在空白符上存在差异，降级为 context 行
 */
function filterWhitespaceOnlyHunks(lines: DiffLine[]): DiffLine[] {
  const out: DiffLine[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type === "del") {
      const dels: DiffLine[] = [];
      while (i < lines.length && lines[i].type === "del") {
        dels.push(lines[i++]);
      }
      const adds: DiffLine[] = [];
      while (i < lines.length && lines[i].type === "add") {
        adds.push(lines[i++]);
      }
      if (
        dels.length === adds.length &&
        dels.every(
          (d, idx) => d.content.replace(/\s+/g, "") === adds[idx].content.replace(/\s+/g, "")
        )
      ) {
        for (let k = 0; k < adds.length; k++) {
          out.push({
            type: "context",
            content: adds[k].content,
            oldLineNo: dels[k].oldLineNo,
            newLineNo: adds[k].newLineNo,
          });
        }
      } else {
        out.push(...dels, ...adds);
      }
    } else {
      out.push(lines[i++]);
    }
  }
  return out;
}

/**
 * 将 Unified Diff 行序列转换为 Side-by-Side 对齐行
 */
export function buildSideBySideRows(lines: DiffLine[]): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.type === "hunk" || line.type === "meta") {
      rows.push({ left: line, right: line });
      i++;
      continue;
    }
    if (line.type === "context") {
      rows.push({ left: line, right: line });
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].type === "del") {
      dels.push(lines[i++]);
    }
    while (i < lines.length && lines[i].type === "add") {
      adds.push(lines[i++]);
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      rows.push({
        left: dels[k] ?? null,
        right: adds[k] ?? null,
      });
    }
  }
  return rows;
}

/** 识别是否像是绝对文件系统路径（兼容 `diff --git` 剥离了前导 `/` 的情形，如 `Users/...`、`home/...`、`mnt/...`） */
function looksLikeAbsoluteFsPath(p: string): boolean {
  const norm = p.replace(/\\/g, "/").trim();
  if (norm.startsWith("/")) return true;
  return /^(Users|home|mnt|opt|var|tmp|private|etc|srv|root|Volumes)\//.test(norm);
}

/**
 * 判断一条 Diff 文件路径是否属于当前会话的工作区或本会话专属 brain 产物目录。
 * 目的：彻底隔离同一 AGY 进程多项目并发时串入的其他项目文件（如 `fproject-api` 会话中混入 `/Users/momo/xs/春水/...`）。
 */
export function isPathScopedToSession(
  filePath: string,
  cwd?: string | null,
  threadId?: string | null
): boolean {
  const norm = filePath.replace(/\\/g, "/").trim();
  if (!norm || norm === "变更补丁") return true;

  // 若无项目目录约束，默认放行
  if (!cwd || !cwd.trim() || cwd.trim() === "/") return true;

  // 相对路径（如 Git Diff 输出的 `app/models/im/message.php`）天然属于当前 cwd
  if (!looksLikeAbsoluteFsPath(norm)) return true;

  const cleanFile = norm.replace(/^\/+/, "");
  const cleanCwd = cwd.replace(/\\/g, "/").trim().replace(/^\/+/, "").replace(/\/+$/, "");

  // 1. 位于当前项目目录内（含 macOS OrbStack 挂载路径 `/mnt/mac/Users/...` 与 `/Users/...` 互认）
  if (cleanFile === cleanCwd || cleanFile.startsWith(`${cleanCwd}/`)) return true;
  const fileNoMnt = cleanFile.replace(/^mnt\/mac\//, "");
  const cwdNoMnt = cleanCwd.replace(/^mnt\/mac\//, "");
  if (fileNoMnt === cwdNoMnt || fileNoMnt.startsWith(`${cwdNoMnt}/`)) return true;

  // 2. 位于当前会话专属的 Antigravity brain 产物目录内（如 `.gemini/antigravity-cli/brain/<threadId>/...`）
  if (threadId && threadId.trim()) {
    const tid = threadId.trim();
    if (
      cleanFile.includes(`/.gemini/antigravity-cli/brain/${tid}/`) ||
      cleanFile.includes(`/.gemini/antigravity/brain/${tid}/`) ||
      cleanFile.startsWith(`.gemini/antigravity-cli/brain/${tid}/`) ||
      cleanFile.startsWith(`.gemini/antigravity/brain/${tid}/`)
    ) {
      return true;
    }
  }

  return false;
}

/** 将冗长的绝对路径格式化为更清爽的相对工作区路径（或产物短路径） */
export function formatDisplayDiffPath(filePath: string, cwd?: string | null): string {
  const norm = filePath.replace(/\\/g, "/").trim();
  if (!cwd || !cwd.trim()) return norm;
  const cleanFile = norm.replace(/^\/+/, "");
  const cleanCwd = cwd.replace(/\\/g, "/").trim().replace(/^\/+/, "").replace(/\/+$/, "");
  if (cleanFile.startsWith(`${cleanCwd}/`)) {
    return cleanFile.slice(cleanCwd.length + 1);
  }
  const fileNoMnt = cleanFile.replace(/^mnt\/mac\//, "");
  const cwdNoMnt = cleanCwd.replace(/^mnt\/mac\//, "");
  if (fileNoMnt.startsWith(`${cwdNoMnt}/`)) {
    return fileNoMnt.slice(cwdNoMnt.length + 1);
  }
  const brainMatch = /\.gemini\/antigravity(?:-cli)?\/brain\/[^/]+\/(.+)$/.exec(cleanFile);
  if (brainMatch?.[1]) {
    return `文档/${brainMatch[1]}`;
  }
  return norm;
}

/**
 * 合并同一路径在单轮或本会话内多次编辑产生的重复 Diff 条目，
 * 避免同一文件在变更文件列表里重复出现多次。
 */
export function mergeDiffFilesByPath(
  files: ParsedDiffFile[],
  cwd?: string | null
): ParsedDiffFile[] {
  const byKey = new Map<string, ParsedDiffFile>();
  for (const f of files) {
    const key = normalizeDiffMatchKey(f.path, cwd);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...f, lines: [...f.lines] });
      continue;
    }
    const mergedLines = [...existing.lines, ...f.lines];
    existing.lines = mergedLines;
    existing.additions += f.additions;
    existing.deletions += f.deletions;
    existing.rawDiff = [existing.rawDiff, f.rawDiff].filter(Boolean).join("\n");
    existing.isLarge = mergedLines.length > LARGE_DIFF_LINE_LIMIT;
    // 如果最初是新增、后续继续编辑，对外状态仍应视为新增
    if (existing.status !== "added" && f.status === "deleted") {
      existing.status = "deleted";
    }
  }
  return Array.from(byKey.values());
}

/**
 * 将 Agent 本轮修改、Agent 本会话修改与 Git 工作区原有修改严格分离并标记归属，
 * 避免把用户原有工作区修改误判为 Agent 修改，也避免把早期轮次修改错标为“本轮修改”。
 */
export function classifyChangesByOrigin(params: {
  turnDiffFiles: ParsedDiffFile[];
  sessionDiffFiles?: ParsedDiffFile[];
  sessionFilePaths: Set<string>;
  workspaceGitDiffFiles: ParsedDiffFile[];
  cwd?: string | null;
  threadId?: string | null;
}): {
  agentTurnFiles: ParsedDiffFile[];
  agentSessionFiles: ParsedDiffFile[];
  workspaceOriginalFiles: ParsedDiffFile[];
} {
  const { cwd, threadId } = params;
  const scopedTurnFiles = mergeDiffFilesByPath(
    params.turnDiffFiles.filter((f) => isPathScopedToSession(f.path, cwd, threadId)),
    cwd
  );
  const turnPathSet = new Set(scopedTurnFiles.map((f) => normalizeDiffMatchKey(f.path, cwd)));

  const sessionPathSet = new Set(
    Array.from(params.sessionFilePaths)
      .filter((p) => isPathScopedToSession(p, cwd, threadId))
      .map((p) => normalizeDiffMatchKey(p, cwd))
  );

  const agentTurnFiles = scopedTurnFiles.map((f) => ({
    ...f,
    origin: "agentTurn" as const,
  }));

  const agentSessionByKey = new Map<string, ParsedDiffFile>();
  // 1. 先放入本会话历史轮次由 Agent 实际产生的 Diff（剔除已在本轮出现的路径）
  const scopedSessionDiffs = mergeDiffFilesByPath(
    (params.sessionDiffFiles ?? []).filter((f) => isPathScopedToSession(f.path, cwd, threadId)),
    cwd
  );
  for (const sf of scopedSessionDiffs) {
    const key = normalizeDiffMatchKey(sf.path, cwd);
    if (turnPathSet.has(key)) continue;
    agentSessionByKey.set(key, { ...sf, origin: "agentSession" });
  }

  const workspaceOriginalFiles: ParsedDiffFile[] = [];
  for (const wf of params.workspaceGitDiffFiles) {
    const key = normalizeDiffMatchKey(wf.path, cwd);
    if (turnPathSet.has(key)) {
      continue;
    }
    if (sessionPathSet.has(key) || agentSessionByKey.has(key)) {
      // 若工作区仍有未提交变更，优先使用实时工作区 Git Diff 反映当前真实状态
      agentSessionByKey.set(key, { ...wf, origin: "agentSession" });
    } else {
      workspaceOriginalFiles.push({ ...wf, origin: "workspaceOriginal" });
    }
  }

  return {
    agentTurnFiles,
    agentSessionFiles: Array.from(agentSessionByKey.values()),
    workspaceOriginalFiles,
  };
}

export function normalizeDiffMatchKey(p: string, cwd?: string | null): string {
  const rel = formatDisplayDiffPath(p, cwd);
  return normalizeRelPath(rel).replace(/^\/+/, "");
}

export function normalizeRelPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}
