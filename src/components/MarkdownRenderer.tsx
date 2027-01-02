import type { TurnRecord } from "@/types/codex";
import { fromMarkdown } from "mdast-util-from-markdown";
import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { highlightCode } from "@/utils/codeHighlight";
import { FileTypeIcon } from "./FileTypeIcon";
import { ImageLightbox } from "./ImageLightbox";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Flame,
  Image as ImageIcon,
  Info,
  Lightbulb,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";

export interface MarkdownMediaContextValue {
  /** 安全解析本地/远程工作区及 AGY 产物图片路径，返回 data:image/... URL */
  resolveLocalImage?: (filePath: string) => Promise<string | null>;
  /** 是否直接加载 Markdown 中的外部 http/https 图片（桌面与移动端默认开启，使用 no-referrer） */
  allowExternalImages?: boolean;
  /** 打开外部网页链接（桌面 Tauri 使用系统默认浏览器，Web 走新标签页） */
  openExternalUrl?: (url: string) => void;
}

const MarkdownMediaContext = createContext<MarkdownMediaContextValue>({});

export const MarkdownMediaProvider: React.FC<{
  value: MarkdownMediaContextValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <MarkdownMediaContext.Provider value={value}>{children}</MarkdownMediaContext.Provider>
);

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
 * 校验链接协议：仅允许安全的 http/https/mailto/# 链接，拒绝 javascript:/vbscript:/data: 等 XSS 向量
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

const FILE_SCHEME_PATTERNS: RegExp[] = [
  /^file:\/\/localhost(?=\/)/i,
  /^file:\/\//i,
  /^file:(?=\/)/i,
  /^sandbox:\/\//i,
  /^sandbox:/i,
  /^artifact:\/\//i,
  /^artifact:/i,
  /^attachment:\/\//i,
  /^attachment:/i,
  /^workspace:\/\//i,
  /^workspace:/i,
  /^local:\/\//i,
  /^local:/i,
  /^computer:\/\//i,
  /^computer:/i,
  /^agy:\/\//i,
  /^codex:\/\//i,
  /^vscode:\/\/file/i,
  /^cursor:\/\/file/i,
];

function stripKnownFileScheme(input: string): string | null {
  for (const re of FILE_SCHEME_PATTERNS) {
    if (re.test(input)) {
      let rest = input.replace(re, "");
      // 保留根路径前导斜杠（如 sandbox:///home/a -> /home/a，file:///home/a -> /home/a）
      if (rest.startsWith("//")) {
        rest = `/${rest.replace(/^\/+/, "")}`;
      }
      return rest;
    }
  }
  return null;
}

/** 基于当前文档目录解析相对路径（如在 docs/a.md 中引用 ./images/1.png） */
function resolveRelativeToBase(filePath: string, baseDir?: string | null): string {
  if (!baseDir || !filePath || filePath.startsWith("/") || filePath.startsWith("~/")) {
    return filePath;
  }
  const cleanBase = baseDir.replace(/\/+$/, "");
  const parts = cleanBase.split("/");
  for (const seg of filePath.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (parts.length > 1) parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join("/") || filePath;
}

/**
 * 从 Markdown 链接/图片 href 中提取安全的本地/远程工作区文件路径：
 * 支持 `file:///...`、`file:/...`、`sandbox:/...`、`artifact://...`、`vscode://file/...`、
 * URL 编码中文路径、绝对路径与相对路径；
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
    lower.startsWith("blob:") ||
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("#")
  ) {
    return null;
  }

  let rawPath = stripKnownFileScheme(trimmed);
  if (rawPath === null && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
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
    clean.startsWith("/") || clean.startsWith("./") || clean.startsWith("../") || clean.startsWith("~/");
  const hasFileExt = /\.[A-Za-z0-9]{1,8}$/.test(clean);
  if (!hasPathPrefix && !hasFileExt) return false;
  return /^(\/?[\w.@~()\u4e00-\u9fa5-]+\/)+[\w.@()\u4e00-\u9fa5！？，。_-]+(:\d+(?:-\d+)?)?$/.test(text);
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
  /** 可选：当前被渲染文档所在目录，用于解析 `./xxx.png` 等相对路径 */
  baseDir?: string | null;
  onFileClick?: (path: string) => void;
}

