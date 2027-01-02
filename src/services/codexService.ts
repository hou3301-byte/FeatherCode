import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AgentKind,
  AppEvent,
  CompanionConfigPatch,
  CompanionStatus,
  DiagnosticEntry,
  EnvConnectionSnapshot,
  EnvKind,
  EnvProfile,
  EnvironmentProbeResult,
  GitWorkspaceSnapshot,
  SshHostEntry,
  ThreadLocalMeta,
  ThreadSummary,
  WorkspaceProject,
} from "@/types/codex";

export const isTauriRuntime = (): boolean => {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
};

export async function subscribeAppEvents(handler: (event: AppEvent) => void): Promise<void> {
  if (!isTauriRuntime()) return;
  const channel = new Channel<AppEvent>();
  channel.onmessage = handler;
  await invoke("register_event_channel", { onEvent: channel });
}

export const codexService = {
  listSshHosts: () => invoke<SshHostEntry[]>("list_ssh_hosts"),
  listEnvProfiles: () => invoke<EnvProfile[]>("list_env_profiles"),
  saveEnvProfile: (input: {
    id?: string;
    name: string;
    kind: EnvKind;
    agentKind?: AgentKind;
    sshHost?: string | null;
    sshUser?: string | null;
    sshPort?: number | null;
    codexPath?: string | null;
    defaultCwd?: string | null;
    options?: EnvProfile["options"];
    useDaemonProxy?: boolean;
  }) => invoke<EnvProfile>("save_env_profile", { input }),
  deleteEnvProfile: (envId: string) => invoke<void>("delete_env_profile", { envId }),
  probeEnvProfile: (envId: string) => invoke<EnvironmentProbeResult>("probe_env_profile", { envId }),
  connectEnv: (envId: string) => invoke<EnvConnectionSnapshot>("connect_env", { envId }),
  disconnectEnv: (envId: string) => invoke<void>("disconnect_env", { envId }),
  getEnvSnapshot: (envId: string) => invoke<EnvConnectionSnapshot | null>("get_env_snapshot", { envId }),

  refreshRateLimits: (envId: string) => invoke<Record<string, unknown>>("refresh_rate_limits", { envId }),
  listModels: (envId: string) => invoke<{ data?: unknown[] }>("list_models", { envId }),
  listMcpServers: (envId: string) => invoke<{ data?: unknown[] }>("list_mcp_servers", { envId }),
  listSkills: (envId: string, cwd?: string) => invoke<{ data?: unknown[] }>("list_skills", { envId, cwd }),
  readCodexConfig: (envId: string) => invoke<Record<string, unknown>>("read_codex_config", { envId }),

  listThreads: (params: {
    envId: string;
    cwd?: string | null;
    searchTerm?: string | null;
    archived?: boolean | null;
    cursor?: string | null;
    limit?: number;
  }) => invoke<{ data?: unknown[]; nextCursor?: string | null }>("list_threads", params),

  readThread: (envId: string, threadId: string, includeTurns = true) =>
    invoke<{ thread?: unknown }>("read_thread", { envId, threadId, includeTurns }),

  moveThreadProject: (envId: string, threadId: string, cwd: string) =>
    invoke<void>("move_thread_project", { envId, threadId, cwd }),

  startThread: (input: {
    envId: string;
    cwd?: string | null;
    model?: string | null;
    serviceTier?: string | null;
    approvalPolicy?: unknown;
    sandbox?: string | null;
  }) => invoke<{ thread?: unknown }>("start_thread", { input }),

  resumeThread: (input: {
    envId: string;
    threadId: string;
    cwd?: string | null;
    model?: string | null;
    serviceTier?: string | null;
    approvalPolicy?: unknown;
    sandbox?: string | null;
  }) => invoke<{ thread?: unknown }>("resume_thread", { input }),

  forkThread: ({ lastTurnId, ...input }: {
    lastTurnId?: string;
    envId: string;
    threadId: string;
    cwd?: string | null;
    model?: string | null;
    serviceTier?: string | null;
    approvalPolicy?: unknown;
    sandbox?: string | null;
  }) => invoke<{ thread?: ThreadSummary }>("fork_thread", { input, lastTurnId: lastTurnId ?? null }),

  summarizeTitle: (envId: string, model: string, effort: string, text: string) =>
    invoke<string>("summarize_title", { envId, model, effort, text }),

  renameThread: (envId: string, threadId: string, name: string) =>
    invoke<unknown>("rename_thread", { envId, threadId, name }),

  archiveThread: (envId: string, threadId: string, archived: boolean) =>
    invoke<unknown>("archive_thread", { envId, threadId, archived }),

  compactThread: (envId: string, threadId: string) =>
    invoke<unknown>("compact_thread", { envId, threadId }),

  startTurn: (input: {
    envId: string;
    threadId: string;
    input: unknown[];
    cwd?: string | null;
    model?: string | null;
    effort?: string | null;
    serviceTier?: string | null;
    approvalPolicy?: unknown;
    sandboxPolicy?: unknown;
  }) => invoke<{ turn?: unknown }>("start_turn", { input }),

  steerTurn: (envId: string, threadId: string, expectedTurnId: string, input: unknown[]) =>
    invoke<{ turnId?: string; steered?: boolean }>("steer_turn", {
      envId,
      threadId,
      expectedTurnId,
      input,
    }),

  listQueuedMessages: () =>
    invoke<
      Record<string, Array<{ id: string; text: string; imageCount: number; createdAt: number }>>
    >("list_queued_messages"),

  enqueueTurnMessage: (payload: {
    envId: string;
    threadId: string;
    text: string;
    input: unknown[];
    imageCount: number;
    cwd?: string | null;
    model?: string | null;
    effort?: string | null;
    serviceTier?: string | null;
    approvalPolicy?: unknown;
    sandboxPolicy?: unknown;
  }) =>
    invoke<Array<{ id: string; text: string; imageCount: number; createdAt: number }>>(
      "enqueue_turn_message",
      { payload }
    ),

  removeQueuedMessage: (envId: string, threadId: string, itemId: string) =>
    invoke<Array<{ id: string; text: string; imageCount: number; createdAt: number }>>(
      "remove_queued_message",
      { envId, threadId, itemId }
    ),

  sendQueuedMessageNow: (envId: string, threadId: string, itemId: string, interrupt: boolean) =>
    invoke<{ ok?: boolean; interrupting?: boolean; sent?: boolean }>("send_queued_message_now", {
      envId,
      threadId,
      itemId,
      interrupt,
    }),

  interruptTurn: (envId: string, threadId: string, turnId: string) =>
    invoke<unknown>("interrupt_turn", { envId, threadId, turnId }),

  respondApproval: (envId: string, requestId: unknown, response: unknown) =>
    invoke<void>("respond_approval", { envId, requestId, response }),

  beginWebHandoff: (id: string, browser: "chrome" | "edge", prompt: string, report: (state: "claimed" | "filled") => void) => {
    const progress = new Channel<"claimed" | "filled">();
    progress.onmessage = report;
    return invoke<{text: string; direct: boolean}>("web_handoff", { id, browser, prompt, progress });
  },
  cancelWebHandoff: (id: string) => invoke<void>("cancel_web_handoff", { id }),
  installWebExtension: (browser: "chrome" | "edge") => invoke<void>("reveal_web_extension", { browser }),
  workflowOutput: (envId: string, cwd: string, path: string) =>
    invoke<string>("workflow_output", {envId, cwd, path}),

  workspaceReadDir: (envId: string, workspaceRoot: string, targetPath: string) =>
    invoke<{ entries?: Array<{ fileName: string; isDirectory: boolean; isFile: boolean }> }>(
      "workspace_read_dir",
      { envId, workspaceRoot, targetPath }
    ),

  workspaceReadFile: (
    envId: string,
    workspaceRoot: string,
    targetPath: string,
    sessionId?: string | null
  ) =>
    invoke<{
      path: string;
      fileKind?: "text" | "image" | "pdf" | "binary" | "directory";
      mimeType?: string;
      content: string;
      dataBase64?: string | null;
      entries?: Array<{ name: string; path: string; isDirectory: boolean }>;
      truncated: boolean;
      sizeBytes: number;
    }>("workspace_read_file", {
      envId,
      workspaceRoot,
      targetPath,
      sessionId: sessionId ?? null,
    }),

  openFileInSystem: (envId: string, workspaceRoot: string, targetPath: string) =>
    invoke<string>("open_file_in_system", { envId, workspaceRoot, targetPath }),

  tailTaskLog: (envId: string, logPath: string, maxBytes = 16_384) =>
    invoke<{
      path: string;
      content: string;
      totalBytes: number;
      truncated: boolean;
      modifiedAtMs: number | null;
      exists: boolean;
    }>("tail_task_log", { envId, logPath, maxBytes }),

  inspectSubagent: (
    envId: string,
    params: {
      parentThreadId?: string | null;
      subagentId?: string | null;
      logPath?: string | null;
      subagentIndex?: number;
      roleHint?: string | null;
    }
  ) =>
    invoke<{
      found: boolean;
      conversationId?: string | null;
      logPath?: string | null;
      role?: string | null;
      agentType?: string | null;
      model?: string | null;
      prompt?: string | null;
      status?: "running" | "completed" | "failed" | string;
      stepCount?: number;
      toolCallCount?: number;
      currentAction?: string | null;
      latestThinking?: string | null;
      latestOutput?: string | null;
      updatedAtMs?: number | null;
      recentEvents?: Array<{
        kind: "thinking" | "tool" | "message" | string;
        title: string;
        detail?: string;
        time?: string;
      }>;
    }>("inspect_subagent", {
      envId,
      parentThreadId: params.parentThreadId ?? null,
      subagentId: params.subagentId ?? null,
      logPath: params.logPath ?? null,
      subagentIndex: params.subagentIndex ?? 0,
      roleHint: params.roleHint ?? null,
    }),

  revealInFinder: (envId: string, workspaceRoot: string, targetPath: string) =>
    invoke<string>("reveal_in_finder", { envId, workspaceRoot, targetPath }),

  registerHtmlPreview: (html: string) =>
    invoke<string>("register_html_preview", { html }),

  readLocalImageAttachment: (filePath: string) =>
    invoke<{
      path: string;
      name: string;
      mimeType: string;
      sizeBytes: number;
      dataUrl: string;
    }>("read_local_image_attachment", { filePath }),

  workspaceFuzzySearch: (envId: string, workspaceRoot: string, query: string) =>
    invoke<{ files?: Array<{ root: string; path: string; file_name: string; score: number }> }>(
      "workspace_fuzzy_search",
      { envId, workspaceRoot, query }
    ),

  gitInspectWorkspace: (envId: string, cwd: string) =>
    invoke<GitWorkspaceSnapshot>("git_inspect_workspace", { envId, cwd }),

  gitFileDiff: (envId: string, cwd: string, relPath: string, ignoreWhitespace: boolean) =>
    invoke<string>("git_file_diff", { envId, cwd, relPath, ignoreWhitespace }),

  terminalExecCommand: (envId: string, cwd: string, command: string[]) =>
    invoke<{ exitCode: number; stdout: string; stderr: string }>("terminal_exec_command", {
      envId,
      cwd,
      command,
    }),

  listProjects: (envId: string) => invoke<WorkspaceProject[]>("list_projects", { envId }),
  saveProject: (envId: string, path: string, name?: string, pinned?: boolean) =>
    invoke<WorkspaceProject>("save_project", { envId, path, name, pinned }),
  deleteProject: (envId: string, path: string) => invoke<void>("delete_project", { envId, path }),

  listThreadMeta: (envId: string) => invoke<ThreadLocalMeta[]>("list_thread_meta", { envId }),
  saveThreadMeta: (meta: ThreadLocalMeta) => invoke<void>("save_thread_meta", { meta }),

  getPreference: (key: string) => invoke<string | null>("get_preference", { key }),
  setPreference: (key: string, value: string) => invoke<void>("set_preference", { key, value }),

  listDiagnostics: (limit = 200) => invoke<DiagnosticEntry[]>("list_diagnostics", { limit }),
  clearDiagnostics: () => invoke<void>("clear_diagnostics"),
  exportMarkdownFile: (filePath: string, content: string) =>
    invoke<void>("export_markdown_file", { filePath, content }),

  // 真实 PTY 交互式终端
  ptySpawn: (envId: string, cwd: string | null, cols: number, rows: number) =>
    invoke<string>("pty_spawn", { envId, cwd, cols, rows }),
  ptyWrite: (sessionId: string, data: string) =>
    invoke<void>("pty_write", { sessionId, data }),
  ptyResize: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("pty_resize", { sessionId, cols, rows }),
  ptyClose: (sessionId: string) => invoke<void>("pty_close", { sessionId }),
  openExternalTerminal: (envId: string, cwd: string | null) =>
    invoke<void>("open_external_terminal", { envId, cwd }),

  // 移动伴侣网关（默认关闭，仅监听 127.0.0.1）
  companionGetStatus: () => invoke<CompanionStatus>("companion_get_status"),
  companionUpdateConfig: (patch: CompanionConfigPatch) =>
    invoke<CompanionStatus>("companion_update_config", { patch }),
  companionRotateToken: () => invoke<CompanionStatus>("companion_rotate_token"),
  companionRevokeSessions: () => invoke<CompanionStatus>("companion_revoke_sessions"),
  companionRotateRelay: () => invoke<CompanionStatus>("companion_rotate_relay"),
};
