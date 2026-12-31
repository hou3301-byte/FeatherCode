import React, { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

interface DocxPreviewProps {
  dataBase64: string;
  onFallbackOpen?: () => void;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

const ALLOWED_TAGS = new Set([
  "p",
  "br",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "sub",
  "sup",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "blockquote",
  "code",
  "pre",
  "a",
  "img",
  "span",
  "div",
]);

/** 严格白名单净化 mammoth 生成的 HTML，防止恶意文档注入脚本或危险链接 */
function sanitizeDocxHtml(rawHtml: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, "text/html");

  const walk = (node: Node) => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as HTMLElement;
        const tag = el.tagName.toLowerCase();
        if (tag === "script" || tag === "style" || tag === "iframe" || tag === "object" || tag === "embed") {
          el.remove();
          continue;
        }
        if (!ALLOWED_TAGS.has(tag)) {
          const frag = doc.createDocumentFragment();
          while (el.firstChild) frag.appendChild(el.firstChild);
          el.replaceWith(frag);
          walk(node);
          return;
        }
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          const val = attr.value.trim();
          if (name.startsWith("on") || name === "style") {
            el.removeAttribute(attr.name);
            continue;
          }
          if (name === "href") {
            if (!/^(https?:|mailto:|#)/i.test(val)) {
              el.removeAttribute(attr.name);
            } else {
              el.setAttribute("rel", "noopener noreferrer");
              el.setAttribute("target", "_blank");
            }
            continue;
          }
          if (name === "src") {
            if (!/^data:image\/(png|jpeg|jpg|gif|webp|bmp);base64,/i.test(val)) {
              el.removeAttribute(attr.name);
            }
            continue;
          }
          if (name !== "colspan" && name !== "rowspan" && name !== "alt" && name !== "title") {
            el.removeAttribute(attr.name);
          }
        }
        walk(el);
      }
    }
  };

  walk(doc.body);
  return doc.body.innerHTML;
}

export const DocxPreview: React.FC<DocxPreviewProps> = ({ dataBase64, onFallbackOpen }) => {
  const [html, setHtml] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    void import("mammoth")
      .then(async (mod) => {
        const mammoth = mod.default ?? mod;
        const arrayBuffer = base64ToArrayBuffer(dataBase64);
        const result = await mammoth.convertToHtml({ arrayBuffer });
        if (cancelled) return;
        setHtml(sanitizeDocxHtml(result.value || ""));
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Word 文档解析失败");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dataBase64]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted">
        <Loader2 className="h-4 w-4 animate-spin text-accent" />
        <span>正在解析 Word 文档…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-xs text-muted">
        <div className="text-danger">Word 文档预览失败：{error}</div>
        {onFallbackOpen && (
          <button
            type="button"
            onClick={onFallbackOpen}
            className="rounded-xl bg-accent px-3.5 py-1.5 font-medium text-accent-fg hover:bg-accent-hover"
          >
            用系统应用打开
          </button>
        )}
      </div>
    );
  }

  if (!html.trim()) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-subtle">
        文档内容为空
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto bg-background px-5 py-4">
      <article
        className="fc-markdown mx-auto max-w-2xl text-[13.5px] leading-relaxed text-foreground [&_img]:my-3 [&_img]:max-w-full [&_img]:rounded-xl [&_img]:border [&_img]:border-border"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
};
