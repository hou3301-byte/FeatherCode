export const zhCN = {
  appName: "FeatherCode",
  tagline: "轻量级个人 Codex 桌面工作台",
  connection: {
    disconnected: "未连接",
    connecting: "正在连接...",
    connected: "已连接",
    error: "连接异常",
  },
  disconnectReason: {
    clientClosed: "已主动断开连接",
    sshChannelDropped: "SSH 通道已断开",
    appServerExited: "Codex App Server 进程已退出",
    spawnFailed: "无法启动 Codex App Server",
    transportIoError: "传输通道发生读写中断",
  },
  turnStatus: {
    idle: "空闲",
    inProgress: "正在执行",
    waitingApproval: "等待审批",
    waitingInput: "等待用户输入",
    completed: "已完成",
    interrupted: "已停止",
    failed: "执行失败",
    disconnected: "连接中断",
  },
  permissions: {
    ask: {
      label: "请求确认",
      codex: "只读沙箱，修改文件或联网需申请权限",
      agy: "使用 AGY 默认审批，按提示确认操作",
    },
    auto: {
      label: "自动模式",
      codex: "允许工作区内写入，超出范围时申请权限",
      agy: "自动接受编辑，其他操作由 AGY 请求确认",
    },
    full: {
      label: "完全访问",
      codex: "关闭沙箱和审批，可访问项目外的文件及网络",
      agy: "自动允许工具请求，仅用于可信任务",
    },
  },
  slashCommands: [
    {
      command: "/compact",
      label: "压缩上下文",
      description: "调用官方 thread/compact/start 压缩当前会话上下文",
      action: "compact" as const,
    },
    {
      command: "/new",
      label: "新建会话",
      description: "在当前项目目录开启全新对话",
      action: "newThread" as const,
    },
    {
      command: "/diff",
      label: "打开代码审查",
      description: "展开右侧文件变更与 Diff 审查面板",
      action: "openDiff" as const,
    },
    {
      command: "/mcp",
      label: "查看 MCP 服务",
      description: "查看当前环境已加载的 MCP 服务与工具列表",
      action: "openMcp" as const,
    },
    {
      command: "/status",
      label: "查看额度与上下文",
      description: "打开上下文 Token 占用与账号额度详情",
      action: "openContext" as const,
    },
    {
      command: "/export",
      label: "导出当前会话",
      description: "将当前对话导出为 Markdown 文件",
      action: "exportThread" as const,
    },
  ],
};

export function formatRelativeTime(unixSeconds: number): string {
  const now = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, now - unixSeconds);
  if (diff < 60) return "刚刚";
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} 天前`;
  const d = new Date(unixSeconds * 1000);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export interface FormattedMessageTime {
  short: string;
  full: string;
  iso: string;
}

const MIN_PLAUSIBLE_EPOCH_MS = Date.UTC(2020, 0, 1);
const MAX_PLAUSIBLE_EPOCH_MS = Date.UTC(2100, 0, 1);

export function normalizeEpochMs(ts: number | string | null | undefined): number | null {
  if (ts == null) return null;
  let ms: number;
  if (typeof ts === "number") {
    if (!Number.isFinite(ts) || ts <= 0) return null;
    ms = ts >= 1e12 ? ts : ts * 1000;
  } else {
    const trimmed = ts.trim();
    if (!trimmed) return null;
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      ms = numeric >= 1e12 ? numeric : numeric * 1000;
    } else {
      const parsed = Date.parse(trimmed);
      if (Number.isNaN(parsed)) return null;
      ms = parsed;
    }
  }
  return ms >= MIN_PLAUSIBLE_EPOCH_MS && ms <= MAX_PLAUSIBLE_EPOCH_MS ? Math.round(ms) : null;
}

const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** 从 Codex 生成的 UUIDv7 Turn ID 解析毫秒时间戳（旧历史缺失 startedAt 时的回退） */
export function uuidv7TimestampMs(id: string | null | undefined): number | null {
  if (!id || !UUID_V7_RE.test(id)) return null;
  const hex = id.slice(0, 8) + id.slice(9, 13);
  const ms = Number.parseInt(hex, 16);
  return normalizeEpochMs(ms);
}

export function resolveTurnTimestamps(turn: {
  id?: string | null;
  startedAt?: number | null;
  completedAt?: number | null;
  durationMs?: number | null;
}): { startedAtMs: number | null; completedAtMs: number | null } {
  const startedAtMs = normalizeEpochMs(turn.startedAt) ?? uuidv7TimestampMs(turn.id);
  const explicitCompleted = normalizeEpochMs(turn.completedAt);
  const derivedCompleted =
    startedAtMs != null && typeof turn.durationMs === "number" && Number.isFinite(turn.durationMs) && turn.durationMs >= 0
      ? normalizeEpochMs(startedAtMs + turn.durationMs)
      : null;
  return {
    startedAtMs,
    completedAtMs: explicitCompleted ?? derivedCompleted,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * 参考 Alma 的消息时间展示逻辑：
 * - 当天仅显示 `HH:mm`
 * - 同年跨日显示 `MM-DD HH:mm`
 * - 跨年显示 `YYYY-MM-DD HH:mm`
 * - 悬停提示始终显示完整日期与秒数 `YYYY-MM-DD HH:mm:ss`
 */
export function formatMessageTime(
  ts: number | string | null | undefined,
  nowMs = Date.now(),
): FormattedMessageTime | null {
  const ms = normalizeEpochMs(ts);
  if (ms == null) return null;
  const d = new Date(ms);
  const now = new Date(nowMs);
  const year = d.getFullYear();
  const month = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const full = `${year}-${month}-${day} ${hhmm}:${pad2(d.getSeconds())}`;

  const sameYear = year === now.getFullYear();
  const sameDay = sameYear && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  const short = sameDay ? hhmm : sameYear ? `${month}-${day} ${hhmm}` : `${year}-${month}-${day} ${hhmm}`;
  return { short, full, iso: d.toISOString() };
}

export function formatResetTime(unixSeconds: number | null | undefined): string {
  if (!unixSeconds) return "未知";
  const now = Math.floor(Date.now() / 1000);
  const diff = unixSeconds - now;
  if (diff <= 0) return "即将重置";
  const hours = Math.floor(diff / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return `${days} 天 ${remHours} 小时后`;
  }
  if (hours > 0) return `${hours} 小时 ${mins} 分钟后`;
  return `${mins} 分钟后`;
}

export function formatNumberCompact(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "--";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function deriveThreadTitle(name: string | null | undefined, preview: string | null | undefined): string {
  if (name && name.trim()) return name.trim();
  if (preview && preview.trim()) {
    const firstLine = preview
      .trim()
      .split(/\r?\n/)
      .map((l) => l.replace(/^#+\s*/, "").trim())
      .find((l) => l.length > 0);
    if (firstLine) {
      return firstLine.length > 42 ? `${firstLine.slice(0, 42)}…` : firstLine;
    }
  }
  return "未命名会话";
}
