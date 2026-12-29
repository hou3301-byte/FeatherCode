import React, { useMemo, useState } from "react";
import {
  Columns2,
  Eye,
  FileDiff,
  RefreshCw,
  Rows3,
  ShieldCheck,
} from "lucide-react";
import {
  buildSideBySideRows,
  classifyChangesByOrigin,
  parseUnifiedDiff,
  type DiffChangeOrigin,
  type ParsedDiffFile,
} from "./diffParser";

interface DiffPanelProps {
  turnDiffText: string;
  sessionModifiedPaths: string[];
  workspaceGitDiffText: string;
  onRefreshGit: () => void;
  onOpenOriginalFile: (relPath: string) => void;
}

const ORIGIN_META: Record<DiffChangeOrigin, { label: string; desc: string; badge: string }> = {
  agentTurn: {
    label: "Agent 本轮修改",
    desc: "由当前任务轮次直接生成的文件变更",
    badge: "bg-accent-subtle text-accent",
  },
  agentSession: {
    label: "Agent 本会话修改",
    desc: "当前会话早期轮次产生、仍保留在工作区的变更",
    badge: "bg-surface-elevated text-foreground",
  },
  workspaceOriginal: {
    label: "工作区原有修改（只读）",
    desc: "非本会话 Agent 产生的 Git 变更，严格保护不被误回滚",
    badge: "bg-warning/15 text-warning",
  },
};

const STATUS_BADGE: Record<ParsedDiffFile["status"], { text: string; cls: string }> = {
  added: { text: "新增", cls: "text-success" },
  modified: { text: "修改", cls: "text-accent" },
  deleted: { text: "删除", cls: "text-danger" },
  renamed: { text: "重命名", cls: "text-warning" },
};

