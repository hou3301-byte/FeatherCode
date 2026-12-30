import { AgentIcon } from "@/components/AgentIcon";
import React, { useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Download,
  FileDiff,
  Folder,
  GitBranch,
  Minimize2,
  Plus,
  Plug,
  Search,
  Settings,
  Terminal,
  AppWindow,
} from "lucide-react";
import { deriveThreadTitle } from "@/i18n/zhCN";
import type { EnvProfile, RightPanelTab, ThreadSummary } from "@/types/codex";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profiles: EnvProfile[];
  threads: ThreadSummary[];
  onNewThread: () => void;
  onSelectThread: (id: string) => void;
  onSwitchEnv: (id: string) => void;
  onOpenRightTab: (tab: RightPanelTab) => void;
  onCompact: () => void;
  onExportThread: () => void;
  onOpenSettings: () => void;
  onNewWindow: () => void;
}

interface PaletteAction {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onOpenChange,
  profiles,
  threads,
  onNewThread,
  onSelectThread,
  onSwitchEnv,
  onOpenRightTab,
  onCompact,
  onExportThread,
  onOpenSettings,
  onNewWindow,
}) => {
  const [query, setQuery] = useState("");

  const actions = useMemo<PaletteAction[]>(() => {
    const base: PaletteAction[] = [
      {
        id: "new-thread",
        group: "快捷操作",
        label: "新建会话",
        hint: "⌘N",
        icon: <Plus className="h-3.5 w-3.5" />,
        run: onNewThread,
      },
      {
        id: "open-diff",
        group: "面板",
        label: "打开文件变更与 Diff 审查",
        hint: "⇧⌘D",
        icon: <FileDiff className="h-3.5 w-3.5" />,
        run: () => onOpenRightTab("diff"),
      },
      {
        id: "open-files",
        group: "面板",
        label: "打开工作区文件树",
        icon: <Folder className="h-3.5 w-3.5" />,
        run: () => onOpenRightTab("files"),
      },
      {
        id: "open-git",
        group: "面板",
        label: "查看 Git 分支与 Worktree",
        icon: <GitBranch className="h-3.5 w-3.5" />,
        run: () => onOpenRightTab("git"),
      },
      {
        id: "open-mcp",
        group: "面板",
        label: "查看 MCP 服务与 Skills",
        icon: <Plug className="h-3.5 w-3.5" />,
        run: () => onOpenRightTab("mcp"),
      },
      {
        id: "open-terminal",
        group: "面板",
        label: "打开内置受控终端",
        icon: <Terminal className="h-3.5 w-3.5" />,
        run: () => onOpenRightTab("terminal"),
      },
      {
        id: "compact",
        group: "会话",
        label: "压缩当前会话上下文 (/compact)",
        icon: <Minimize2 className="h-3.5 w-3.5" />,
        run: onCompact,
      },
      {
        id: "export",
        group: "会话",
        label: "导出当前会话为 Markdown",
        icon: <Download className="h-3.5 w-3.5" />,
        run: onExportThread,
      },
      {
        id: "new-window",
        group: "窗口",
        label: "打开新窗口",
        hint: "⇧⌘N",
        icon: <AppWindow className="h-3.5 w-3.5" />,
        run: onNewWindow,
      },
      {
        id: "settings",
        group: "系统",
        label: "打开偏好与环境设置",
        hint: "⌘,",
        icon: <Settings className="h-3.5 w-3.5" />,
        run: onOpenSettings,
      },
    ];

    for (const p of profiles) {
      base.push({
        id: `env-${p.id}`,
        group: "切换环境",
        label: `切换到：${p.name}`,
        hint: p.kind === "ssh" ? p.sshHost ?? "SSH" : "本地",
        icon: <AgentIcon kind={p.agentKind} className="size-4" />,
        run: () => onSwitchEnv(p.id),
      });
    }

    for (const t of threads.slice(0, 15)) {
      base.push({
        id: `thread-${t.id}`,
        group: "历史会话",
        label: deriveThreadTitle(t.name, t.preview),
        hint: t.cwd.split("/").pop(),
        icon: <Search className="h-3.5 w-3.5" />,
        run: () => onSelectThread(t.id),
      });
    }

    return base;
  }, [
    profiles,
    threads,
    onNewThread,
    onSelectThread,
    onSwitchEnv,
    onOpenRightTab,
    onCompact,
    onExportThread,
    onOpenSettings,
    onNewWindow,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions.slice(0, 20);
    return actions
      .filter(
        (a) =>
          a.label.toLowerCase().includes(q) ||
          a.group.toLowerCase().includes(q) ||
          (a.hint ?? "").toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [actions, query]);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(v) => {
        setQuery("");
        onOpenChange(v);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/35" />
        <Dialog.Content className="fc-popover-card fixed top-[18%] left-1/2 z-50 w-[560px] max-w-[92vw] -translate-x-1/2 overflow-hidden rounded-2xl border border-border bg-surface outline-none">
          <Dialog.Title className="sr-only">命令面板</Dialog.Title>
          <div className="flex items-center gap-2.5 border-b border-border/75 px-4 py-3">
            <Search className="h-4 w-4 text-subtle" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="输入命令、环境或搜索历史会话..."
              className="w-full bg-transparent text-sm text-foreground placeholder:text-subtle outline-none"
            />
          </div>
          <div className="max-h-80 overflow-y-auto p-2">
            {filtered.length === 0 ? (
              <div className="py-8 text-center text-xs text-subtle">未找到匹配项</div>
            ) : (
              filtered.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onOpenChange(false);
                    item.run();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-foreground transition-colors hover:bg-surface-hover"
                >
                  <span className="text-muted">{item.icon}</span>
                  <span className="text-[10.5px] text-subtle">[{item.group}]</span>
                  <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                  {item.hint && (
                    <span className="shrink-0 font-mono text-[11px] text-subtle">{item.hint}</span>
                  )}
                </button>
              ))
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
