import { useThreadDraft } from "@/hooks/useThreadDraft";
import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  AtSign,
  ChevronDown,
  CornerDownLeft,
  FileText,
  Image as ImageIcon,
  ListPlus,
  Paperclip,
  Square,
  X,
} from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { codexService, isTauriRuntime } from "@/services/codexService";
import { zhCN } from "@/i18n/zhCN";
import { NewChatGreeting, ProjectLabel } from "./NewChatGreeting";
import { ModelConfigBar } from "@/features/models/ModelConfigBar";
import type { QueuedMessage, ThreadRuntimeSettings } from "@/stores/useAppStore";
import type { CodexModel, ContentWidthMode, EnvProfile, ThreadTokenUsage } from "@/types/codex";
import { formatNumberCompact } from "@/i18n/zhCN";

export interface ComposerAttachment {
  type: "localImage" | "mention" | "skill";
  path: string;
  name?: string;
}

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
  onSlashAction: (action: "compact" | "newThread" | "openDiff" | "openMcp" | "openContext" | "exportThread") => void;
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
  onSlashAction,
}) => {
  const [text, setText] = useState(draft);
  const [attachments, setAttachments] = useThreadDraft<ComposerAttachment[]>(draftKey, []);
  const [history, setHistory] = useThreadDraft<string[]>(draftKey, []);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [isComposing, setIsComposing] = useState(false);

  // @ 文件搜索浮层
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionResults, setMentionResults] = useState<Array<{ path: string; fileName: string }>>([]);
  const [slashOpen, setSlashOpen] = useState(false);
  const [selectedSuggestion, setSelectedSuggestion] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setText(draft);
  }, [draft, draftKey]);

  useEffect(() => {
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

  // 自动调整输入框高度
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  // 实时 @ 模糊文件搜索（走官方 fuzzyFileSearch）
  useEffect(() => {
    if (mentionQuery === null || !envId || !cwd || !isTauriRuntime()) {
      setMentionResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await codexService.workspaceFuzzySearch(envId, cwd, mentionQuery);
        const files = (res.files ?? []).slice(0, 10).map((f) => ({
          path: f.path,
          fileName: f.file_name || f.path.split("/").pop() || f.path,
        }));
        setMentionResults(files);
        setSelectedSuggestion(0);
      } catch {
        setMentionResults([]);
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [mentionQuery, envId, cwd]);

  const handleChange = (val: string) => {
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
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const chosen = filteredSlash[selectedSuggestion];
        if (chosen) {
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
      if (e.key === "Enter" || e.key === "Tab") {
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

    // Enter 发送，Shift+Enter 换行
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!disabled) {
        void executeSend("auto");
      }
      return;
    }

    // 输入框为空且按上方向键翻阅历史
    if (e.key === "ArrowUp" && text === "" && history.length > 0) {
      e.preventDefault();
      const nextIdx = Math.min(history.length - 1, historyIdx + 1);
      setHistoryIdx(nextIdx);
      setText(history[nextIdx]);
    } else if (e.key === "ArrowDown" && historyIdx >= 0) {
      e.preventDefault();
      const nextIdx = historyIdx - 1;
      setHistoryIdx(nextIdx);
      setText(nextIdx < 0 ? "" : history[nextIdx]);
    }
  };

  const handlePickFile = async () => {
    if (!isTauriRuntime()) return;
    const picked = await openDialog({ multiple: true });
    if (!picked) return;
    const paths = Array.isArray(picked) ? picked : [picked];
    const next: ComposerAttachment[] = paths.map((p) => {
      const isImg = /\.(png|jpe?g|webp|gif)$/i.test(p);
      return {
        type: isImg ? "localImage" : "mention",
        path: p,
        name: p.split("/").pop() || p,
      };
    });
    setAttachments((prev) => [...prev, ...next]);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    const next: ComposerAttachment[] = [];
    for (const f of files) {
      const p = (f as File & { path?: string }).path || f.name;
      const isImg = f.type.startsWith("image/");
      next.push({ type: isImg ? "localImage" : "mention", path: p, name: f.name });
    }
    setAttachments((prev) => [...prev, ...next]);
  };

  const ctxUsed = tokenUsage?.last?.totalTokens ?? null;
  const ctxWindow = tokenUsage?.modelContextWindow ?? null;
  const ctxPct =
    ctxUsed != null && ctxWindow && ctxWindow > 0
      ? Math.min(100, Math.round((ctxUsed / ctxWindow) * 100))
      : null;

  const configBar = <ModelConfigBar models={models} settings={settings} onChange={onSettingsChange} />;
  const widthClass =
    contentWidth === "full"
      ? "max-w-none"
      : contentWidth === "wide"
        ? "max-w-5xl"
        : "max-w-3xl";

  return (
    <div
      className={`mx-auto w-[calc(100%-3.5rem)] ${centered
        ? "my-auto max-w-3xl shrink-0 pt-4 pb-12"
        : `${widthClass} pb-6 pt-1`}`}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      {centered && <NewChatGreeting />}
      {/* 排队消息列表 */}
      {queuedMessages.length > 0 && (
        <div className="mb-2.5 space-y-1.5 rounded-2xl border border-border/80 bg-surface-elevated/70 p-3">
          <div className="text-[11px] font-medium text-muted">
            排队等待发送（{queuedMessages.length} 条，当前任务完成后自动发送）
          </div>
          {queuedMessages.map((q) => (
            <div
              key={q.id}
              className="flex items-center justify-between gap-2 rounded-xl bg-surface px-3 py-1.5 text-xs"
            >
              <span className="truncate text-foreground">{q.text}</span>
              <button
                type="button"
                onClick={() => onRemoveQueued(q.id)}
                className="text-subtle hover:text-danger"
                title="移除排队消息"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 快捷斜杠命令浮层 */}
      {slashOpen && filteredSlash.length > 0 && (
        <div className="fc-popover-card mb-2 overflow-hidden rounded-2xl border border-border bg-surface p-1.5">
          {filteredSlash.map((cmd, idx) => (
            <button
              key={cmd.command}
              type="button"
              onClick={() => {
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
        <div className="fc-popover-card mb-2 max-h-48 overflow-y-auto rounded-2xl border border-border bg-surface p-1.5">
          {mentionResults.map((f, idx) => (
            <button
              key={f.path}
              type="button"
              onClick={() => applyMention(f.path, f.fileName)}
              className={`flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-left text-xs transition-colors ${
                idx === selectedSuggestion ? "bg-accent-subtle text-accent" : "hover:bg-surface-hover"
              }`}
            >
              <FileText className="h-3.5 w-3.5 shrink-0 text-subtle" />
              <span className="truncate font-medium text-foreground">{f.fileName}</span>
              <span className="truncate font-mono text-[11px] text-subtle">{f.path}</span>
            </button>
          ))}
        </div>
      )}

      {/* 悬浮软影大圆角输入卡片 */}
      <div className="fc-composer-card rounded-[18px] border border-border-strong/75 bg-surface transition-colors focus-within:border-subtle/60">
        {/* 多条划词引用片段卡片（「添加到对话」） */}
        {quotedSnippets.length > 0 && (
          <div className="mx-3 mt-2.5 space-y-1.5">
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
            <div className="max-h-36 space-y-1.5 overflow-y-auto">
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

        {/* 附件与引用标签 */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-4 pt-3 pb-1">
            {attachments.map((att, idx) => (
              <span
                key={`${att.path}-${idx}`}
                className="inline-flex items-center gap-1.5 rounded-full bg-surface-elevated px-2.5 py-1 text-xs text-foreground"
              >
                {att.type === "localImage" ? (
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
                  className="text-subtle hover:text-danger"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={2}
          value={text}
          disabled={disabled}
          onChange={(e) => handleChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onCompositionStart={() => setIsComposing(true)}
          onCompositionEnd={() => setIsComposing(false)}
          title="Enter 发送，Shift + Enter 换行"
          placeholder={(() => {
            const engine = profile?.agentKind === "agy" ? "AGY" : "Codex";
            const host =
              profile?.kind === "local"
                ? "Mac"
                : profile?.sshHost || profile?.name || "";
            const targetLabel = host ? `${engine} (${host})` : engine;
            if (disabled) return `请先连接 ${targetLabel} 环境...`;
            if (isRunning) return `${targetLabel} 执行中，按 Enter 追加指令…`;
            if (centered) return "有什么可以帮你？";
            return `向 ${targetLabel} 下达任务，@ 引用文件，/ 查看命令`;
          })()}
          className="block max-h-[220px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[var(--fc-font-size)] text-foreground placeholder:text-subtle outline-none disabled:opacity-50"
        />

        {/* 底部柔和工具与模型配置栏（无硬分隔线） */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={handlePickFile}
              disabled={disabled}
              className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-40"
              title="添加文件或图片附件"
            >
              <Paperclip className="h-3.5 w-3.5" />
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
              <AtSign className="h-3.5 w-3.5" />
            </button>
            {!centered && configBar}
          </div>

          <div className="flex items-center gap-1.5">
            {ctxPct !== null && (
              <span
                className="hidden rounded-full bg-surface-elevated px-2 py-0.5 font-mono text-[11px] text-subtle sm:inline"
                title={`当前上下文 ${formatNumberCompact(ctxUsed)} / ${formatNumberCompact(ctxWindow)}`}
              >
                {ctxPct}%
              </span>
            )}

            {isRunning && text.trim() && (
              <button
                type="button"
                onClick={() => void executeSend("queue")}
                className="inline-flex items-center gap-1 rounded-xl bg-surface-elevated px-2.5 py-1.5 text-xs text-foreground transition-colors hover:bg-surface-hover"
                title="加入排队，等待当前任务结束后发送"
              >
                <ListPlus className="h-3.5 w-3.5" />
                <span>排队</span>
              </button>
            )}

            {isRunning && (
              <button
                type="button"
                onClick={() => void onInterrupt()}
                className="inline-flex items-center gap-1 rounded-xl bg-danger px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
                title="停止当前执行中的任务"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>停止</span>
              </button>
            )}

            <button
              type="button"
              disabled={disabled || (!text.trim() && attachments.length === 0)}
              onClick={() => void executeSend("auto")}
              aria-label={isRunning ? "追加" : "发送"}
              className={`inline-flex h-8 items-center justify-center gap-1 rounded-full bg-accent text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover disabled:bg-surface-elevated disabled:text-subtle ${isRunning ? "px-3" : "w-8"}`}
              title={isRunning ? "向当前任务追加指令 (turn/steer)" : "发送消息 (Enter)"}
            >
              {isRunning ? (
                <>
                  <CornerDownLeft className="h-3.5 w-3.5" />
                  <span>追加</span>
                </>
              ) : (
                <ArrowUp className="size-[17px]" strokeWidth={2.2} />
              )}
            </button>
          </div>
        </div>
      </div>
      {centered && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-2">
          {onChooseProject ? (
            <label className="relative inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-lg px-1.5 py-1 text-muted hover:bg-surface-hover focus-within:ring-1 focus-within:ring-accent">
              {cwd ? <ProjectLabel cwd={cwd} showPath /> : <span className="text-[13px]">选择项目</span>}
              <ChevronDown className="size-3.5 shrink-0" />
              <select aria-label="选择工作目录" title={cwd || "选择项目"} value={cwd || ""}
                className="absolute inset-0 w-full cursor-pointer opacity-0"
                onChange={(e) => onChooseProject(e.target.value)}>
                {!cwd && <option value="" disabled>选择项目</option>}
                {[...new Set([...(cwd ? [cwd] : []), ...projectPaths])].map((path) =>
                  <option key={path} value={path}>{path}</option>)}
              </select>
            </label>
          ) : cwd && <ProjectLabel cwd={cwd} />}
          <div className="ml-auto min-w-0">{configBar}</div>
        </div>
      )}
    </div>
  );
};
