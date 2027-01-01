import { DesktopOverview } from "@/features/overview/DesktopOverview";
import { AgentIcon } from "@/components/AgentIcon";
import React from "react";
import { Command, Plus, Settings } from "lucide-react";
import type { EnvRuntimeState } from "@/stores/eventReducer";
import type { EnvProfile, ThreadLocalMeta } from "@/types/codex";

interface AgentRailProps {
  profiles: EnvProfile[];
  activeEnvId: string | null;
  allEnvStates: Record<string, EnvRuntimeState>;
  threadMetaByEnv: Record<string, Record<string, ThreadLocalMeta>>;
  onSwitchEnv: (envId: string) => void;
  onOpenSettings: () => void;
  onOpenCommandPalette: () => void;
}

/**
 * 提取轨道图标下方 3~4 字符的简洁主机短标（如 orb / Mac）
 */
function shortHostBadge(profile: EnvProfile): string {
  if (profile.kind === "local") return "Mac";
  const host = (profile.sshHost || profile.name || "SSH").trim();
  const firstPart = host.split(/[-_.]/)[0] || host;
  return firstPart.slice(0, 4);
}

export const AgentRail: React.FC<AgentRailProps> = ({
  profiles,
  activeEnvId,
  allEnvStates,
  threadMetaByEnv,
  onSwitchEnv,
  onOpenSettings,
  onOpenCommandPalette,
}) => {
  return (
    <nav
      aria-label="Agent 与运行环境切换轨道"
      className="flex h-full w-[58px] shrink-0 flex-col items-center bg-sidebar select-none"
    >
      {/* macOS Overlay 红绿灯拖拽安全区（顶部不画竖线，彻底避免压住红黄绿系统按钮） */}
      <div data-tauri-drag-region className="h-12 w-full shrink-0" />

      {/* 红绿灯下方再启用右侧细分隔线，与左侧项目栏内容区自然对齐 */}
      <div className="flex min-h-0 w-full flex-1 flex-col items-center border-r border-border/75">
        <DesktopOverview/>
        {/* Agent 环境图标列表（单击 1 次直达，支持 ⌘1~⌘9 瞬切） */}
        <div className="fc-agents relative flex w-full flex-1 flex-col items-center gap-2 overflow-y-auto px-1.5 py-1.5">
        {profiles.some((p) => p.id === activeEnvId) && (
          <span aria-hidden="true" data-active-indicator="true" className="fc-active-agent pointer-events-none absolute top-1.5 size-11 rounded-xl bg-surface shadow-xs"
            style={{ transform: `translateY(${profiles.findIndex((p) => p.id === activeEnvId) * 3.25}rem)` }}>
            <span className="absolute top-3 -left-0.5 h-5 w-[3px] rounded-full bg-accent" />
          </span>
        )}
        {profiles.map((p, idx) => {
          const isActive = p.id === activeEnvId;
          const isAgy = p.agentKind === "agy";
          const st = allEnvStates[p.id];
          const conn = st?.connectionState ?? "disconnected";
          const isConnected = conn === "connected";
          const isConnecting = conn === "connecting";
          const isError = conn === "error";
          const pendingCount = st?.pendingRequests.length ?? 0;
          const isRunning =
            st?.threads.some((t) => {
              const ts = typeof t.status === "string" ? t.status : t.status?.type;
              return ts === "active";
            }) ?? false;
          const hasUnread =
            !isActive &&
            Object.values(threadMetaByEnv[p.id] ?? {}).some((m) => m.unreadCompleted);

          const engineLabel = p.agentKind === "acp" ? "ACP" : isAgy ? "AGY" : "Codex";
          const hostBadge = shortHostBadge(p);
          const shortcutHint = idx < 9 ? ` · ⌘${idx + 1}` : "";
          const statusDesc =
            pendingCount > 0
              ? `等待审批 (${pendingCount})`
              : isRunning
                ? "任务执行中"
                : isConnected
                  ? "已连接"
                  : isConnecting
                    ? "连接中..."
                    : isError
                      ? "连接异常"
                      : "未连接";

          return (
            <div key={p.id} className="relative flex w-full items-center justify-center">
              <button
                type="button"
                aria-pressed={isActive}
                onClick={() => onSwitchEnv(p.id)}
                title={`${p.options?.work?"工作 · ":""}${engineLabel} · ${p.name}（${statusDesc}）${shortcutHint}`}
                className={`group relative flex h-11 w-11 flex-col items-center justify-center gap-0.5 rounded-xl transition-all ${
                  isActive
                    ? "text-foreground ring-1 ring-border"
                    : "text-muted hover:bg-surface/75 hover:text-foreground"
                }`}
              >
                {p.options?.work && <span aria-label="工作账号" className="absolute top-1 left-1 size-2 rounded-full bg-orange-500" />}
                <AgentIcon
                  kind={p.agentKind}
                  className={`size-[20px] shrink-0 ${isAgy ? "text-agy" : "text-codex"}`}
                />

                <span
                  className={`max-w-[38px] truncate text-[10px] leading-none font-medium tracking-tight ${
                    isActive ? "text-foreground" : "text-subtle group-hover:text-foreground/80"
                  }`}
                >
                  {hostBadge}
                </span>

                {/* 右上角：待审批数字角标 或 后台完成未读点 */}
                {pendingCount > 0 ? (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 font-mono text-[9px] font-bold text-white shadow-xs">
                    {pendingCount}
                  </span>
                ) : hasUnread ? (
                  <span className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full bg-success ring-2 ring-sidebar" />
                ) : null}

                {/* 右下角：连接健康与运行中呼吸状态点（不给非选中图标套大外框） */}
                <span className="pointer-events-none absolute right-1 bottom-1 flex h-2 w-2 items-center justify-center">
                  {isRunning && (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-55" />
                  )}
                  <span
                    className={`relative h-1.5 w-1.5 rounded-full ring-1 ring-sidebar ${
                      isRunning
                        ? "bg-accent"
                        : isConnected
                          ? "bg-success"
                          : isConnecting
                            ? "bg-warning animate-pulse"
                            : isError
                              ? "bg-danger"
                              : "bg-border-strong"
                    }`}
                  />
                </span>
              </button>
            </div>
          );
        })}

        {/* 添加新 Agent / SSH 环境 */}
        <button
          type="button"
          onClick={onOpenSettings}
          title="添加或管理 Agent 与 SSH 环境"
          className="mt-1 flex h-9 w-9 items-center justify-center rounded-lg text-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

        {/* 底部唯一命令面板与设置入口（折叠项目栏后也常驻可达） */}
        <div className="flex w-full flex-col items-center gap-1 border-t border-border/60 py-2">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            title="打开命令面板 (⌘K)"
            className="flex h-8 w-9 items-center justify-center rounded-xl text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
          >
            <Command className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            title="设置与环境管理 (⌘,)"
            className="flex h-8 w-9 items-center justify-center rounded-xl text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>
    </nav>
  );
};
