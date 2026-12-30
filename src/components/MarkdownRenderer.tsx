import React, { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import hljs from "highlight.js/lib/core";
import typescript from "highlight.js/lib/languages/typescript";
import javascript from "highlight.js/lib/languages/javascript";
import rust from "highlight.js/lib/languages/rust";
import python from "highlight.js/lib/languages/python";
import bash from "highlight.js/lib/languages/bash";
import json from "highlight.js/lib/languages/json";
import css from "highlight.js/lib/languages/css";
import xml from "highlight.js/lib/languages/xml";
import sql from "highlight.js/lib/languages/sql";
import yaml from "highlight.js/lib/languages/yaml";
import go from "highlight.js/lib/languages/go";
import diff from "highlight.js/lib/languages/diff";
import markdown from "highlight.js/lib/languages/markdown";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FileCode2,
  FileText,
  Flame,
  Info,
  Lightbulb,
  ShieldAlert,
  Sparkles,
} from "lucide-react";

hljs.registerLanguage("ts", typescript);
hljs.registerLanguage("tsx", typescript);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("js", javascript);
hljs.registerLanguage("jsx", javascript);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("rs", rust);
hljs.registerLanguage("python", python);
hljs.registerLanguage("py", python);
hljs.registerLanguage("bash", bash);
hljs.registerLanguage("sh", bash);
hljs.registerLanguage("shell", bash);
hljs.registerLanguage("zsh", bash);
hljs.registerLanguage("json", json);
hljs.registerLanguage("css", css);
hljs.registerLanguage("html", xml);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("yml", yaml);
hljs.registerLanguage("go", go);
hljs.registerLanguage("diff", diff);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("md", markdown);

/**
 * 稳定流式 Markdown：如果尾部代码块围栏尚未闭合，临时补齐闭合围栏避免渲染闪烁。
 */
export function stabilizeStreamingMarkdown(text: string, isStreaming: boolean): string {
  if (!isStreaming || !text) return text;
  const fenceMatches = text.match(/^```/gm);
  if (fenceMatches && fenceMatches.length % 2 === 1) {
    return `${text}\n\`\`\``;
  }
  return text;
}

/**
 * 校验链接协议：仅允许安全的 http/https/mailto 链接，拒绝 javascript:/data: 等 XSS 向量
 */
export function isSafeHref(href: string | undefined): boolean {
  if (!href) return false;
  const trimmed = href.trim().toLowerCase();
  return (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("#")
  );
}

/**
 * 从 Markdown 链接 href 中提取安全的本地/远程工作区文件路径：
 * 支持 `file:///path/to/file.md#L10-L20`、URL 编码中文路径、绝对路径与相对路径；
 * 严格拒绝 `javascript:` / `vbscript:` / `data:` 等 XSS 协议。
 */
export function extractFileHrefPath(href: string | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  // 严禁危险协议及外部网页链接走本地文件预览
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("#")
  ) {
    return null;
  }

  let rawPath: string | null = null;
  if (lower.startsWith("file://")) {
    rawPath = trimmed.slice("file://".length);
    if (rawPath.toLowerCase().startsWith("localhost/")) {
      rawPath = rawPath.slice("localhost".length);
    }
  } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    // 无协议头的相对或绝对路径链接（如 `./README.md`、`/Users/.../a.txt`、`项目笔记.md`）
    rawPath = trimmed;
  }

  if (!rawPath) return null;
  // 去掉行号锚点 (#L10-L20) 与查询串
  rawPath = rawPath.split("#")[0].split("?")[0];
  // 去掉末尾 :12 或 :12-30 行号后缀
  rawPath = rawPath.replace(/:\d+(?:-\d+)?$/, "");

  try {
    rawPath = decodeURIComponent(rawPath);
  } catch {
    // 非法百分号编码时保留原文
  }

  rawPath = rawPath.trim();
  return rawPath.length > 0 ? rawPath : null;
}

/**
 * 检查是否可能是工作区文件路径（如 src/App.tsx、/home/devuser/foo.rs:42、.git/index.lock、docs/笔记.md）
 * 要求含明确文件扩展名或绝对/相对路径前缀，避免把 `feat/demo-branch` 这类 Git 分支名误判为文件
 */
