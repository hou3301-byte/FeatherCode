export type EnvKind = "local" | "ssh";
export type AgentKind = "codex" | "agy" | "acp";
export interface EnvironmentOptions {
  codexHome?: string | null;
  acpArgs?: string[];
  persistent?: boolean;
  desktopOnly?: boolean;
  lanOnly?: boolean;
  work?: boolean;
  mutedProjects?: string[];
  push?: boolean;
}

export interface EnvProfile {
  id: string;
  name: string;
  kind: EnvKind;
  agentKind: AgentKind;
  sshHost: string | null;
  sshUser: string | null;
  sshPort: number | null;
  codexPath: string | null;
  defaultCwd: string | null;
  options?: EnvironmentOptions;
  useDaemonProxy: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SshHostEntry {
  alias: string;
  hostName: string | null;
  user: string | null;
  port: number | null;
}

export interface EnvironmentProbeResult {
  ok: boolean;
  codexPath: string | null;
  codexVersion: string | null;
  supportsAppServer: boolean;
  supportsDaemon: boolean;
  remoteOs: string | null;
  remoteHostname: string | null;
  remoteHome: string | null;
  message: string;
  diagnosticDetail: string | null;
}

export interface ServerCapabilities {
  codexVersion: string | null;
  userAgent: string | null;
  codexHome: string | null;
  platformFamily: string | null;
  platformOs: string | null;
  supportsRateLimits: boolean;
  supportsModels: boolean;
  supportsThreads: boolean;
  supportsThreadFork?: boolean;
  supportsMcp: boolean;
  supportsSkills: boolean;
  supportsFs: boolean;
  supportsCommandExec: boolean;
  supportsFuzzySearch: boolean;
  supportsDaemonProxy: boolean;
}

export interface AccountInfo {
  type?: string;
  emailMasked?: string;
  planType?: string;
  workspaceName?: string;
}

export interface AccountPayload {
  account?: AccountInfo | null;
  userId?: string | null;
  requiresOpenaiAuth?: boolean;
}

export interface RateLimitWindow {
  usedPercent: number;
  windowDurationMins: number | null;
  resetsAt: number | null;
}

export interface RateLimitSnapshot {
  limitId: string | null;
  limitName: string | null;
  normalModelSlug?: string | null;
  primary: RateLimitWindow | null;
  secondary: RateLimitWindow | null;
  credits?: {
    hasCredits: boolean;
    unlimited: boolean;
    balance: string | null;
  } | null;
  planType?: string | null;
}

export interface RateLimitsPayload {
  ordinaryUsageAllowed?: boolean | null;
  rateLimits?: RateLimitSnapshot | null;
  rateLimitsByLimitId?: Record<string, RateLimitSnapshot | undefined> | null;
  accountId?: string | null;
}

export interface ReasoningEffortOption {
  reasoningEffort: string;
  description: string;
}

export interface ServiceTierOption {
  id: string;
  name: string;
  description?: string;
}

export interface CodexModel {
  id: string;
  model: string;
  displayName: string;
  description?: string;
  hidden?: boolean;
  isDefault?: boolean;
  supportedReasoningEfforts?: ReasoningEffortOption[];
  defaultReasoningEffort?: string;
  serviceTiers?: ServiceTierOption[];
  additionalSpeedTiers?: string[];
  inputModalities?: string[];
}

export type ConnectionState = "disconnected" | "connecting" | "connected" | "error";

export interface TransportExitEvent {
  reason: "clientClosed" | "sshChannelDropped" | "appServerExited" | "spawnFailed" | "transportIoError";
  exitCode: number | null;
  detail: string;
  taskMayContinueRemotely: boolean;
}

export interface EnvConnectionSnapshot {
  envId: string;
  state: ConnectionState;
  agentKind?: AgentKind;
  resolvedCodexPath: string | null;
  capabilities: ServerCapabilities;
  account: AccountPayload | null;
  rateLimits: RateLimitsPayload | null;
  models: CodexModel[];
  config: { config?: Record<string, unknown> } | null;
  lastError: string | null;
}

export interface WorkspaceProject {
  id: string;
  envId: string;
  path: string;
  name: string;
  pinned: boolean;
  lastOpenedAt: number;
}

export interface ComposerAttachment {
  type: "image" | "localImage" | "mention" | "skill";
  path: string;
  name?: string;
  dataUrl?: string;
  mimeType?: string;
  sizeBytes?: number;
}

export interface ThreadLocalMeta {
  envId: string;
  threadId: string;
  pinned: boolean;
  unreadCompleted: boolean;
  draft: string;
  customLabel: string | null;
  updatedAt: number;
}

export interface CommandAction {
  type: "read" | "listFiles" | "search" | "unknown";
  command: string;
  name?: string;
  path?: string | null;
  query?: string | null;
}

export interface FileUpdateChange {
  path: string;
  kind: { type: "add" } | { type: "delete" } | { type: "update"; move_path?: string | null };
  diff: string;
}

export interface ThreadItem {
  id: string;
  type: string;
  startedAtMs?: number | null;
  completedAtMs?: number | null;
  // userMessage
  content?: Array<{
    type: string;
    text?: string;
    path?: string;
    url?: string;
    name?: string;
  }>;
  // agentMessage / plan
  text?: string;
  phase?: string | null;
  // reasoning
  summary?: string[];
  // commandExecution
  command?: string;
  toolSummary?: string | null;
  cwd?: string;
  status?: string;
  commandActions?: CommandAction[];
  aggregatedOutput?: string | null;
  backgroundTask?: {
    taskId?: string | null;
    logPath?: string | null;
    running?: boolean;
  } | null;
  exitCode?: number | null;
  durationMs?: number | null;
  // fileChange
  changes?: FileUpdateChange[];
  // mcpToolCall
  server?: string;
  tool?: string;
  arguments?: unknown;
  result?: unknown;
  error?: unknown;
  // subAgent / collab
  agentPath?: string;
  agentThreadId?: string;
  logPath?: string | null;
  receiverThreadIds?: string[];
  agentsStates?: Record<string, unknown>;
  kind?: string;
  model?: string | null;
  prompt?: string | null;
  // generic fallback
  [key: string]: unknown;
}

export interface TurnPlanStep {
  step: string;
  status: "pending" | "inProgress" | "completed" | string;
}

export interface TokenUsageBreakdown {
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens?: number;
  outputTokens: number;
  reasoningOutputTokens?: number;
}

export interface ThreadTokenUsage {
  total: TokenUsageBreakdown;
  last: TokenUsageBreakdown;
  modelContextWindow: number | null;
}

export interface TurnRecord {
  id: string;
  items: ThreadItem[];
  status: "inProgress" | "completed" | "interrupted" | "failed" | string;
  error?: { message?: string } | null;
  startedAt?: number | null;
  completedAt?: number | null;
  durationMs?: number | null;
  // 本轮追踪的 Diff 和计划
  turnDiff?: string;
  plan?: { explanation: string | null; steps: TurnPlanStep[] } | null;
}

export interface ThreadSummary {
  id: string;
  forkedFromId?: string | null;
  preview: string;
  name: string | null;
  cwd: string;
  model: string | null;
  reasoningEffort: string | null;
  createdAt: number;
  updatedAt: number;
  status: { type: string; activeFlags?: string[] } | string;
  archived?: boolean;
  gitInfo?: { branch?: string | null } | null;
  turns?: TurnRecord[];
}

export interface PendingServerRequest {
  id: string; // serialized key
  rawId: unknown;
  envId: string;
  method: string;
  threadId?: string;
  turnId?: string;
  itemId?: string;
  params: Record<string, unknown>;
  receivedAt: number;
}

export interface GitFileStatus {
  path: string;
  indexStatus: string;
  worktreeStatus: string;
  statusLabel: string;
}

export interface GitWorktreeInfo {
  path: string;
  head: string;
  branch: string | null;
}

export interface GitWorkspaceSnapshot {
  isGitRepo: boolean;
  branch: string | null;
  branches: string[];
  worktrees: GitWorktreeInfo[];
  files: GitFileStatus[];
  unifiedDiff: string;
}

export interface McpServerStatusItem {
  name: string;
  authStatus: string;
  tools: Record<string, { name?: string; description?: string }>;
  resources?: unknown[];
}

export interface SkillMetadataItem {
  name: string;
  description?: string;
  path?: string;
  enabled?: boolean;
}

export interface DiagnosticEntry {
  timestamp: string;
  level: string;
  category: string;
  envId: string | null;
  message: string;
}

export type AppEvent =
  | {
      kind: "connectionStateChanged";
      envId: string;
      state: ConnectionState;
      detail: string | null;
      exitEvent: TransportExitEvent | null;
    }
  | {
      kind: "notification";
      envId: string;
      method: string;
      params: Record<string, unknown>;
    }
  | {
      kind: "serverRequest";
      envId: string;
      requestId: unknown;
      method: string;
      params: Record<string, unknown>;
    }
  | {
      kind: "unknownProtocolEvent";
      envId: string;
      method: string;
    }
  | {
      kind: "terminalOutput";
      envId: string;
      sessionId: string;
      data: string;
    }
  | {
      kind: "terminalExited";
      envId: string;
      sessionId: string;
    };

export type RightPanelTab = "sidechat" | "diff" | "files" | "git" | "context" | "mcp" | "terminal";
export type ThemeMode = "system" | "light" | "dark";
export type ContentWidthMode = "comfortable" | "wide" | "full";
export type ApprovalPolicyOption = "default" | "untrusted" | "on-request" | "never";
export type SandboxModeOption = "default" | "read-only" | "workspace-write" | "danger-full-access";

export interface AppUiPreferences {
  titleModels?: Partial<Record<"codex" | "agy", boolean>>;
  theme: ThemeMode;
  fontSize: number;
  codeFontFamily: string;
  contentWidth?: ContentWidthMode;
  leftSidebarWidth: number;
  leftSidebarOpen: boolean;
  rightSidebarWidth: number;
  rightSidebarOpen: boolean;
  lastEnvId: string | null;
  lastProjectPathByEnv: Record<string, string>;
  desktopNotifications: boolean;
}

export interface CompanionConfig {
  lanIp?: string;
  lanKey?: string;
  enabled: boolean;
  port: number;
  accessToken: string;
  publicUrl: string | null;
  tunnelEnabled: boolean;
  tunnelSshHost: string | null;
  tunnelRemotePort: number;
  preventSleep: boolean;
  relayEnabled: boolean;
  relayUrl: string;
  relayRoomId: string;
  relayE2eeKey: string;
}

export interface CompanionConfigPatch {
  lanIp?: string;
  enabled?: boolean;
  port?: number;
  publicUrl?: string;
  tunnelEnabled?: boolean;
  tunnelSshHost?: string;
  tunnelRemotePort?: number;
  preventSleep?: boolean;
  relayEnabled?: boolean;
  relayUrl?: string;
}

export interface CompanionStatus {
  running: boolean;
  listenAddr: string | null;
  activeSessions: number;
  activeWsClients: number;
  tunnelState: "stopped" | "connecting" | "connected" | "error" | string;
  tunnelDetail: string | null;
  relayState: "stopped" | "connecting" | "connected" | "error" | string;
  relayDetail: string | null;
  preventSleepActive: boolean;
  lastError: string | null;
  config: CompanionConfig;
}
