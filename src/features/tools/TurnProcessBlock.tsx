import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { ToolActivityBlock } from "./ToolActivityBlock";
import type { TurnProcess } from "./toolAggregator";

interface Props {
  process: TurnProcess;
  onOpenFile: (path: string) => void;
  onOpenDiff?: () => void;
}

export function TurnProcessBlock({ process, onOpenFile, onOpenDiff }: Props) {
  const [expanded, setExpanded] = useState(false);
  const toolCount = process.parts.reduce(
    (sum, part) => sum + (part.kind === "activityRun" ? part.totalCount : 0),
    0
  );
  const hasFailure = process.parts.some(
    (part) => part.kind === "activityRun" && part.groups.some((group) => group.hasFailed)
  );

  return (
    <div className="min-w-0 text-muted">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="-ml-1.5 inline-flex max-w-full items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-[13px] transition-colors hover:bg-surface-hover/70 hover:text-foreground"
      >
        <ChevronRight
          aria-hidden="true"
          className={`size-3.5 shrink-0 motion-safe:transition-transform ${expanded ? "rotate-90" : ""}`}
        />
        <span>{process.parts.every((p) => p.kind === "activityRun") ? "执行过程" : "思考过程"}</span>
        {toolCount > 0 && (
          <span className="text-[12px] tabular-nums text-subtle">· {toolCount} 次工具调用</span>
        )}
        {hasFailure && <span className="text-xs text-warning">部分调用未完成</span>}
      </button>
      {expanded && (
        <div className="fc-process my-1.5 max-h-[300px] overflow-y-auto rounded-xl border border-border/75 bg-surface-elevated/40 px-3 py-2.5 text-[12.5px] leading-relaxed">
          <div className="space-y-2">
            {process.parts.map((part) => {
              if (part.kind === "activityRun") {
                return (
                  <ToolActivityBlock
                    key={part.id}
                    groups={part.groups}
                    totalCount={part.totalCount}
                    hasRunning={false}
                    defaultExpanded={part.totalCount <= 4}
                    flat
                    onOpenFile={onOpenFile}
                    onOpenDiff={onOpenDiff}
                  />
                );
              }
              if (part.kind === "agentMessage") {
                return (
                  <div
                    key={part.item.id}
                    className="border-l border-border-strong/70 pl-3 text-muted"
                  >
                    <MarkdownRenderer content={part.item.text ?? ""} onFileClick={onOpenFile} />
                  </div>
                );
              }
              return (
                <div
                  key={part.id}
                  className="space-y-1.5 border-l border-border-strong/70 pl-3 text-muted"
                >
                  {part.items.map((item) => (
                    <p key={item.id} className="whitespace-pre-wrap break-words">
                      {item.summary?.join("\n\n")}
                    </p>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