function looksLikeFilePath(text: string): boolean {
  if (!text || text.length > 260 || /[\r\n]/.test(text)) return false;
  if (text.startsWith("http://") || text.startsWith("https://")) return false;
  const clean = text.replace(/:\d+(?:-\d+)?$/, "");
  const hasPathPrefix =
    clean.startsWith("/") ||
    clean.startsWith("./") ||
    clean.startsWith("../") ||
    clean.startsWith("~/");
  const hasFileExt = /\.[A-Za-z0-9]{1,8}$/.test(clean);
  if (!hasPathPrefix && !hasFileExt) return false;
  return /^(\/?[\w.@~()\u4e00-\u9fa5-]+\/)+[\w.@()\u4e00-\u9fa5！？，。_-]+(:\d+(?:-\d+)?)?$/.test(
    text
  );
}

type CalloutKind = "NOTE" | "TIP" | "IMPORTANT" | "WARNING" | "CAUTION";

const CALLOUT_STYLES: Record<
  CalloutKind,
  { label: string; border: string; bg: string; titleColor: string; icon: React.ReactNode }
> = {
  NOTE: {
    label: "说明",
    border: "border-l-[#5b8def]",
    bg: "bg-[#5b8def]/8",
    titleColor: "text-[#3b6fd8] dark:text-[#86aef7]",
    icon: <Info className="h-3.5 w-3.5" />,
  },
  TIP: {
    label: "建议",
    border: "border-l-success",
    bg: "bg-success/8",
    titleColor: "text-success",
    icon: <Lightbulb className="h-3.5 w-3.5" />,
  },
  IMPORTANT: {
    label: "重点",
    border: "border-l-accent",
    bg: "bg-accent-subtle",
    titleColor: "text-accent",
    icon: <Sparkles className="h-3.5 w-3.5" />,
  },
  WARNING: {
    label: "注意",
    border: "border-l-warning",
    bg: "bg-warning/10",
    titleColor: "text-warning",
    icon: <AlertTriangle className="h-3.5 w-3.5" />,
  },
  CAUTION: {
    label: "高危警示",
    border: "border-l-danger",
    bg: "bg-danger/10",
    titleColor: "text-danger",
    icon: <Flame className="h-3.5 w-3.5" />,
  },
};

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return "";
}

interface MarkdownRendererProps {
  content: string;
  isStreaming?: boolean;
  onFileClick?: (path: string) => void;
}

