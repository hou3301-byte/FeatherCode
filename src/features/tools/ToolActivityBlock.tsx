import React, { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileText,
  Loader2,
  Plug,
  Search,
  Sparkles,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import type { ThreadItem } from "@/types/codex";
import type { ClassifiedToolItem, ToolActivityGroup, ToolCategory } from "./toolAggregator";

/**
 * 思考过程展示组件：
 * - 单层折叠结构，避免重复标题嵌套；
 * - 思考中默认展开并按细左竖线流式展示；思考完成后自动收起为单行「已思考」，点击可随时回看。
 */
export const ThoughtBlock: React.FC<{
  items: ThreadItem[];
  isRunning: boolean;
  compact?: boolean;
}> = ({ items, isRunning, compact = false }) => {
  const [expanded, setExpanded] = useState(isRunning);
  const [userToggled, setUserToggled] = useState(false);

  useEffect(() => {
    if (!userToggled) {
      setExpanded(isRunning);
    }
  }, [isRunning, userToggled]);

  const paragraphs: string[] = [];
  for (const it of items) {
    if (Array.isArray(it.summary)) {
      for (const s of it.summary) {
        if (typeof s === "string" && s.trim()) paragraphs.push(s.trim());
      }
    }
  }

  if (paragraphs.length === 0 && !isRunning) return null;

  const firstLine = paragraphs[0]?.replace(/\s+/g, " ").trim() ?? "";
  const preview = firstLine.length > 72 ? `${firstLine.slice(0, 72)}…` : firstLine;

  return (
    <div className={compact ? "py-0.5" : "my-1"}>
      <button
        type="button"
        onClick={() => {
          setUserToggled(true);
          setExpanded((v) => !v);
        }}
        className="group inline-flex max-w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-[12px] transition-colors hover:bg-surface-hover/70"
      >
        {isRunning ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
        ) : (
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-subtle transition-colors group-hover:text-muted" />
        )}
        <span
          className={`shrink-0 font-medium ${
            isRunning ? "text-foreground" : "text-muted group-hover:text-foreground"
          }`}
        >
          {isRunning ? "正在思考…" : paragraphs.length > 1 ? `思考摘要 · ${paragraphs.length} 段` : "思考摘要"}
        </span>
        {!expanded && preview && (
          <span className="min-w-0 truncate text-[11.5px] text-subtle">{preview}</span>
        )}
        <ChevronRight
          className={`h-3 w-3 shrink-0 text-subtle motion-safe:transition-transform ${
            expanded ? "rotate-90" : ""
          }`}
        />
      </button>

      {expanded && paragraphs.length > 0 && (
        <div className="mt-1 ml-2.5 space-y-2 border-l border-border-strong/80 py-0.5 pl-3 text-[12.5px] leading-relaxed text-muted">
          {paragraphs.map((p, idx) => (
            <p key={idx} className="whitespace-pre-wrap break-words">
              {p}
            </p>
          ))}
        </div>
      )}
    </div>
  );
};

interface ToolActivityBlockProps {
  groups: ToolActivityGroup[];
  totalCount: number;
  hasRunning: boolean;
  defaultExpanded?: boolean;
  /** 扁平模式：用于统一执行面板内部，去掉外层边框避免框套框 */
  flat?: boolean;
  onOpenDiff?: () => void;
  onOpenFile?: (path: string) => void;
}

function CategoryIcon({ category, className }: { category: ToolCategory; className?: string }) {
  switch (category) {
    case "read":
      return <FileText className={className} />;
    case "search":
      return <Search className={className} />;
    case "command":
      return <Terminal className={className} />;
    case "fileChange":
      return <FileCode2 className={className} />;
    case "mcp":
      return <Plug className={className} />;
    default:
      return <Wrench className={className} />;
  }
}

const MiniCopyButton: React.FC<{ text: string; label?: string }> = ({ text, label = "复制" }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
      title={copied ? "已复制" : label}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
    >
      {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
      <span>{copied ? "已复制" : label}</span>
    </button>
  );
};

function formatStructuredPayload(val: unknown): string {
  if (typeof val === "string") return val;
  try {
    const raw = JSON.stringify(val, null, 2);
    return raw.length > 4000 ? `${raw.slice(0, 4000)}\n…(已截断)` : raw;
  } catch {
    return String(val);
  }
}

