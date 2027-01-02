import { useThreadDraft } from "@/hooks/useThreadDraft";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  AtSign,
  ChevronDown,
  CornerDownLeft,
  Image as ImageIcon,
  ListPlus,
  Maximize2,
  Minimize2,
  Paperclip,
  Square,
  X,
  Zap,
} from "lucide-react";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { codexService, isTauriRuntime } from "@/services/codexService";
import { zhCN } from "@/i18n/zhCN";
import { NewChatGreeting, ProjectLabel } from "./NewChatGreeting";
import {
  extractClipboardImages,
  fileToImageAttachment,
  isImageFile,
  isImagePath,
} from "./imageAttachment";
import { PermissionPicker } from "@/features/models/PermissionPicker";
import { ModelConfigBar } from "@/features/models/ModelConfigBar";
import type { QueuedMessage, ThreadRuntimeSettings } from "@/stores/useAppStore";
import type {
  CodexModel,
  ComposerAttachment,
  ContentWidthMode,
  EnvProfile,
  ThreadTokenUsage,
} from "@/types/codex";
import { formatNumberCompact } from "@/i18n/zhCN";

export type { ComposerAttachment };

export interface QuotedSnippetItem {
  id: number;
  text: string;
  source?: string;
  turnId?: string;
}

interface ChatComposerProps {
  envId: string | null;
  profile?: EnvProfile | null;
  cwd: string | null;
  disabled: boolean;
  isRunning: boolean;
  draft: string;
  draftKey?: string;
  centered?: boolean;
  projectPaths?: string[];
  onChooseProject?: (path: string) => void;
  contentWidth?: ContentWidthMode;
  models: CodexModel[];
  config?: Record<string, unknown> | null;
  settings: ThreadRuntimeSettings;
  tokenUsage: ThreadTokenUsage | null;
  queuedMessages: QueuedMessage[];
  quotedSnippets?: QuotedSnippetItem[];
  onRemoveQuoted?: (id: number) => void;
  onClearAllQuoted?: () => void;
  onDraftChange: (text: string) => void;
  onSettingsChange: (patch: Partial<ThreadRuntimeSettings>) => void;
  onSend: (payload: {
    text: string;
    attachments: ComposerAttachment[];
    mode: "auto" | "steer" | "queue";
  }) => Promise<void>;
  onInterrupt: () => Promise<void>;
  onRemoveQueued: (msgId: string) => void;
  onSendQueuedNow?: (msgId: string) => void;
  onSlashAction: (action: "compact" | "newThread" | "openDiff" | "openMcp" | "openContext" | "exportThread") => void;
  onNotify?: (type: "info" | "error" | "success", text: string) => void;
}