const CodeBlock: React.FC<{ language?: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const highlighted = useMemo(() => {
    const lang = language?.toLowerCase().trim();
    if (lang && hljs.getLanguage(lang)) {
      try {
        return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
      } catch {
        return null;
      }
    }
    return null;
  }, [code, language]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="my-3.5 max-w-full overflow-hidden rounded-2xl border border-border bg-surface-elevated/85 shadow-2xs">
      <div className="flex items-center justify-between border-b border-border/75 bg-surface-elevated px-3.5 py-1.5 text-[11px] text-muted">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-accent/70" />
          <span className="font-mono font-medium uppercase tracking-wider">
            {language || "code"}
          </span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
        >
          {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>
      <pre className="overflow-x-auto bg-surface/70 p-3.5 text-[12.5px] leading-relaxed">
        {highlighted ? (
          <code className="font-mono" dangerouslySetInnerHTML={{ __html: highlighted }} />
        ) : (
          <code className="font-mono text-foreground">{code}</code>
        )}
      </pre>
    </div>
  );
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = React.memo(
  ({ content, isStreaming = false, onFileClick }) => {
    const safeContent = useMemo(
      () => stabilizeStreamingMarkdown(content, isStreaming),
      [content, isStreaming]
    );

    return (
      <div className="fc-markdown">
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={[rehypeKatex]}
          urlTransform={(url) => {
            const trimmed = url.trim();
            const lower = trimmed.toLowerCase();
            if (
              lower.startsWith("javascript:") ||
              lower.startsWith("vbscript:") ||
              lower.startsWith("data:")
            ) {
              return "";
            }
            if (
              lower.startsWith("file://") ||
              lower.startsWith("http://") ||
              lower.startsWith("https://") ||
              lower.startsWith("mailto:") ||
              lower.startsWith("#") ||
              !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
            ) {
              return trimmed;
            }
            return "";
          }}
          components={{
            // 禁止原生 HTML 注入且禁止自动加载外链追踪图片
            img({ src, alt }) {
              const isDataImage = typeof src === "string" && src.startsWith("data:image/");
              if (isDataImage) {
                return (
                  <img
                    src={src}
                    alt={alt || "内嵌图片"}
                    className="my-2.5 max-h-80 rounded-xl border border-border object-contain"
                  />
                );
              }
              return (
                <span className="my-1 inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-elevated px-2.5 py-1 text-xs text-muted">
                  <ShieldAlert className="h-3.5 w-3.5 text-warning" />
                  <span>已阻止外部图片自动加载（{alt || src || "外链"}）</span>
                </span>
              );
            },
            a({ href, children }) {
              const filePath = extractFileHrefPath(href);
              if (filePath) {
                const isDoc = /\.(md|markdown|txt)$/i.test(filePath);
                return (
                  <button
                    type="button"
                    onClick={() => onFileClick?.(filePath)}
                    title={`点击查看文件内容：${filePath}`}
                    className="mx-0.5 inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 align-baseline font-medium text-accent underline decoration-accent/45 underline-offset-3 transition-colors hover:bg-accent-subtle hover:decoration-accent"
                  >
                    {isDoc ? (
                      <FileText className="inline h-3.5 w-3.5 shrink-0 opacity-85" />
                    ) : (
                      <FileCode2 className="inline h-3.5 w-3.5 shrink-0 opacity-85" />
                    )}
                    <span>{children}</span>
                  </button>
                );
              }
              if (!isSafeHref(href)) {
                return <span className="text-muted underline">{children}</span>;
              }
              return (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 font-medium text-accent hover:underline"
                >
                  {children}
                  <ExternalLink className="inline h-3 w-3 opacity-75" />
                </a>
              );
            },
            blockquote({ children }) {
              const rawText = extractPlainText(children).trim();
              const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(rawText);
              if (match) {
                const kind = match[1].toUpperCase() as CalloutKind;
                const style = CALLOUT_STYLES[kind];
                const cleanBody = rawText.slice(match[0].length).trim();
                return (
                  <div
                    className={`my-3 rounded-xl border border-border/70 border-l-[3.5px] px-3.5 py-2.5 ${style.border} ${style.bg}`}
                  >
                    <div
                      className={`mb-1 flex items-center gap-1.5 text-xs font-semibold ${style.titleColor}`}
                    >
                      {style.icon}
                      <span>{style.label}</span>
                    </div>
                    <div className="whitespace-pre-wrap text-[0.95em] leading-relaxed text-foreground">
                      {cleanBody}
                    </div>
                  </div>
                );
              }
              return (
                <blockquote className="my-3 rounded-r-xl border-l-[3px] border-accent/70 bg-surface-elevated/60 py-2 pr-3.5 pl-3.5 text-muted">
                  {children}
                </blockquote>
              );
            },
            code({ className, children }) {
              const match = /language-([\w+-]+)/.exec(className || "");
              const rawText = String(children).replace(/\n$/, "");
              const isBlock = Boolean(match) || rawText.includes("\n");
              if (isBlock) {
                return <CodeBlock language={match?.[1]} code={rawText} />;
              }
              if (onFileClick && looksLikeFilePath(rawText)) {
                return (
                  <button
                    type="button"
                    onClick={() => onFileClick(rawText.replace(/:\d+$/, ""))}
                    title={`在右侧预览文件：${rawText}`}
                    className="mx-0.5 inline-flex max-w-full items-center gap-1 break-all rounded-md border border-accent/25 bg-accent-subtle px-1.5 py-0.2 text-left align-baseline font-mono text-[0.86em] font-medium text-accent transition-colors hover:bg-accent/20"
                  >
                    <FileCode2 className="h-3 w-3 shrink-0" />
                    <span className="break-all">{rawText}</span>
                  </button>
                );
              }
              return (
                <code className="mx-0.5 break-all rounded-md border border-border/80 bg-surface-elevated px-1.5 py-0.5 font-mono text-[0.87em] font-medium text-[#9e4425] dark:text-[#f0a386]">
                  {children}
                </code>
              );
            },
            table({ children }) {
              return (
                <div className="my-3.5 max-w-full overflow-x-auto rounded-2xl border border-border bg-surface shadow-2xs">
                  <table>{children}</table>
                </div>
              );
            },
          }}
        >
          {safeContent}
        </ReactMarkdown>
      </div>
    );
  }
);
MarkdownRenderer.displayName = "MarkdownRenderer";