export const DiffPanel: React.FC<DiffPanelProps> = ({
  turnDiffText,
  sessionModifiedPaths,
  workspaceGitDiffText,
  onRefreshGit,
  onOpenOriginalFile,
}) => {
  const [viewMode, setViewMode] = useState<"unified" | "split">("unified");
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [expandedLargeFiles, setExpandedLargeFiles] = useState<Record<string, boolean>>({});

  const grouped = useMemo(() => {
    const turnDiffFiles = parseUnifiedDiff(turnDiffText, "agentTurn", ignoreWhitespace);
    const workspaceGitDiffFiles = parseUnifiedDiff(
      workspaceGitDiffText,
      "workspaceOriginal",
      ignoreWhitespace
    );
    return classifyChangesByOrigin({
      turnDiffFiles,
      sessionFilePaths: new Set(sessionModifiedPaths),
      workspaceGitDiffFiles,
    });
  }, [turnDiffText, sessionModifiedPaths, workspaceGitDiffText, ignoreWhitespace]);

  const allFiles = useMemo(
    () => [
      ...grouped.agentTurnFiles,
      ...grouped.agentSessionFiles,
      ...grouped.workspaceOriginalFiles,
    ],
    [grouped]
  );

  const activeFile =
    allFiles.find((f) => f.path === selectedPath) ?? allFiles[0] ?? null;

  const sideBySideRows = useMemo(() => {
    if (!activeFile || viewMode !== "split") return [];
    const lines =
      activeFile.isLarge && !expandedLargeFiles[activeFile.path]
        ? activeFile.lines.slice(0, 300)
        : activeFile.lines;
    return buildSideBySideRows(lines);
  }, [activeFile, viewMode, expandedLargeFiles]);

  const visibleLines = useMemo(() => {
    if (!activeFile) return [];
    if (activeFile.isLarge && !expandedLargeFiles[activeFile.path]) {
      return activeFile.lines.slice(0, 300);
    }
    return activeFile.lines;
  }, [activeFile, expandedLargeFiles]);

  return (
    <div className="flex h-full flex-col">
      {/* 顶部控制条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setViewMode("unified")}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 ${
              viewMode === "unified"
                ? "bg-surface-elevated font-medium text-foreground"
                : "text-muted hover:bg-surface-hover"
            }`}
          >
            <Rows3 className="h-3.5 w-3.5" />
            <span>Unified</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode("split")}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 ${
              viewMode === "split"
                ? "bg-surface-elevated font-medium text-foreground"
                : "text-muted hover:bg-surface-hover"
            }`}
          >
            <Columns2 className="h-3.5 w-3.5" />
            <span>对比</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted">
            <input
              type="checkbox"
              checked={ignoreWhitespace}
              onChange={(e) => setIgnoreWhitespace(e.target.checked)}
              className="accent-accent"
            />
            <span>忽略空白</span>
          </label>
          <button
            type="button"
            onClick={onRefreshGit}
            className="rounded p-1 text-muted hover:bg-surface-hover hover:text-foreground"
            title="刷新工作区 Git Diff"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {allFiles.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center text-xs text-subtle">
          <FileDiff className="h-6 w-6 opacity-50" />
          <div>当前任务与 Git 工作区暂无文件变更</div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* 变更文件归属分组列表 */}
          <div className="max-h-48 shrink-0 overflow-y-auto border-b border-border px-2 py-2">
            {(
              [
                ["agentTurn", grouped.agentTurnFiles],
                ["agentSession", grouped.agentSessionFiles],
                ["workspaceOriginal", grouped.workspaceOriginalFiles],
              ] as Array<[DiffChangeOrigin, ParsedDiffFile[]]>
            ).map(([origin, files]) => {
              if (files.length === 0) return null;
              const meta = ORIGIN_META[origin];
              return (
                <div key={origin} className="mb-2 last:mb-0">
                  <div
                    className="mb-1 flex items-center justify-between px-1.5 text-[11px]"
                    title={meta.desc}
                  >
                    <span className={`rounded px-1.5 py-0.5 font-medium ${meta.badge}`}>
                      {meta.label} ({files.length})
                    </span>
                  </div>
                  <div className="space-y-0.5">
                    {files.map((f) => {
                      const active = activeFile?.path === f.path;
                      const st = STATUS_BADGE[f.status];
                      return (
                        <button
                          key={`${origin}-${f.path}`}
                          type="button"
                          onClick={() => setSelectedPath(f.path)}
                          className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs transition-colors ${
                            active
                              ? "bg-surface-elevated font-medium text-foreground"
                              : "text-muted hover:bg-surface-hover hover:text-foreground"
                          }`}
                        >
                          <span className={`shrink-0 text-[10px] font-semibold ${st.cls}`}>
                            {st.text}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">
                            {f.path}
                          </span>
                          <span className="shrink-0 font-mono text-[11px]">
                            <span className="text-success">+{f.additions}</span>{" "}
                            <span className="text-danger">-{f.deletions}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 选中文件的 Diff 内容 */}
          {activeFile && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-elevated/60 px-3 py-1.5 text-xs">
                <div className="min-w-0 truncate font-mono text-[11.5px] font-medium text-foreground">
                  {activeFile.path}
                </div>
                <button
                  type="button"
                  onClick={() => onOpenOriginalFile(activeFile.path)}
                  className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] text-accent hover:bg-surface-hover"
                >
                  <Eye className="h-3 w-3" />
                  <span>原文件</span>
                </button>
              </div>

              <div className="flex-1 overflow-auto font-mono text-[12px] leading-5">
                {viewMode === "unified" ? (
                  <table className="w-full border-collapse">
                    <tbody>
                      {visibleLines.map((line, idx) => {
                        const rowCls =
                          line.type === "add"
                            ? "bg-diff-add-bg text-diff-add-fg"
                            : line.type === "del"
                              ? "bg-diff-del-bg text-diff-del-fg"
                              : line.type === "hunk"
                                ? "bg-surface-elevated text-subtle"
                                : "text-foreground";
                        return (
                          <tr key={idx} className={rowCls}>
                            <td className="w-10 select-none border-r border-border/50 px-1.5 text-right text-[10.5px] text-subtle">
                              {line.oldLineNo ?? ""}
                            </td>
                            <td className="w-10 select-none border-r border-border/50 px-1.5 text-right text-[10.5px] text-subtle">
                              {line.newLineNo ?? ""}
                            </td>
                            <td className="w-4 select-none px-1 text-center opacity-70">
                              {line.type === "add" ? "+" : line.type === "del" ? "-" : " "}
                            </td>
                            <td className="whitespace-pre pr-3">{line.content}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full table-fixed border-collapse">
                    <tbody>
                      {sideBySideRows.map((row, idx) => (
                        <tr key={idx}>
                          <td
                            className={`w-1/2 border-r border-border align-top ${
                              row.left?.type === "del"
                                ? "bg-diff-del-bg text-diff-del-fg"
                                : row.left?.type === "hunk"
                                  ? "bg-surface-elevated text-subtle"
                                  : "text-foreground"
                            }`}
                          >
                            <div className="flex">
                              <span className="w-9 shrink-0 select-none px-1 text-right text-[10.5px] text-subtle">
                                {row.left?.oldLineNo ?? ""}
                              </span>
                              <span className="overflow-x-auto whitespace-pre px-1.5">
                                {row.left?.content ?? ""}
                              </span>
                            </div>
                          </td>
                          <td
                            className={`w-1/2 align-top ${
                              row.right?.type === "add"
                                ? "bg-diff-add-bg text-diff-add-fg"
                                : row.right?.type === "hunk"
                                  ? "bg-surface-elevated text-subtle"
                                  : "text-foreground"
                            }`}
                          >
                            <div className="flex">
                              <span className="w-9 shrink-0 select-none px-1 text-right text-[10.5px] text-subtle">
                                {row.right?.newLineNo ?? ""}
                              </span>
                              <span className="overflow-x-auto whitespace-pre px-1.5">
                                {row.right?.content ?? ""}
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {activeFile.isLarge && !expandedLargeFiles[activeFile.path] && (
                  <div className="border-t border-border p-3 text-center">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedLargeFiles((prev) => ({
                          ...prev,
                          [activeFile.path]: true,
                        }))
                      }
                      className="rounded border border-border bg-surface-elevated px-3 py-1 text-xs text-foreground hover:bg-surface-hover"
                    >
                      该文件差异共 {activeFile.lines.length} 行，当前仅展示前 300 行 · 点击展开全部
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 border-t border-border bg-surface px-3 py-1.5 text-[11px] text-subtle">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-success" />
                <span>只读安全审查视图：严禁自动执行 git reset --hard 等破坏性回滚操作</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
