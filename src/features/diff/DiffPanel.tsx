import { InspectorSplit } from "./InspectorSplit";
import React, { useEffect, useMemo, useState } from "react";
import {
  Columns2,
  Eye,
  FileDiff,
  RefreshCw,
  RotateCcw,
  Rows3,
  ShieldCheck,
} from "lucide-react";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import {
  buildSideBySideRows,
  classifyChangesByOrigin,
  formatDisplayDiffPath,
  normalizeDiffMatchKey,
  parseUnifiedDiff,
  type DiffChangeOrigin,
  type ParsedDiffFile,
} from "./diffParser";

interface DiffPanelProps {
  /** 本轮（或用户指定审查轮次）的 Unified Diff */
  turnDiffText: string;
  /** 本会话全部轮次产生的 Agent Diff（用于准确归入「Agent 本会话修改」，不再把历史轮次误标为「本轮修改」） */
  sessionDiffText?: string;
  sessionModifiedPaths: string[];
  workspaceGitDiffText: string;
  cwd?: string | null;
  threadId?: string | null;
  /** 外部点击某个修改文件时，请求自动高亮定位到该文件的 Diff */
  preferredFilePath?: string | null;
  /** 正在查看指定历史轮次时显示提示并提供一键返回 */
  scopedTurnLabel?: string | null;
  onClearScopedTurn?: () => void;
  onRefreshGit: () => void;
  onOpenOriginalFile: (relPath: string) => void;
  onFileContextMenu?: (e: React.MouseEvent, relPath: string) => void;
}

const ORIGIN_META: Record<DiffChangeOrigin, { label: string; desc: string; badge: string }> = {
  agentTurn: {
    label: "Agent 本轮修改",
    desc: "由当前任务轮次直接生成的文件变更",
    badge: "bg-accent-subtle text-accent",
  },
  agentSession: {
    label: "Agent 本会话修改",
    desc: "当前会话早期轮次产生的变更",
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
  sessionDiffText = "",
  sessionModifiedPaths,
  workspaceGitDiffText,
  cwd = null,
  threadId = null,
  preferredFilePath = null,
  scopedTurnLabel = null,
  onClearScopedTurn,
  onRefreshGit,
  onOpenOriginalFile,
  onFileContextMenu,
}) => {
  const [viewMode, setViewMode] = useState<"unified" | "split">("unified");
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [expandedLargeFiles, setExpandedLargeFiles] = useState<Record<string, boolean>>({});

  const grouped = useMemo(() => {
    const turnDiffFiles = parseUnifiedDiff(turnDiffText, "agentTurn", ignoreWhitespace);
    const sessionDiffFiles = parseUnifiedDiff(sessionDiffText, "agentSession", ignoreWhitespace);
    const workspaceGitDiffFiles = parseUnifiedDiff(
      workspaceGitDiffText,
      "workspaceOriginal",
      ignoreWhitespace
    );
    return classifyChangesByOrigin({
      turnDiffFiles,
      sessionDiffFiles,
      sessionFilePaths: new Set(sessionModifiedPaths),
      workspaceGitDiffFiles,
      cwd,
      threadId,
    });
  }, [
    turnDiffText,
    sessionDiffText,
    sessionModifiedPaths,
    workspaceGitDiffText,
    ignoreWhitespace,
    cwd,
    threadId,
  ]);

  const allFiles = useMemo(
    () => [
      ...grouped.agentTurnFiles,
      ...grouped.agentSessionFiles,
      ...grouped.workspaceOriginalFiles,
    ],
    [grouped]
  );

  // 响应外部点击某个修改文件：按归一化相对路径自动定位到目标 Diff
  useEffect(() => {
    if (!preferredFilePath) return;
    const targetKey = normalizeDiffMatchKey(preferredFilePath, cwd);
    const matched = allFiles.find(
      (f) => f.path === preferredFilePath || normalizeDiffMatchKey(f.path, cwd) === targetKey
    );
    if (matched) {
      setSelectedPath(matched.path);
    }
  }, [preferredFilePath, allFiles, cwd]);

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

      {/* 指定历史轮次审查提示条 */}
      {scopedTurnLabel && onClearScopedTurn && (
        <div className="flex items-center justify-between gap-2 border-b border-border/80 bg-accent-subtle/60 px-3 py-1.5 text-[11.5px]">
          <span className="truncate font-medium text-foreground">{scopedTurnLabel}</span>
          <button
            type="button"
            onClick={onClearScopedTurn}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-surface/80"
          >
            <RotateCcw className="h-3 w-3" />
            <span>返回本会话</span>
          </button>
        </div>
      )}

      {allFiles.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center text-xs text-subtle">
          <FileDiff className="h-6 w-6 opacity-50" />
          <div>当前会话与 Git 工作区暂无文件变更</div>
        </div>
      ) : (
        <InspectorSplit title="变更文件" list={
          <div className="px-1.5 py-1">
            {(
              [
                ["agentTurn", grouped.agentTurnFiles],
                ["agentSession", grouped.agentSessionFiles],
                ["workspaceOriginal", grouped.workspaceOriginalFiles],
              ] as Array<[DiffChangeOrigin, ParsedDiffFile[]]>
            ).map(([origin, files]) => {
              if (files.length === 0) return null;
              const meta = ORIGIN_META[origin];
              const label =
                origin === "agentTurn" && scopedTurnLabel ? "所选轮次修改" : meta.label;
              return (
                <div key={origin} className="mb-2 last:mb-0">
                  <div
                    className="mb-1 flex items-center justify-between px-1.5 text-[11px]"
                    title={meta.desc}
                  >
                    <span className={`rounded px-1.5 py-0.5 font-medium ${meta.badge}`}>
                      {label} ({files.length})
                    </span>
                  </div>
                  <div className="space-y-0.5">
                    {files.map((f) => {
                      const active = activeFile?.path === f.path;
                      const st = STATUS_BADGE[f.status];
                      const displayPath = formatDisplayDiffPath(f.path, cwd);
                      return (
                        <button
                          key={`${origin}-${f.path}`}
                          type="button"
                          onClick={() => setSelectedPath(f.path)}
                          onContextMenu={(e) => onFileContextMenu?.(e, f.path)}
                          title={f.path}
                          className={`fc-diff-path flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs transition-colors ${
                            active
                              ? "bg-surface-elevated font-medium text-foreground"
                              : "text-muted hover:bg-surface-hover hover:text-foreground"
                          }`}
                        >
                          <span className={`shrink-0 text-[10px] font-semibold ${st.cls}`}>
                            {st.text}
                          </span>
                          <FileTypeIcon path={f.path} className="h-3.5 w-3.5 shrink-0" />
                          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">
                            {displayPath}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums">
                            {f.additions > 0 && <span className="text-success">+{f.additions}</span>}{" "}
                            {f.deletions > 0 && <span className="text-danger">-{f.deletions}</span>}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

        }>
          {/* 选中文件的 Diff 内容 */}
          {activeFile && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-elevated/60 px-3 py-1.5 text-xs">
                <div
                  className="flex min-w-0 items-center gap-1.5 font-mono text-[11.5px] font-medium text-foreground"
                  title={activeFile.path}
                >
                  <FileTypeIcon path={activeFile.path} className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{formatDisplayDiffPath(activeFile.path, cwd)}</span>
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
                <span title="这里只展示变更，不会执行回滚">只读审查</span>
              </div>
            </div>
          )}
        </InspectorSplit>
      )}
    </div>
  );
};
