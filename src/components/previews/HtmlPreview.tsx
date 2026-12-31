import React, { useEffect, useMemo, useState } from "react";
import { ExternalLink, Monitor, RefreshCw, Smartphone } from "lucide-react";
import { codexService, isTauriRuntime } from "@/services/codexService";

interface HtmlPreviewProps {
  html: string;
  title?: string;
  onOpenExternal?: () => void;
}

function ensureUtf8Meta(raw: string): string {
  if (/<meta[^>]+charset\s*=/i.test(raw)) return raw;
  if (/<head[^>]*>/i.test(raw)) {
    return raw.replace(/<head([^>]*)>/i, `<head$1><meta charset="utf-8" />`);
  }
  return `<!doctype html><html><head><meta charset="utf-8" /></head><body>${raw}</body></html>`;
}

function hasExternalScriptOrStyle(raw: string): boolean {
  return /<(?:script[^>]+src|link[^>]+href)\s*=\s*["']https?:\/\//i.test(raw);
}

/**
 * 安全沙箱 HTML 预览组件：
 * - 桌面 Tauri 2 运行时优先注册零端口、独立 Origin 的 `fcpreview://` 协议 URL，
 *   配合独立预览 CSP（支持内联 CSS/JS/SVG/Canvas，且 `connect-src 'none'`）与
 *   `sandbox="allow-scripts allow-forms"`（严禁 `allow-same-origin`），彻底解决 WKWebView
 *   下 `blob:` 子框架白屏与主窗口 CSP 拦截内联脚本的问题。
 * - Web / 移动端或回退场景直接使用 `srcDoc` 安全沙箱渲染。
 */
export const HtmlPreview: React.FC<HtmlPreviewProps> = ({
  html,
  title = "HTML 预览",
  onOpenExternal,
}) => {
  const [protoUrl, setProtoUrl] = useState<string | null>(null);
  const [useSrcDocFallback, setUseSrcDocFallback] = useState(false);
  const [viewportMode, setViewportMode] = useState<"full" | "mobile">("full");
  const [reloadSeq, setReloadSeq] = useState(0);

  const preparedHtml = useMemo(() => ensureUtf8Meta(html), [html]);
  const externalAssets = useMemo(() => hasExternalScriptOrStyle(html), [html]);

  useEffect(() => {
    let cancelled = false;
    setProtoUrl(null);
    setUseSrcDocFallback(false);

    if (!isTauriRuntime()) {
      setUseSrcDocFallback(true);
      return;
    }

    void codexService
      .registerHtmlPreview(preparedHtml)
      .then((url) => {
        if (!cancelled) setProtoUrl(url);
      })
      .catch(() => {
        if (!cancelled) setUseSrcDocFallback(true);
      });

    return () => {
      cancelled = true;
    };
  }, [preparedHtml, reloadSeq]);

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-surface-elevated/40">
      {/* 轻量预览工具条 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/75 bg-surface px-3 py-1 text-[11px] text-muted">
        <div className="flex min-w-0 items-center gap-1.5">
          {externalAssets ? (
            <span className="truncate text-[10.5px] text-warning">
              含外部链接资源，完整交互建议使用系统浏览器打开
            </span>
          ) : (
            <span className="text-[10.5px] text-subtle">沙箱安全预览</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setViewportMode("full")}
            className={`rounded-md p-1 transition-colors ${
              viewportMode === "full"
                ? "bg-surface-hover text-foreground"
                : "text-subtle hover:bg-surface-hover hover:text-foreground"
            }`}
            title="适应面板宽度"
          >
            <Monitor className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setViewportMode("mobile")}
            className={`rounded-md p-1 transition-colors ${
              viewportMode === "mobile"
                ? "bg-surface-hover text-foreground"
                : "text-subtle hover:bg-surface-hover hover:text-foreground"
            }`}
            title="手机宽度预览 (390px)"
          >
            <Smartphone className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setReloadSeq((n) => n + 1)}
            className="rounded-md p-1 text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
            title="刷新预览"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
          {onOpenExternal && (
            <button
              type="button"
              onClick={onOpenExternal}
              className="ml-0.5 inline-flex items-center gap-1 rounded-md border border-border bg-surface-elevated/60 px-1.5 py-0.5 text-[10.5px] text-foreground transition-colors hover:bg-surface-hover"
              title="在系统默认浏览器中完整打开"
            >
              <ExternalLink className="h-3 w-3" />
              <span>浏览器</span>
            </button>
          )}
        </div>
      </div>

      {/* iframe 画布 */}
      <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-white">
        {protoUrl ? (
          <iframe
            key={`${protoUrl}-${reloadSeq}`}
            src={protoUrl}
            title={title}
            sandbox="allow-scripts allow-forms"
            referrerPolicy="no-referrer"
            className={`h-full border-0 bg-white ${
              viewportMode === "mobile"
                ? "w-[390px] max-w-full border-x border-border shadow-sm"
                : "w-full flex-1"
            }`}
          />
        ) : useSrcDocFallback ? (
          <iframe
            key={`srcdoc-${reloadSeq}`}
            srcDoc={preparedHtml}
            title={title}
            sandbox="allow-scripts allow-forms"
            referrerPolicy="no-referrer"
            className={`h-full border-0 bg-white ${
              viewportMode === "mobile"
                ? "w-[390px] max-w-full border-x border-border shadow-sm"
                : "w-full flex-1"
            }`}
          />
        ) : null}
      </div>
    </div>
  );
};
