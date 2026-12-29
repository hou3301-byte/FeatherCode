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
        dels.every((d, idx) => d.content.replace(/\s+/g, "") === adds[idx].content.replace(/\s+/g, ""))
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

/**
 * 将 Agent 本轮修改、Agent 本会话修改与 Git 工作区原有修改严格分离并标记归属，
 * 避免把用户原有工作区修改误判为 Agent 修改。
 */
export function classifyChangesByOrigin(params: {
  turnDiffFiles: ParsedDiffFile[];
  sessionFilePaths: Set<string>;
  workspaceGitDiffFiles: ParsedDiffFile[];
}): {
  agentTurnFiles: ParsedDiffFile[];
  agentSessionFiles: ParsedDiffFile[];
  workspaceOriginalFiles: ParsedDiffFile[];
} {
  const turnPathSet = new Set(params.turnDiffFiles.map((f) => normalizeRelPath(f.path)));
  const sessionPathSet = new Set(
    Array.from(params.sessionFilePaths).map((p) => normalizeRelPath(p))
  );

  const agentTurnFiles = params.turnDiffFiles.map((f) => ({
    ...f,
    origin: "agentTurn" as const,
  }));

  const agentSessionFiles: ParsedDiffFile[] = [];
  const workspaceOriginalFiles: ParsedDiffFile[] = [];

  for (const wf of params.workspaceGitDiffFiles) {
    const norm = normalizeRelPath(wf.path);
    if (turnPathSet.has(norm)) {
      continue;
    }
    if (sessionPathSet.has(norm)) {
      agentSessionFiles.push({ ...wf, origin: "agentSession" });
    } else {
      workspaceOriginalFiles.push({ ...wf, origin: "workspaceOriginal" });
    }
  }

  return { agentTurnFiles, agentSessionFiles, workspaceOriginalFiles };
}

export function normalizeRelPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}
