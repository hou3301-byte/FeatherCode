import React, { useMemo } from "react";
import { detectLanguageFromPath, highlightCode } from "@/utils/codeHighlight";

interface CodePreviewProps {
  code: string;
  filePath: string;
  /** 是否强制纯文本（不进行语法高亮） */
  plain?: boolean;
  /** 是否自动换行 */
  wrap?: boolean;
  /** 是否显示左侧行号 */
  showLineNumbers?: boolean;
  className?: string;
}

const MAX_LINE_NUMBER_LINES = 8000;

/**
 * 带行号与语法高亮的代码/JSON/配置预览组件
 * 行号使用 CSS select-none 渲染在独立列，避免用户复制或划选代码时混入行号。
 */
export const CodePreview: React.FC<CodePreviewProps> = React.memo(
  ({
    code,
    filePath,
    plain = false,
    wrap = false,
    showLineNumbers = true,
    className = "",
  }) => {
    const language = useMemo(
      () => (plain ? null : detectLanguageFromPath(filePath)),
      [filePath, plain]
    );

    const highlightedHtml = useMemo(
      () => (language ? highlightCode(code, language) : null),
      [code, language]
    );

    const lineCount = useMemo(() => {
      if (!showLineNumbers) return 0;
      let count = 1;
      for (let i = 0; i < code.length; i += 1) {
        if (code.charCodeAt(i) === 10) {
          count += 1;
          if (count > MAX_LINE_NUMBER_LINES) return 0;
        }
      }
      return count;
    }, [code, showLineNumbers]);

    const gutterWidth = useMemo(() => {
      if (!lineCount) return 0;
      return Math.max(2, String(lineCount).length);
    }, [lineCount]);

    const showGutter = showLineNumbers && lineCount > 0 && !wrap;

    return (
      <div
        className={`flex min-h-full w-full font-mono text-[12px] leading-[1.65] text-foreground ${className}`}
      >
        {showGutter && (
          <div
            aria-hidden="true"
            className="shrink-0 select-none border-r border-border/65 bg-surface-elevated/35 py-3 pr-2.5 pl-3 text-right text-[11px] leading-[1.65] tabular-nums text-subtle/75"
            style={{ minWidth: `${gutterWidth + 1.8}ch` }}
          >
            {Array.from({ length: lineCount }, (_, i) => (
              <div key={i}>{i + 1}</div>
            ))}
          </div>
        )}
        <pre
          className={`m-0 min-w-0 flex-1 py-3 pr-4 ${showGutter ? "pl-3.5" : "pl-3.5"} ${
            wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"
          }`}
        >
          {highlightedHtml ? (
            <code
              className="hljs font-mono"
              dangerouslySetInnerHTML={{ __html: highlightedHtml }}
            />
          ) : (
            <code className="font-mono text-foreground">{code}</code>
          )}
        </pre>
      </div>
    );
  }
);
CodePreview.displayName = "CodePreview";