const CodeBlock: React.FC<{ language?: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const highlighted = useMemo(() => highlightCode(code, language), [code, language]);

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
    <div className="my-3.5 max-w-full overflow-hidden rounded-xl border border-border bg-surface-elevated/75">
      <div className="flex items-center justify-between border-b border-border/75 bg-surface-elevated px-3.5 py-1.5 text-[11px] text-muted">
        <div className="flex items-center gap-2">
          <span className="font-mono font-medium uppercase tracking-wider">{language || "code"}</span>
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

function ReplyFile({
  path,
  label,
  open,
  preview,
}: {
  path: string;
  label: string;
  open?: (path: string) => void;
  preview?: React.ReactNode;
}) {
  const name = path.split("/").pop() || path;
  const type = name.split(".").at(-1)?.toUpperCase();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <span className="fc-reply-file" title={path}>
      {preview}
      <span className="flex items-center gap-1 px-2.5">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 text-left"
          onClick={() => open?.(path)}
          disabled={!open}
        >
          <FileTypeIcon path={path} className="size-7 shrink-0" />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-medium">{label || name}</span>
            <span className="block truncate text-[11px] text-muted">
              {label && label !== name ? name : type + " 文件"}
            </span>
          </span>
        </button>
        <button
          type="button"
          className="rounded-lg p-1.5 text-subtle hover:bg-surface-hover hover:text-foreground"
          aria-label="复制文件路径"
          title={copied ? "已复制" : "复制文件路径"}
          onClick={() =>
            void navigator.clipboard
              .writeText(path)
              .then(() => setCopied(true))
              .catch(() => setCopied(false))
          }
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </span>
    </span>
  );
}

const ReplyImages = createContext<(() => string[]) | null>(null);
const StandaloneFileGallery = createContext(false);
const RICH_REPLY_FILE_RE = /\.(pdf|docx?|pptx?|xlsx?|csv|md|txt|zip|tar|gz|7z|mp[34]|wav|mov|html?)$/i;

const MarkdownFileLink: React.FC<{
  href: string;
  filePath: string;
  label: string;
  baseDir?: string | null;
  onFileClick?: (path: string) => void;
  children: React.ReactNode;
}> = ({ href, filePath, label, baseDir, onFileClick, children }) => {
  const inGallery = useContext(StandaloneFileGallery);
  if (inGallery && imagePath.test(filePath)) {
    return (
      <MarkdownImage
        key={filePath}
        src={href}
        alt={label}
        baseDir={baseDir}
        onFileClick={onFileClick}
      />
    );
  }
  if (inGallery && RICH_REPLY_FILE_RE.test(filePath)) {
    return <ReplyFile path={filePath} label={label} open={onFileClick} />;
  }
  return (
    <button
      type="button"
      onClick={() => onFileClick?.(filePath)}
      title={`点击预览文件：${filePath}`}
      className="fc-source-link"
    >
      <FileTypeIcon
        path={filePath}
        className="mr-1 inline-block h-[13.5px] w-[13.5px] shrink-0 align-[-2.5px] opacity-95 transition-transform duration-150 group-hover:scale-[1.06]"
      />
      <span className="break-words">{children}</span>
    </button>
  );
};
function answerTexts(turns: TurnRecord[]) {
  return turns.flatMap(turn => turn.items.flatMap(item =>
    item.type === "agentMessage" && item.phase !== "commentary" && item.text ? [item.text] : []
  ));
}
export function ReplyImageScope({turns,children}: {turns:TurnRecord[];children:React.ReactNode}) {
  const messages = React.useCallback(()=>answerTexts(turns),[turns]);
  return <ReplyImages.Provider value={messages}>{children}</ReplyImages.Provider>;
}
const imagePath = /\.(png|jpe?g|webp|gif|bmp|avif|heic)$/i;
interface Slide { key: string; caption: string; url?: string }

