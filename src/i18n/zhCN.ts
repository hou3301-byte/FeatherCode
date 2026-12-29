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
  approvalPolicy: {
    default: "遵循 Codex 默认配置",
    "on-request": "按需请求审批 (on-request)",
    untrusted: "仅信任只读命令 (untrusted)",
    never: "自动放行 (never)",
  },
  sandboxMode: {
    default: "遵循 Codex 默认沙箱",
    "read-only": "只读沙箱 (read-only)",
    "workspace-write": "工作区可写 (workspace-write)",
    "danger-full-access": "完全访问 (danger-full-access)",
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