const ToolDetailBody: React.FC<{
  item: ThreadItem;
  onOpenDiff?: () => void;
  onOpenFile?: (path: string) => void;
}> = ({ item, onOpenDiff, onOpenFile }) => (
  <div className="mt-1 ml-3 min-w-0 max-w-full space-y-2 overflow-hidden border-l border-border-strong/70 py-1 pl-3 text-xs">
    {item.type === "commandExecution" && (
      <>
        {item.command && (
          <div className="overflow-hidden rounded-lg bg-surface/85 ring-1 ring-border/70">
            <div className="flex items-center justify-between border-b border-border/60 px-2.5 py-1 text-[10.5px] text-subtle">
              <span className="font-mono">命令</span>
              <MiniCopyButton text={item.command} />
            </div>
            <div className="max-w-full overflow-x-auto whitespace-pre-wrap break-all px-2.5 py-1.5 font-mono text-[11.5px] text-foreground">
              $ {item.command}
            </div>
          </div>
        )}
        {item.aggregatedOutput && (
          <div className="overflow-hidden rounded-lg bg-surface/85 ring-1 ring-border/70">
            <div className="flex items-center justify-between border-b border-border/60 px-2.5 py-1 text-[10.5px] text-subtle">
              <span className="font-mono">输出</span>
              <MiniCopyButton text={item.aggregatedOutput} />
            </div>
            <pre className="max-h-52 max-w-full overflow-auto px-2.5 py-2 font-mono text-[11.5px] leading-snug text-muted">
              {item.aggregatedOutput}
            </pre>
          </div>
        )}
      </>
    )}

    {item.type === "fileChange" && Array.isArray(item.changes) && (
      <div className="space-y-1">
        {item.changes.map((ch, idx) => (
          <div
            key={idx}
            className="flex items-center justify-between gap-2 rounded-lg bg-surface/85 px-2.5 py-1.5 font-mono text-[11.5px] ring-1 ring-border/70"
          >
            <button
              type="button"
              onClick={() => onOpenFile?.(ch.path)}
              className="flex min-w-0 items-center gap-1.5 truncate text-left text-foreground hover:text-accent hover:underline"
            >
              <FileTypeIcon path={ch.path} className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{ch.path}</span>
            </button>
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-[10px] uppercase text-subtle">{ch.kind?.type}</span>
              {onOpenDiff && (
                <button
                  type="button"
                  onClick={onOpenDiff}
                  className="text-[11px] font-medium text-accent hover:underline"
                >
                  查看 Diff
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    )}

    {item.type === "mcpToolCall" && (
      <div className="min-w-0 max-w-full space-y-1.5">
        {item.arguments !== undefined && (
          <pre className="max-h-36 max-w-full overflow-auto rounded-lg bg-surface/85 px-2.5 py-2 font-mono text-[11px] text-muted ring-1 ring-border/70">
            {formatStructuredPayload(item.arguments)}
          </pre>
        )}
        {item.result !== undefined && item.result !== null && (
          <pre className="max-h-40 max-w-full overflow-auto rounded-lg bg-surface/85 px-2.5 py-2 font-mono text-[11px] text-foreground/85 ring-1 ring-border/70">
            {formatStructuredPayload(item.result)}
          </pre>
        )}
        {item.error !== undefined && item.error !== null && (
          <div className="break-words rounded-lg bg-danger/10 p-2 text-danger ring-1 ring-danger/30">
            {typeof item.error === "string" ? item.error : JSON.stringify(item.error)}
          </div>
        )}
      </div>
    )}
  </div>
);

const SingleToolRow: React.FC<{
  entry: ClassifiedToolItem;
  standalone?: boolean;
  onOpenDiff?: () => void;
  onOpenFile?: (path: string) => void;
}> = ({ entry, standalone = false, onOpenDiff, onOpenFile }) => {
  const [open, setOpen] = useState(entry.status === "failed");
  const { item } = entry;

  const hasDetail = Boolean(
    item.command ||
      item.aggregatedOutput ||
      (item.changes && item.changes.length > 0) ||
      item.arguments !== undefined ||
      (item.result !== undefined && item.result !== null) ||
      (item.error !== undefined && item.error !== null)
  );

  // 文件读取类工具点击路径可直接预览
  const readPath =
    entry.category === "read" && item.commandActions?.[0]?.path
      ? item.commandActions[0].path
      : null;

  return (
    <div className="min-w-0 max-w-full overflow-hidden">
      <div className="flex min-w-0 max-w-full items-center gap-1">
        <button
          type="button"
          onClick={() => hasDetail && setOpen((v) => !v)}
          className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left text-[12px] transition-colors ${
            standalone ? "px-1.5 py-1" : "px-2 py-1"
          } ${hasDetail ? "hover:bg-surface-hover/70" : "cursor-default"}`}
        >
          {entry.status === "running" ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
          ) : entry.status === "failed" || entry.status === "declined" ? (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-danger" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success/80" />
          )}

          <CategoryIcon category={entry.category} className="h-3.5 w-3.5 shrink-0 text-subtle" />
          <span className="truncate font-medium text-foreground/90">{entry.title}</span>
          {entry.subtitle && (
            <span className="min-w-0 truncate font-mono text-[11px] text-subtle">
              {entry.subtitle}
            </span>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums text-subtle">
            {item.durationMs != null ? `${(item.durationMs / 1000).toFixed(1)}s` : ""}
            {item.exitCode != null && item.exitCode !== 0 ? ` · exit ${item.exitCode}` : ""}
            {hasDetail && (
              <ChevronRight
                className={`h-3 w-3 text-subtle motion-safe:transition-transform ${
                  open ? "rotate-90" : ""
                }`}
              />
            )}
          </span>
        </button>

        {readPath && onOpenFile && (
          <button
            type="button"
            onClick={() => onOpenFile(readPath)}
            className="mr-1 shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-accent transition-colors hover:bg-accent-subtle"
          >
            预览
          </button>
        )}
      </div>

      {open && hasDetail && (
        <div className={standalone ? "pb-1" : "px-1 pb-1.5"}>
          <ToolDetailBody item={item} onOpenDiff={onOpenDiff} onOpenFile={onOpenFile} />
        </div>
      )}
    </div>
  );
};

export const ToolActivityBlock: React.FC<ToolActivityBlockProps> = ({
  groups,
  totalCount,
  hasRunning,
  defaultExpanded = false,
  flat = false,
  onOpenDiff,
  onOpenFile,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded || hasRunning);

  // 单步工具彻底去套娃：直接渲染扁平单行
  if (totalCount === 1 && groups.length === 1 && groups[0].items.length === 1) {
    return (
      <SingleToolRow
        entry={groups[0].items[0]}
        standalone
        onOpenDiff={onOpenDiff}
        onOpenFile={onOpenFile}
      />
    );
  }

  const summaryParts = groups.map((g) => g.summaryText);
  const hasFailed = groups.some((g) => g.hasFailed);

  if (flat) {
    return (
      <div className="min-w-0 max-w-full">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[12px] text-muted transition-colors hover:bg-surface-hover/70"
        >
          {hasRunning ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
          ) : hasFailed ? (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-warning" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success/80" />
          )}
          <span className="truncate font-medium text-foreground/90">
            {summaryParts.join(" · ")}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-subtle">
            <span>{hasRunning ? "执行中" : `${totalCount} 步`}</span>
            {expanded ? (
              <ChevronDown className="h-3 w-3 text-subtle" />
            ) : (
              <ChevronRight className="h-3 w-3 text-subtle" />
            )}
          </span>
        </button>

        {expanded && (
          <div className="mt-0.5 ml-3 space-y-0.5 border-l border-border/80 pl-2">
            {groups.map((group) => (
              <div key={group.id} className="space-y-0.5">
                {groups.length > 1 && (
                  <div className="flex items-center gap-1.5 px-2 pt-1 text-[10.5px] font-medium text-subtle">
                    <CategoryIcon category={group.category} className="h-3 w-3" />
                    <span>{group.summaryText}</span>
                  </div>
                )}
                {group.items.map((entry) => (
                  <SingleToolRow
                    key={entry.item.id}
                    entry={entry}
                    onOpenDiff={onOpenDiff}
                    onOpenFile={onOpenFile}
                  />
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="my-1.5 min-w-0 max-w-full overflow-hidden rounded-xl border border-border/75 bg-surface-elevated/45">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-muted transition-colors hover:bg-surface-hover/65"
      >
        {hasRunning ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
        ) : hasFailed ? (
          <XCircle className="h-3.5 w-3.5 shrink-0 text-warning" />
        ) : (
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success/80" />
        )}
        <span className="truncate font-medium text-foreground/90">
          {summaryParts.join(" · ")}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-subtle">
          <span>{hasRunning ? "执行中" : `共 ${totalCount} 步`}</span>
          {expanded ? (
            <ChevronDown className="h-3 w-3 text-subtle" />
          ) : (
            <ChevronRight className="h-3 w-3 text-subtle" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-border/65 bg-surface/40 px-1 py-1">
          {groups.map((group) => (
            <div key={group.id}>
              {groups.length > 1 && (
                <div className="flex items-center gap-1.5 px-2.5 py-1 text-[10.5px] font-medium text-subtle">
                  <CategoryIcon category={group.category} className="h-3 w-3" />
                  <span>{group.summaryText}</span>
                </div>
              )}
              {group.items.map((entry) => (
                <SingleToolRow
                  key={entry.item.id}
                  entry={entry}
                  onOpenDiff={onOpenDiff}
                  onOpenFile={onOpenFile}
                />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