export const ChatComposer: React.FC<ChatComposerProps> = ({
  envId,
  profile = null,
  cwd,
  disabled,
  isRunning,
  draft,
  draftKey = "default",
  centered = false,
  projectPaths = [],
  onChooseProject,
  contentWidth = "comfortable",
  models,
  config,
  settings,
  tokenUsage,
  queuedMessages,
  quotedSnippets = [],
  onRemoveQuoted,
  onClearAllQuoted,
  onDraftChange,
  onSettingsChange,
  onSend,
  onInterrupt,
  onRemoveQueued,
  onSendQueuedNow,
  onSlashAction,
  onNotify,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState(draft);
  const [attachments, setAttachments] = useThreadDraft<ComposerAttachment[]>(draftKey, []);
  const [history, setHistory] = useThreadDraft<string[]>(draftKey, []);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [isComposing, setIsComposing] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name: string } | null>(null);

  // @ 文件搜索浮层
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionResults, setMentionResults] = useState<Array<{ path: string; fileName: string }>>([]);
  const [slashOpen, setSlashOpen] = useState(false);
  const [selectedSuggestion, setSelectedSuggestion] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const wasExpanded = useRef(false);
  const suggestionRef = useRef<HTMLDivElement>(null);
  const domDragDepthRef = useRef(0);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  useEffect(() => {
    setText(draft);
  }, [draft, draftKey]);

  useEffect(() => {
    setExpanded(false);
    setHistoryIdx(-1);
    setMentionQuery(null);
    setMentionResults([]);
    setSlashOpen(false);
  }, [draftKey]);

  // 每次新增划词引用时自动聚焦输入框
  const latestQuoteId = quotedSnippets[quotedSnippets.length - 1]?.id ?? null;
  useEffect(() => {
    if (latestQuoteId !== null) {
      textareaRef.current?.focus();
    }
  }, [latestQuoteId]);

  // 在绘制前测量，避免切换长文模式时闪回到单行。
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const changed = wasExpanded.current !== expanded;
    const from = changed ? el.clientHeight : 0;
    wasExpanded.current = expanded;
    if (expanded) {
      el.style.height = "min(42vh, 460px)";
    } else {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
    }
    if (changed && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      el.animate?.([{ height: `${from}px` }, { height: el.style.height }], {
        duration: 180, easing: "cubic-bezier(.2,.75,.25,1)",
      });
    }
  }, [text, expanded]);

  useLayoutEffect(() => {
    const list = suggestionRef.current;
    const option = list?.children[selectedSuggestion];
    if (!list || !(option instanceof HTMLElement)) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
    }
  }, [selectedSuggestion, mentionResults, slashOpen]);

  // 实时 @ 模糊文件搜索（走官方 fuzzyFileSearch）
  useEffect(() => {
    if (mentionQuery === null || !envId || !cwd || !isTauriRuntime()) {
      setMentionResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await codexService.workspaceFuzzySearch(envId, cwd, mentionQuery);
        if (cancelled) return;
        const files = (res.files ?? []).slice(0, 10).map((f) => ({
          path: f.path,
          fileName: f.file_name || f.path.split("/").pop() || f.path,
        }));
        setMentionResults(files);
        setSelectedSuggestion(0);
      } catch {
        if (!cancelled) setMentionResults([]);
      }
    }, 120);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [mentionQuery, envId, cwd]);

  const handleChange = (val: string) => {
    setHistoryIdx(-1);
    setText(val);
    onDraftChange(val);

    // 检测开头斜杠命令
    if (val.startsWith("/") && !val.includes(" ") && !val.includes("\n")) {
      setSlashOpen(true);
      setMentionQuery(null);
      setSelectedSuggestion(0);
      return;
    }
    setSlashOpen(false);

    // 检测光标尾部的 @ 文件搜索词
    const match = /(?:^|\s)@([^\s@]{0,60})$/.exec(val);
    if (match) {
      setMentionQuery(match[1]);
    } else {
      setMentionQuery(null);
    }
  };

  const filteredSlash = zhCN.slashCommands.filter((c) =>
    c.command.startsWith(text.trim().toLowerCase())
  );

  const applyMention = (filePath: string, fileName: string) => {
    const replaced = text.replace(/@([^\s@]{0,60})$/, `@${fileName} `);
    setText(replaced);
    onDraftChange(replaced);
    setAttachments((prev) =>
      prev.some((a) => a.path === filePath)
        ? prev
        : [...prev, { type: "mention", path: filePath, name: fileName }]
    );
    setMentionQuery(null);
    textareaRef.current?.focus();
  };

  const executeSend = async (mode: "auto" | "steer" | "queue" = "auto") => {
    const trimmed = text.trim();
    if (!trimmed && attachments.length === 0 && quotedSnippets.length === 0) return;

    // 匹配精确斜杠命令，不作为普通 Prompt 发送给模型
    const matchedSlash = zhCN.slashCommands.find((c) => c.command === trimmed.toLowerCase());
    if (matchedSlash && attachments.length === 0 && quotedSnippets.length === 0) {
      setExpanded(false);
      setText("");
      onDraftChange("");
      setSlashOpen(false);
      onSlashAction(matchedSlash.action);
      return;
    }

    const formattedQuote =
      quotedSnippets.length === 1
        ? quotedSnippets[0].text
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n")
        : quotedSnippets
            .map((q, idx) => {
              const quotedLines = q.text
                .split("\n")
                .map((line) => `> ${line}`)
                .join("\n");
              return `引用 ${idx + 1}${q.source ? `（${q.source}）` : ""}：\n${quotedLines}`;
            })
            .join("\n\n");
    const toSendText = formattedQuote
      ? trimmed
        ? `${formattedQuote}\n\n${trimmed}`
        : formattedQuote
      : trimmed;
    const toSendAttachments = [...attachments];
    setHistory((prev) => (trimmed ? [trimmed, ...prev.slice(0, 49)] : prev));
    setExpanded(false);
    setHistoryIdx(-1);
    setText("");
    setAttachments([]);
    onClearAllQuoted?.();
    onDraftChange("");
    setSlashOpen(false);
    setMentionQuery(null);

    await onSend({ text: toSendText, attachments: toSendAttachments, mode });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 中文/日文/韩文 IME 组合态期间严禁触发 Enter 发送
    if (isComposing || e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }

    if (e.key === "Enter" && (e.shiftKey || (expanded && !e.metaKey && !e.ctrlKey))) {
      return; // 长文模式保留原生换行，包括光标在建议词末尾时。
    }
    const selectSuggestion = (e.key === "Enter" && !expanded) || e.key === "Tab";
    if (slashOpen && filteredSlash.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedSuggestion((i) => (i + 1) % filteredSlash.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedSuggestion((i) => (i - 1 + filteredSlash.length) % filteredSlash.length);
        return;
      }
      if (selectSuggestion) {
        e.preventDefault();
        const chosen = filteredSlash[selectedSuggestion];
        if (chosen) {
          setExpanded(false);
          setText("");
          onDraftChange("");
          setSlashOpen(false);
          onSlashAction(chosen.action);
        }
        return;
      }
      if (e.key === "Escape") {
        setSlashOpen(false);
        return;
      }
    }

    if (mentionQuery !== null && mentionResults.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedSuggestion((i) => (i + 1) % mentionResults.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedSuggestion((i) => (i - 1 + mentionResults.length) % mentionResults.length);
        return;
      }
      if (selectSuggestion) {
        e.preventDefault();
        const chosen = mentionResults[selectedSuggestion];
        if (chosen) applyMention(chosen.path, chosen.fileName);
        return;
      }
      if (e.key === "Escape") {
        setMentionQuery(null);
        return;
      }
    }

    if (e.key === "Escape" && expanded) {
      e.preventDefault();
      setExpanded(false);
      return;
    }

    // Enter 发送，Shift+Enter 换行
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!disabled) {
        void executeSend("auto");
      }
      return;
    }

    // 输入框为空且按上方向键翻阅历史
    if (expanded) return;
    if (e.key === "ArrowUp" && (text === "" || historyIdx >= 0) && history.length > 0) {
      e.preventDefault();
      const nextIdx = Math.min(history.length - 1, historyIdx + 1);
      setHistoryIdx(nextIdx);
      setText(history[nextIdx]);
      onDraftChange(history[nextIdx]);
    } else if (e.key === "ArrowDown" && historyIdx >= 0) {
      e.preventDefault();
      const nextIdx = historyIdx - 1;
      setHistoryIdx(nextIdx);
      const value = nextIdx < 0 ? "" : history[nextIdx];
      setText(value);
      onDraftChange(value);
    }
  };

  const addLocalPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      const next: ComposerAttachment[] = [];
      for (const p of paths) {
        const fileName = p.split("/").pop() || p;
        if (isImagePath(p)) {
          if (isTauriRuntime()) {
            try {
              const loaded = await codexService.readLocalImageAttachment(p);
              next.push({
                type: "image",
                path: loaded.path,
                name: loaded.name || fileName,
                dataUrl: loaded.dataUrl,
                mimeType: loaded.mimeType,
                sizeBytes: loaded.sizeBytes,
              });
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              onNotifyRef.current?.("error", `添加图片「${fileName}」失败：${msg}`);
            }
          } else {
            next.push({ type: "localImage", path: p, name: fileName });
          }
        } else {
          next.push({ type: "mention", path: p, name: fileName });
        }
      }
      if (next.length > 0) {
        setAttachments((prev) => [...prev, ...next]);
        textareaRef.current?.focus();
      }
    },
    [setAttachments]
  );

  const addImageFiles = useCallback(
    async (files: File[], fallbackLabel: string) => {
      const next: ComposerAttachment[] = [];
      for (const file of files) {
        try {
          const att = await fileToImageAttachment(file, fallbackLabel);
          next.push(att);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          onNotifyRef.current?.("error", msg);
        }
      }
      if (next.length > 0) {
        setAttachments((prev) => [...prev, ...next]);
        textareaRef.current?.focus();
      }
    },
    [setAttachments]
  );

  // Tauri 2 原生窗口文件拖放监听（支持从 macOS Finder / 桌面 / 截图浮窗直接拖入图片与文件）
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (cancelled) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          if (!disabledRef.current) setIsDragOver(true);
        } else if (payload.type === "leave") {
          setIsDragOver(false);
        } else if (payload.type === "drop") {
          setIsDragOver(false);
          if (!disabledRef.current && payload.paths.length > 0) {
            void addLocalPaths(payload.paths);
          }
        }
      })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // 非桌面测试环境或监听器不可用时静默回退到 HTML5 拖放
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [addLocalPaths]);

  // 大图预览按 Escape 关闭
  useEffect(() => {
    if (!lightboxImage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxImage(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxImage]);

  const handlePickFile = async () => {
    if (!isTauriRuntime()) return;
    const picked = await openDialog({ multiple: true });
    if (!picked) return;
    const paths = Array.isArray(picked) ? picked : [picked];
    await addLocalPaths(paths);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (disabled) return;
    const { files, shouldPreventDefaultText } = extractClipboardImages(e.clipboardData);
    if (files.length === 0) return;
    if (shouldPreventDefaultText) {
      e.preventDefault();
    }
    void addImageFiles(files, "剪贴板图片");
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    domDragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "copy";
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    domDragDepthRef.current = Math.max(0, domDragDepthRef.current - 1);
    if (domDragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    domDragDepthRef.current = 0;
    setIsDragOver(false);
    if (disabled) return;

    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;

    const imgFiles: File[] = [];
    const nonImgPaths: string[] = [];
    let skippedNonImgWithoutPath = 0;

    for (const f of files) {
      if (isImageFile(f)) {
        imgFiles.push(f);
      } else {
        const nativePath = (f as File & { path?: string }).path;
        if (nativePath) {
          nonImgPaths.push(nativePath);
        } else {
          skippedNonImgWithoutPath += 1;
        }
      }
    }

    if (imgFiles.length > 0) {
      void addImageFiles(imgFiles, "拖入图片");
    }
    if (nonImgPaths.length > 0) {
      void addLocalPaths(nonImgPaths);
    }
    if (skippedNonImgWithoutPath > 0 && imgFiles.length === 0 && nonImgPaths.length === 0) {
      onNotifyRef.current?.("info", "非图片文件请从访达拖入或点击回形针按钮导入");
    }
  };

  const ctxUsed = tokenUsage?.last?.totalTokens ?? null;
  const ctxWindow = tokenUsage?.modelContextWindow ?? null;
  const ctxPct =
    ctxUsed != null && ctxWindow && ctxWindow > 0
      ? Math.min(100, Math.round((ctxUsed / ctxWindow) * 100))
      : null;

  const hasContent = Boolean(text.trim() || attachments.length || quotedSnippets.length);
  const queueOnly = isRunning && profile?.agentKind === "acp";
  const shortcut = expanded ? "⌘ / Ctrl + Enter" : "Enter";
  const sendLabel = isRunning ? (queueOnly ? "排队" : "追加") : "发送";
  const widthClass =
    contentWidth === "full"
      ? "max-w-none"
      : contentWidth === "wide"
        ? "max-w-5xl"
        : "max-w-3xl";

  return (
    <div
      className={`fc-composer mx-auto w-[calc(100%-3.5rem)] ${centered
        ? "my-auto max-w-3xl pt-4 pb-12"
        : `${widthClass} pb-2 pt-1`}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {centered && <NewChatGreeting />}
      {/* 排队消息列表 */}
      {queuedMessages.length > 0 && (
        <div className="mb-2 max-h-[16vh] space-y-1.5 overflow-y-auto rounded-xl bg-surface-elevated/70 p-2.5">
          <div className="text-[11px] font-medium text-muted">
            待发送 · {queuedMessages.length} 条
          </div>
          {queuedMessages.map((q) => {
            const imgCnt =
              q.imageCount ??
              (q.attachments.filter((a) => a.type === "image" || a.type === "localImage").length ||
                q.attachments.length);
            return (
              <div
                key={q.id}
                className="flex items-center justify-between gap-2 rounded-xl bg-surface px-3 py-1.5 text-xs"
              >
                <span className="truncate text-foreground">
                  {q.text || `[图片 ×${imgCnt || 1}]`}
                  {q.text && imgCnt > 0 ? ` · [图×${imgCnt}]` : ""}
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  {onSendQueuedNow && (
                    <button
                      type="button"
                      onClick={() => onSendQueuedNow(q.id)}
                      className="text-accent hover:opacity-80"
                      title={isRunning ? "打断当前并立即发送" : "立即发送"}
                    >
                      <Zap className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveQueued(q.id)}
                    className="text-subtle hover:text-danger"
                    title="移除排队消息"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="relative" data-suggestions-inside={expanded}>
      {/* 快捷斜杠命令浮层 */}
      {slashOpen && filteredSlash.length > 0 && (
        <div ref={suggestionRef} className="fc-popover-card fc-suggestions rounded-2xl border border-border bg-surface p-1.5">
          {filteredSlash.map((cmd, idx) => (
            <button
              key={cmd.command}
              type="button"
              onClick={() => {
                setExpanded(false);
                setText("");
                onDraftChange("");
                setSlashOpen(false);
                onSlashAction(cmd.action);
              }}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                idx === selectedSuggestion ? "bg-accent-subtle text-accent" : "hover:bg-surface-hover"
              }`}
            >
              <div className="flex items-center gap-2">
                <span className="font-mono font-semibold text-foreground">{cmd.command}</span>
                <span className="text-muted">{cmd.label}</span>
              </div>
              <span className="text-[11px] text-subtle">{cmd.description}</span>
            </button>
          ))}
        </div>
      )}

      {/* @ 文件搜索浮层 */}
      {mentionQuery !== null && mentionResults.length > 0 && (
        <div ref={suggestionRef} className="fc-popover-card fc-suggestions rounded-2xl border border-border bg-surface p-1.5">
          {mentionResults.map((f, idx) => (
            <button
              key={f.path}
              type="button"
              onClick={() => applyMention(f.path, f.fileName)}
              className={`flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-left text-xs transition-colors ${
                idx === selectedSuggestion ? "bg-accent-subtle text-accent" : "hover:bg-surface-hover"
              }`}
            >
              <FileTypeIcon path={f.path} className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate font-medium text-foreground">{f.fileName}</span>
              <span className="truncate font-mono text-[11px] text-subtle">{f.path}</span>
            </button>
          ))}
        </div>
      )}

      {/* 悬浮软影大圆角输入卡片 */}
      <div
        className={`fc-composer-card relative rounded-[17px] border bg-surface ${
          isDragOver && !disabled
            ? "border-dashed border-accent bg-accent-subtle/20 ring-2 ring-accent/25"
            : "border-border-strong/70"
        }`}
      >
        {isDragOver && !disabled && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[18px] bg-surface/80 backdrop-blur-[2px]">
            <div className="inline-flex items-center gap-2 rounded-full border border-accent/40 bg-accent-subtle px-4 py-1.5 text-xs font-medium text-accent shadow-xs">
              <ImageIcon className="h-3.5 w-3.5" />
              <span>松开以添加图片或文件</span>
            </div>
          </div>
        )}
        {/* 多条划词引用片段卡片（「添加到对话」） */}
        {quotedSnippets.length > 0 && (
          <div className="fc-reveal mx-3 mt-2.5 space-y-1.5">
            {quotedSnippets.length > 1 && (
              <div className="flex items-center justify-between px-1 text-[10.5px] text-subtle">
                <span>已引用 {quotedSnippets.length} 处片段（可继续划选添加）</span>
                <button
                  type="button"
                  onClick={() => onClearAllQuoted?.()}
                  className="text-muted hover:text-danger"
                >
                  清空全部
                </button>
              </div>
            )}
            <div className="max-h-[12vh] space-y-1.5 overflow-y-auto">
              {quotedSnippets.map((q, idx) => (
                <div
                  key={q.id}
                  className="flex items-start justify-between gap-2 rounded-xl border border-accent/25 bg-accent-subtle/50 px-3 py-1.5 text-xs"
                >
                  <div className="min-w-0 flex-1 border-l-2 border-accent pl-2.5">
                    <div className="text-[10.5px] font-medium text-accent">
                      {quotedSnippets.length > 1 ? `引用 ${idx + 1}` : "引用片段"}
                      {q.source ? ` · ${q.source}` : ""}
                    </div>
                    <div className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-foreground/85">
                      {q.text}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveQuoted?.(q.id)}
                    className="shrink-0 rounded-md p-0.5 text-subtle hover:bg-surface-hover hover:text-foreground"
                    title="移除该引用"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 附件与引用标签（图片支持缩略图与点击大图预览） */}
        {attachments.length > 0 && (
          <div className="flex max-h-[12vh] flex-wrap items-center gap-2 overflow-y-auto px-4 pt-3 pb-1">
            {attachments.map((att, idx) =>
              att.dataUrl ? (
                <div
                  key={`${att.path}-${idx}`}
                  className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-border bg-surface-elevated"
                  title={att.name || "图片附件"}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxImage({
                        url: att.dataUrl!,
                        name: att.name || "图片预览",
                      })
                    }
                    className="block h-full w-full cursor-zoom-in"
                    aria-label={`预览图片 ${att.name || ""}`}
                  >
                    <img
                      src={att.dataUrl}
                      alt={att.name || "图片附件"}
                      className="h-full w-full object-cover"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={`移除图片 ${att.name || ""}`}
                    title="移除图片"
                    className="absolute top-1 right-1 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-black/65 text-white opacity-90 transition-opacity hover:bg-danger group-hover:opacity-100"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ) : (
                <span
                  key={`${att.path}-${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-surface-elevated px-2.5 py-1 text-xs text-foreground"
                >
                  {att.type === "localImage" || att.type === "image" ? (
                    <ImageIcon className="h-3 w-3 text-accent" />
                  ) : (
                    <AtSign className="h-3 w-3 text-accent" />
                  )}
                  <span className="max-w-[180px] truncate font-mono text-[11px]">
                    {att.name || att.path}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={`移除附件 ${att.name || att.path}`}
                    className="text-subtle hover:text-danger"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )
            )}
          </div>
        )}

        <div className="relative">
          <button type="button" aria-expanded={expanded}
            aria-label={expanded ? "收起输入框" : "展开输入框"}
            title={expanded ? "收起输入框 (Esc)" : "展开输入框，编辑长消息"}
            onClick={() => {
              setExpanded((prev) => !prev);
              textareaRef.current?.focus({ preventScroll: true });
            }}
            className="absolute top-2 right-2 rounded-lg p-1.5 text-subtle hover:bg-surface-hover hover:text-foreground">
            {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </button>
          <textarea
            aria-label="消息"
            ref={textareaRef}
            rows={2}
            value={text}
            disabled={disabled}
            onChange={(e) => handleChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
            title={expanded ? "Enter 换行，⌘ / Ctrl + Enter 发送，Esc 收起" : "Enter 发送，Shift + Enter 换行"}
            placeholder={disabled ? "连接环境后即可发送消息" : isRunning
              ? queueOnly ? "输入下一条消息，完成后自动发送" : "追加指令，或排队等待本轮完成"
              : centered ? "有什么可以帮你？" : "下达任务，@ 引用文件，/ 查看命令"}
            className="block w-full resize-none bg-transparent pt-3 pr-10 pb-1 pl-4 text-[length:var(--fc-font-size)] leading-relaxed text-foreground placeholder:text-subtle outline-none disabled:opacity-50"
          />
        </div>
        {expanded && <div className="px-4 py-1 text-[11.5px] text-subtle">Enter 换行 · ⌘ / Ctrl + Enter {sendLabel} · Esc 收起</div>}
        <div className="flex flex-wrap items-center justify-between gap-1 px-2.5 pb-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-0.5">
            <button
              type="button"
              onClick={handlePickFile}
              disabled={disabled}
              className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-40"
              title="添加文件或图片（也支持直接粘贴或拖拽图片）"
            >
              <Paperclip className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                handleChange(text ? `${text} @` : "@");
                textareaRef.current?.focus();
              }}
              disabled={disabled}
              className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-40"
              title="引用工作区文件 (@)"
            >
              <AtSign className="size-4" />
            </button>
            {profile?.agentKind !== "acp" && (
              <>
                <span className="mx-1 h-3.5 w-px bg-border" />
                <PermissionPicker key={JSON.stringify([draftKey, cwd])} agy={profile?.agentKind === "agy"}
                  config={config} settings={settings} running={isRunning} onChange={onSettingsChange} />
              </>
            )}
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            {isRunning && !queueOnly && hasContent && (
              <button type="button" onClick={() => void executeSend("queue")}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-muted hover:bg-surface-hover"
                title="当前任务结束后发送">
                <ListPlus className="size-4" />排队
              </button>
            )}
            {isRunning && (
              <button type="button" onClick={() => void onInterrupt()}
                className="fc-send bg-foreground text-background hover:bg-danger hover:text-white"
                title="停止当前任务" aria-label="停止">
                <Square className="size-3 fill-current" />
              </button>
            )}
            {(!isRunning || hasContent) && (
              <button type="button" disabled={disabled || !hasContent}
                onClick={() => void executeSend(queueOnly ? "queue" : "auto")}
                aria-label={sendLabel} title={`${sendLabel} (${shortcut})`}
                className={`fc-send bg-accent text-accent-fg hover:bg-accent-hover disabled:bg-surface-elevated disabled:text-subtle ${isRunning ? "px-3" : ""}`}>
                {isRunning ? (
                  <>{queueOnly ? <ListPlus className="size-4" /> : <CornerDownLeft className="size-4" />}{sendLabel}</>
                ) : <ArrowUp className="size-[18px]" strokeWidth={2.2} />}
              </button>
            )}
          </div>
        </div>
      </div>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1">
        {profile?.agentKind === "acp" ? (
          <span className="px-2 text-xs text-muted">ACP · 沿用 Agent 模型与权限</span>
        ) : (
          <ModelConfigBar key={draftKey} models={models} settings={settings} onChange={onSettingsChange} />
        )}
        {centered && (
          onChooseProject ? (
            <label className="relative ml-auto inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-lg px-1.5 py-1 text-muted hover:bg-surface-hover focus-within:ring-1 focus-within:ring-accent">
              {cwd ? <ProjectLabel cwd={cwd} /> : <span className="text-[13px]">选择项目</span>}
              <ChevronDown className="size-3.5 shrink-0" />
              <select aria-label="选择工作目录" title={cwd || "选择项目"} value={cwd || ""}
                className="absolute inset-0 w-full cursor-pointer opacity-0"
                onChange={(e) => onChooseProject(e.target.value)}>
                {!cwd && <option value="" disabled>选择项目</option>}
                {[...new Set([...(cwd ? [cwd] : []), ...projectPaths])].map((path) =>
                  <option key={path} value={path}>{path}</option>)}
              </select>
            </label>
          ) : cwd && <ProjectLabel cwd={cwd} />
        )}
        {!centered && ctxPct !== null && (
          <span className="ml-auto inline-flex items-center gap-1.5 px-1 text-[11.5px] text-subtle tabular-nums"
            title={`当前上下文 ${formatNumberCompact(ctxUsed)} / ${formatNumberCompact(ctxWindow)}`}>
            <span className="fc-context-ring" style={{ background: `conic-gradient(currentColor ${ctxPct}%, var(--fc-border) 0)` }} />
            上下文 {ctxPct}%
          </span>
        )}
      </div>
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.name}
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[88vh] max-w-[88vw] overflow-hidden rounded-2xl border border-white/15 bg-surface shadow-2xl"
          >
            <img
              src={lightboxImage.url}
              alt={lightboxImage.name}
              className="block max-h-[82vh] max-w-[84vw] object-contain"
            />
            <div className="flex items-center justify-between gap-3 border-t border-border px-3.5 py-2 text-xs text-muted">
              <span className="truncate font-mono">{lightboxImage.name}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="rounded-lg p-1 text-subtle hover:bg-surface-hover hover:text-foreground"
                aria-label="关闭图片预览"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