// Parse only on opening the viewer. This also includes older answers that the
// conversation has loaded but the scrolling list hasn't mounted yet.
function slidesFor(messages: string[], base: string | null, external: boolean, clicked: Slide, requireMatch=false) {
  const slides = new Map<string,Slide>();
  for (const text of messages) {
    if (!text.includes("[")) continue;
    const root = fromMarkdown(text);
    const definitions = new Map(root.children.flatMap(n => n.type === "definition" ? [[n.identifier,n.url] as const] : []));
    function walk(node: typeof root.children[number]) {
      if (node.type === "image" || node.type === "link" || node.type === "imageReference" || node.type === "linkReference") {
        const raw = "url" in node ? node.url : definitions.get(node.identifier);
        if (!raw) return;
        const local = extractFileHrefPath(raw);
        const path = local && resolveRelativeToBase(local, base);
        const link = node.type === "link" || node.type === "linkReference";
        if (link && !(path && imagePath.test(path))) {
          if ("children" in node) node.children.forEach(walk);
          return;
        }
        if (!path && !(external && /^https?:\/\//i.test(raw)) && !/^(data:image\/(png|jpeg|webp|gif|avif|bmp);|blob:)/i.test(raw)) return;
        const key = path || raw;
        const label = "children" in node ? node.children.map(n => "value" in n ? n.value : "").join("") : node.alt;
        if (!slides.has(key)) slides.set(key,{key,caption:label || path?.split("/").pop() || "图片",url:path ? undefined : raw});
      } else if ("children" in node) node.children.forEach(walk);
    }
    root.children.forEach(walk);
  }
  if (requireMatch && !slides.has(clicked.key)) return [clicked];
  slides.set(clicked.key, clicked);
  return [...slides.values()];
}

export function PreviewImageGallery({turns, path, base, url, caption, ...actions}:{
  turns: TurnRecord[]; path:string; base:string|null; url:string; caption:string;
  close:()=>void; subtitle:string; onOpenExternal?:()=>void;
}) {
  const {allowExternalImages} = useContext(MarkdownMediaContext);
  const [slides] = useState(()=>slidesFor(answerTexts(turns), base, !!allowExternalImages,
    {key:resolveRelativeToBase(path,base),url,caption},true));
  return <ImageGallery slides={slides} initial={slides.findIndex(s=>s.url===url)} {...actions}/>;
}

function ImageGallery({ slides, initial, close, subtitle, onOpenExternal }: {
  slides:Slide[]; initial:number; close:()=>void; subtitle?:string; onOpenExternal?:()=>void;
}) {
  const {resolveLocalImage} = useContext(MarkdownMediaContext);
  const [index,setIndex] = useState(initial);
  const [loaded,setLoaded] = useState<{key:string;url:string|null}>();
  const slide = slides[index];
  useEffect(() => {
    if (slide.url || !resolveLocalImage) return;
    let stale = false;
    void resolveLocalImage(slide.key).catch(()=>null).then(url=>{
      if (!stale) setLoaded({key:slide.key,url});
    });
    return ()=>{stale=true;};
  }, [slide,resolveLocalImage]);
  const src = slide.url ?? (loaded?.key === slide.key ? loaded.url : undefined);
  return <ImageLightbox open src={src || ""} alt={slide.caption} onClose={close}
    subtitle={initial === index ? subtitle : undefined} onOpenExternal={initial === index ? onOpenExternal : undefined}
    placeholder={src ? undefined : src === null || !resolveLocalImage ? "无法读取图片" : "正在加载图片…"}
    navigation={slides.length > 1 ? {index,count:slides.length,move:by=>setIndex(i=>(i+by+slides.length)%slides.length)} : undefined}/>;
}

const MarkdownImage: React.FC<{
  src?: string;
  alt?: string;
  baseDir?: string | null;
  onFileClick?: (path: string) => void;
}> = ({ src, alt, baseDir, onFileClick }) => {
  const {
    resolveLocalImage,
    allowExternalImages = false,
    openExternalUrl,
  } = useContext(MarkdownMediaContext);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [loadingLocal, setLoadingLocal] = useState(false);
  const [localError, setLocalError] = useState(false);
  const [externalApproved, setExternalApproved] = useState(allowExternalImages);
  const [externalFailed, setExternalFailed] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);
  const messages = useContext(ReplyImages);
  const [gallery, setGallery] = useState<{ slides: Slide[]; initial: number }>();

  const trimmed = (src ?? "").trim();
  const isInlineData = trimmed.startsWith("data:image/") || trimmed.startsWith("blob:");
  const isExternalHttp = /^https?:\/\//i.test(trimmed);
  const extractedFile = useMemo(
    () => (isInlineData || isExternalHttp ? null : extractFileHrefPath(trimmed)),
    [trimmed, isInlineData, isExternalHttp],
  );
  const filePath = useMemo(
    () => (extractedFile ? resolveRelativeToBase(extractedFile, baseDir) : null),
    [extractedFile, baseDir],
  );

  useEffect(() => {
    if (allowExternalImages) {
      setExternalApproved(true);
    }
  }, [allowExternalImages]);

  useEffect(() => {
    if (!filePath || !resolveLocalImage) {
      setResolvedUrl(null);
      setLoadingLocal(false);
      setLocalError(false);
      return;
    }
    let cancelled = false;
    setResolvedUrl(null);
    setLoadingLocal(true);
    setLocalError(false);
    void resolveLocalImage(filePath)
      .then((url) => {
        if (cancelled) return;
        if (url) {
          setResolvedUrl(url);
        } else {
          setLocalError(true);
        }
      })
      .catch(() => {
        if (!cancelled) setLocalError(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingLocal(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, resolveLocalImage, retrySeq]);

  function openGallery(url:string,caption:string) {
    const key = filePath || trimmed;
    const slides = slidesFor(messages?.() ?? [], baseDir ?? null, allowExternalImages, {key,caption,url});
    setGallery({slides,initial:slides.findIndex(s=>s.key===key)});
  }
  const viewer = gallery && <ImageGallery {...gallery} close={()=>setGallery(undefined)}/>;

  // 1. 内嵌 data:image/ 或 blob: 图片直接展示
  if (isInlineData) {
    const caption = alt || "内嵌图片";
    return (
      <>
        <button
          type="button"
          onClick={() => openGallery(trimmed,caption)}
          title="点击放大查看图片"
          className="my-2.5 block max-w-full cursor-zoom-in overflow-hidden rounded-xl border border-border bg-surface text-left transition-opacity hover:opacity-95"
        >
          <img src={trimmed} alt={caption} className="block max-h-96 max-w-full object-contain" />
        </button>
        {viewer}
      </>
    );
  }

  // 2. 本地 / 远程工作区或 AGY 产物图片：自动通过安全后端通道内联展示
  if (filePath) {
    const caption = alt || filePath.split("/").pop() || "图片";
    return (
      <>
        <ReplyFile
          path={filePath}
          label={caption}
          open={onFileClick}
          preview={
            resolvedUrl ? (
              <button
                type="button"
                className="fc-file-preview cursor-zoom-in"
                title="点击放大查看图片"
                onClick={() => openGallery(resolvedUrl,caption)}
              >
                <img
                  src={resolvedUrl}
                  alt={caption}
                  onError={() => {
                    setResolvedUrl(null);
                    setLocalError(true);
                  }}
                />
              </button>
            ) : loadingLocal ? (
              <span className="fc-file-preview">
                <Loader2 className="size-4 animate-spin" />
              </span>
            ) : localError ? (
              <button
                type="button"
                className="flex items-center justify-center gap-2 bg-surface-elevated py-3 text-xs text-muted"
                onClick={() => setRetrySeq((n) => n + 1)}
              >
                <RefreshCw size={13} />
                重新加载预览
              </button>
            ) : null
          }
        />
        {viewer}
      </>
    );
  }

  // 3. 外部 http/https 网络图片
  if (isExternalHttp) {
    const caption = alt || trimmed;
    if (externalApproved && !externalFailed) {
      return (
        <>
          <span className="my-2.5 inline-block max-w-full overflow-hidden rounded-xl border border-border bg-surface align-top">
            <button
              type="button"
              onClick={() => openGallery(trimmed,caption)}
              title="点击放大查看图片"
              className="block max-w-full cursor-zoom-in"
            >
              <img
                src={trimmed}
                alt={caption}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setExternalFailed(true)}
                className="block max-h-96 max-w-full object-contain"
              />
            </button>
            {alt && (
              <span className="block border-t border-border/70 bg-surface-elevated/60 px-3 py-1 text-[11px] text-muted">
                {alt}
              </span>
            )}
          </span>
          {viewer}
        </>
      );
    }

    if (externalApproved && externalFailed) {
      return (
        <span className="my-2 inline-flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-elevated/75 px-3 py-1.5 text-xs text-muted">
          <ImageIcon className="h-3.5 w-3.5 shrink-0 text-warning" />
          <span className="truncate">图片加载失败（{caption}）</span>
          <button
            type="button"
            onClick={() => setExternalFailed(false)}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent-subtle"
          >
            <RefreshCw className="h-3 w-3" />
            重试
          </button>
          <a
            href={trimmed}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (openExternalUrl) {
                e.preventDefault();
                openExternalUrl(trimmed);
              }
            }}
            className="inline-flex items-center gap-0.5 text-[11px] font-medium text-accent hover:underline"
          >
            浏览器打开
            <ExternalLink className="h-3 w-3" />
          </a>
        </span>
      );
    }

    // 严格模式（默认未启用自动外链图时）：提供一键点击加载按钮
    return (
      <span className="my-1.5 inline-flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-elevated px-2.5 py-1 text-xs text-muted">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-warning" />
        <span>已阻止外部图片自动加载（{alt || trimmed || "外链"}）</span>
        <button
          type="button"
          onClick={() => {
            setExternalFailed(false);
            setExternalApproved(true);
          }}
          className="rounded-md bg-surface px-2 py-0.5 text-[11px] font-medium text-accent ring-1 ring-border transition-colors hover:bg-accent-subtle"
        >
          加载图片
        </button>
      </span>
    );
  }

  return (
    <span className="my-1 inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-elevated px-2.5 py-1 text-xs text-muted">
      <ShieldAlert className="h-3.5 w-3.5 text-warning" />
      <span>无法识别的图片地址（{alt || trimmed || "空"}）</span>
    </span>
  );
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = React.memo(
  ({ content, isStreaming = false, baseDir = null, onFileClick }) => {
    const { openExternalUrl } = useContext(MarkdownMediaContext);
    const replies = useContext(ReplyImages);
    const ownText = React.useCallback(() => [content], [content]);
    const safeContent = useMemo(
      () => stabilizeStreamingMarkdown(content, isStreaming),
      [content, isStreaming],
    );

    const components = useMemo<Components>(
      () => ({
        p({ node, children }) {
          const filesOnly =
            node?.children.some((it) => it.type === "element") &&
            node.children.every((it) =>
              it.type === "text"
                ? /^[\s·•|、,，]*$/.test(it.value)
                : it.type === "element" &&
                  (it.tagName === "br" ||
                    it.tagName === "img" ||
                    (it.tagName === "a" && extractFileHrefPath(String(it.properties.href ?? "")))),
            );
          if (!filesOnly) return <p>{children}</p>;
          return (
            <StandaloneFileGallery.Provider value={true}>
              <div className="fc-file-gallery">
                {React.Children.toArray(children).filter(
                  (el) => typeof el !== "string" && !(React.isValidElement(el) && el.type === "br"),
                )}
              </div>
            </StandaloneFileGallery.Provider>
          );
        },
        img({ src, alt }) {
          return <MarkdownImage key={src} src={src} alt={alt} baseDir={baseDir} onFileClick={onFileClick} />;
        },
        a({ href, children }) {
          const extracted = extractFileHrefPath(href);
          if (extracted) {
            const filePath = resolveRelativeToBase(extracted, baseDir);
            const label = extractPlainText(children).trim();
            return (
              <MarkdownFileLink
                href={href ?? filePath}
                filePath={filePath}
                label={label}
                baseDir={baseDir}
                onFileClick={onFileClick}
              >
                {children}
              </MarkdownFileLink>
            );
          }
          if (!isSafeHref(href)) {
            return <span className="text-muted">{children}</span>;
          }
          const targetHref = href!.trim();
          const isHash = targetHref.startsWith("#");
          return (
            <a
              href={targetHref}
              target={isHash ? undefined : "_blank"}
              rel={isHash ? undefined : "noopener noreferrer"}
              onClick={(e) => {
                if (!isHash && openExternalUrl) {
                  e.preventDefault();
                  openExternalUrl(targetHref);
                }
              }}
              className="inline items-center rounded-[5px] px-[2px] font-medium text-codex underline decoration-codex/30 decoration-[1px] underline-offset-[3px] transition-colors duration-150 hover:bg-codex-subtle hover:decoration-codex/85"
            >
              {children}
              {!isHash && (
                <ExternalLink className="ml-0.5 inline-block h-[11.5px] w-[11.5px] align-[-1.5px] opacity-65" />
              )}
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
                <div className={`mb-1 flex items-center gap-1.5 text-xs font-semibold ${style.titleColor}`}>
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
                onClick={() =>
                  onFileClick(resolveRelativeToBase(rawText.replace(/:\d+(?:-\d+)?$/, ""), baseDir))
                }
                title={`在右侧预览文件：${rawText}`}
                className="fc-source-link"
              >
                <FileTypeIcon
                  path={rawText}
                  className="mr-1 inline-block h-[13px] w-[13px] shrink-0 align-[-2px] opacity-95 transition-transform duration-150 group-hover:scale-[1.06]"
                />
                <span className="break-all">{rawText}</span>
              </button>
            );
          }
          return (
            <code className="mx-0.5 break-all rounded-md bg-surface-elevated px-1.5 py-0.5 font-mono text-[0.89em] text-foreground">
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
      }),
      [baseDir, onFileClick, openExternalUrl],
    );

    return (
      <ReplyImages.Provider value={replies ?? ownText}><div className="fc-markdown">
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={[rehypeKatex]}
          urlTransform={(url) => {
            const trimmed = url.trim();
            const lower = trimmed.toLowerCase();
            if (
              lower.startsWith("javascript:") ||
              lower.startsWith("vbscript:") ||
              lower.startsWith("data:text/html") ||
              lower.startsWith("data:image/svg+xml") ||
              lower.startsWith("data:application/javascript")
            ) {
              return "";
            }
            if (
              lower.startsWith("data:image/") ||
              lower.startsWith("blob:") ||
              lower.startsWith("http://") ||
              lower.startsWith("https://") ||
              lower.startsWith("mailto:") ||
              lower.startsWith("#") ||
              stripKnownFileScheme(trimmed) !== null ||
              !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
            ) {
              return trimmed;
            }
            return "";
          }}
          components={components}
        >
          {safeContent}
        </ReactMarkdown>
      </div></ReplyImages.Provider>
    );
  },
);
MarkdownRenderer.displayName = "MarkdownRenderer";
