import type {
  AppEvent,
  EnvConnectionSnapshot,
  EnvProfile,
  GitWorkspaceSnapshot,
  PendingServerRequest,
  ThreadSummary,
  WorkspaceProject,
} from "@/types/codex";
import { decryptE2eeJson, encryptE2eeJson, importE2eeKey } from "./e2ee";

export interface SavedGateway {
  id: string;
  mode: "direct" | "relay";
  name: string;
  baseUrl: string; // direct 模式下空字符串表示同源 Web 伴侣；relay 模式下为中继地址
  accessToken: string;
  sessionToken?: string;
  cfAccessClientId?: string;
  cfAccessClientSecret?: string;
  // E2EE 中继字段
  relayRoomId?: string;
  relayE2eeKey?: string;
}

export interface MobileQueuedMessage {
  id: string;
  text: string;
  imageCount: number;
  createdAt: number;
  /** 仅本地降级排队时保存，宿主队列模式由 Mac 持有 */
  localOnly?: boolean;
  localImages?: string[];
  localCwd?: string | null;
  localModel?: string;
  localEffort?: string;
  localApprovalPolicy?: string;
  localSandboxMode?: string;
}

export interface MobileSendTurnResult {
  queued?: boolean;
  steered?: boolean;
  reason?: string;
  queueItem?: MobileQueuedMessage;
  queue?: MobileQueuedMessage[];
  turn?: { id?: string; status?: string };
}

export interface MobileBootstrapResponse {
  profiles: EnvProfile[];
  snapshots: Record<string, EnvConnectionSnapshot>;
  projectsByEnv: Record<string, WorkspaceProject[]>;
  pendingApprovals: PendingServerRequest[];
  queuedByThread?: Record<string, MobileQueuedMessage[]>;
  supportsProjectManagement?: boolean;
  supportsThreadMove?: boolean;
  supportsThreadQueue?: boolean;
  supportsThreadControl?: boolean;
}

export interface MobileFilePreviewData {
  path: string;
  fileKind: "text" | "image" | "pdf" | "binary" | "directory";
  mimeType: string;
  content: string;
  dataBase64: string | null;
  entries?: Array<{ name: string; path: string; isDirectory: boolean }>;
  sizeBytes: number;
  truncated: boolean;
}

export interface ParsedPairingPayload {
  mode: "direct" | "relay";
  baseUrl: string;
  name: string;
  token?: string;
  roomId?: string;
  e2eeKey?: string;
}

const STORAGE_GATEWAYS = "fc_mobile_gateways_v2";
const STORAGE_ACTIVE_GW = "fc_mobile_active_gw_v2";

/** 检测是否运行在 Tauri 2 移动端 App 容器中 */
export function isStandaloneMobileApp(): boolean {
  if (typeof window === "undefined") return false;
  return (
    "__TAURI_INTERNALS__" in window ||
    window.location.protocol === "tauri:" ||
    window.location.protocol === "file:"
  );
}

export function normalizeGatewayUrl(raw: string): string {
  let s = raw.trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s) && !/^wss?:\/\//i.test(s)) {
    s = `https://${s}`;
  }
  return s.replace(/\/+$/, "");
}

/**
 * 解析扫码/粘贴的配对链接：
 * 1. E2EE 零知识中继链接：`https://relay.example.com/#relay=...&room=...&key=...`
 * 2. 直连配对链接：`https://fc.example.com/?pair=fc_xxx`
 */
export function parsePairingInput(raw: string): ParsedPairingPayload | null {
  const trimmed = raw.trim();
  try {
    const u = new URL(trimmed);

    // 1. E2EE 中继链接（密钥位于 `#` Fragment，永不发给服务器）
    if (u.hash && u.hash.length > 1) {
      const hp = new URLSearchParams(u.hash.slice(1));
      const room = hp.get("room")?.trim();
      const key = hp.get("key")?.trim();
      const relay = hp.get("relay")?.trim() || `${u.protocol}//${u.host}`;
      if (room && key && room.length >= 32 && key.length >= 32) {
        const normRelay = normalizeGatewayUrl(relay);
        return {
          mode: "relay",
          baseUrl: normRelay,
          name: new URL(normRelay).hostname,
          roomId: room,
          e2eeKey: key,
        };
      }
    }

    // 2. 直连配对链接
    const pair = u.searchParams.get("pair")?.trim();
    if ((u.protocol === "https:" || u.protocol === "http:") && pair) {
      return {
        mode: "direct",
        baseUrl: `${u.protocol}//${u.host}`,
        token: pair,
        name: u.hostname,
      };
    }
  } catch {
    // 非 URL 文本
  }
  return null;
}

export function loadSavedGateways(): SavedGateway[] {
  try {
    const raw = localStorage.getItem(STORAGE_GATEWAYS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveGateways(list: SavedGateway[]): void {
  try {
    localStorage.setItem(STORAGE_GATEWAYS, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export function loadActiveGatewayId(): string | null {
  try {
    return localStorage.getItem(STORAGE_ACTIVE_GW);
  } catch {
    return null;
  }
}

export function saveActiveGatewayId(id: string | null): void {
  try {
    if (id) localStorage.setItem(STORAGE_ACTIVE_GW, id);
    else localStorage.removeItem(STORAGE_ACTIVE_GW);
  } catch {
    // ignore
  }
}

interface RelayRpcResponse {
  t: "res";
  id: string;
  status: number;
  contentType: string;
  body?: unknown;
  bodyBase64?: string;
}

interface RelayEventBatch {
  t: "evBatch";
  events: AppEvent[];
}

interface RelayChunkFrame {
  t: "chunk";
  id: string;
  seq: number;
  total: number;
  data: string;
}

export interface MobileThreadPagination {
  totalTurns: number;
  returnedTurns: number;
  hasMore: boolean;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export class CompanionApiClient {
  private gateway: SavedGateway | null = null;
  private lanSession = "";
  private relayKey: CryptoKey | null = null;
  private relayWs: WebSocket | null = null;
  private relayReadyPromise: Promise<void> | null = null;
  private relayPending = new Map<
    string,
    { resolve: (r: RelayRpcResponse) => void; reject: (err: Error) => void; timer: number }
  >();
  private relayChunks = new Map<
    string,
    { total: number; parts: Array<Uint8Array | undefined>; received: number; createdAt: number }
  >();
  private eventListener: ((ev: AppEvent) => void) | null = null;
  private stateListener: ((connected: boolean, hostOnline?: boolean) => void) | null = null;
  private relayReconnectTimer: number | null = null;
  private relayManualClose = false;
  private reqCounter = 0;

  setGateway(gw: SavedGateway | null) {
    this.disconnectRelay();
    this.gateway = gw;
    this.relayKey = null;
  }

  getGateway(): SavedGateway | null {
    return this.gateway;
  }

  isRelayMode(): boolean {
    return this.gateway?.mode === "relay";
  }

  setListeners(
    onEvent: (ev: AppEvent) => void,
    onState: (connected: boolean, hostOnline?: boolean) => void
  ) {
    this.eventListener = onEvent;
    this.stateListener = onState;
  }

  disconnectRelay() {
    this.relayManualClose = true;
    if (this.relayReconnectTimer) {
      window.clearTimeout(this.relayReconnectTimer);
      this.relayReconnectTimer = null;
    }
    if (this.relayWs) {
      this.relayWs.onclose = null;
      this.relayWs.close();
      this.relayWs = null;
    }
    this.relayReadyPromise = null;
    for (const [, p] of this.relayPending) {
      window.clearTimeout(p.timer);
      p.reject(new Error("中继连接已关闭"));
    }
    this.relayPending.clear();
    this.relayChunks.clear();
  }

  async ensureRelayConnected(): Promise<void> {
    if (!this.gateway || this.gateway.mode !== "relay") return;
    if (this.relayWs && this.relayWs.readyState === WebSocket.OPEN && (!this.gateway.relayRoomId?.startsWith("lan_") || this.lanSession)) return;
    if (this.relayReadyPromise) return this.relayReadyPromise;

    const gw = this.gateway;
    if (!gw.relayRoomId || !gw.relayE2eeKey) {
      throw new Error("缺少 E2EE 房间 ID 或加密密钥");
    }
    if (!this.relayKey) {
      this.relayKey = await importE2eeKey(gw.relayE2eeKey);
    }

    this.relayManualClose = false;
    const base = normalizeGatewayUrl(gw.baseUrl || window.location.origin);
    const parsed = new URL(base);
    const wsProto = parsed.protocol === "https:" || parsed.protocol === "wss:" ? "wss:" : "ws:";
    const wsUrl = `${wsProto}//${parsed.host}/ws/${encodeURIComponent(gw.relayRoomId)}?role=client`;

    this.relayReadyPromise = new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.relayWs = ws;
      let settled = false;
      const openTimeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.close();
          reject(new Error("连接 E2EE 中继超时，请检查网络"));
        }
      }, 12000);

      this.lanSession="";
      const local=gw.relayRoomId?.startsWith("lan_");
      const ready=()=>{
        window.clearTimeout(openTimeout);
        this.stateListener?.(true);
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      ws.onopen=()=>{if(!local)ready()};
      ws.onerror = () => {
        window.clearTimeout(openTimeout);
        this.stateListener?.(false);
        if (!settled) {
          settled = true;
          reject(new Error("无法连接到 E2EE 中继服务器"));
        }
      };

      ws.onclose = () => {
        window.clearTimeout(openTimeout);
        this.relayWs = null;
        this.relayReadyPromise = null;
        this.stateListener?.(false);
        for (const [, p] of this.relayPending) {
          window.clearTimeout(p.timer);
          p.reject(new Error("与 E2EE 中继连接已断开"));
        }
        this.relayPending.clear();
        this.relayChunks.clear();

        if (!this.relayManualClose && this.gateway?.mode === "relay") {
          if (this.relayReconnectTimer) window.clearTimeout(this.relayReconnectTimer);
          this.relayReconnectTimer = window.setTimeout(() => {
            void this.ensureRelayConnected().catch(() => {});
          }, 2500);
        }
      };

      ws.onmessage = async (evt) => {
        if(this.relayWs!==ws)return;
        const txt = String(evt.data);
        if(local&&!settled){
          try {
            const hello=JSON.parse(txt);
            if(hello.sys==="lan" && /^[a-zA-Z0-9_-]{43}$/.test(hello.session)){
              this.lanSession=gw.relayRoomId+"."+hello.session;
              ready();return;
            }
          }catch{ /* invalid greeting */ }
          ws.close();return;
        }
        // 中继明文状态帧（仅包含 hostOnline 布尔值，不含任何业务数据）
        if (txt.includes('"sys":')) {
          try {
            const sys = JSON.parse(txt) as { sys?: string; hostOnline?: boolean };
            if (sys.sys === "peer" && typeof sys.hostOnline === "boolean") {
              this.stateListener?.(true, sys.hostOnline);
            }
          } catch {
            // ignore
          }
          return;
        }

        if (!this.relayKey || !gw.relayRoomId) return;
        try {
          const msg = await decryptE2eeJson<
            RelayRpcResponse | RelayEventBatch | RelayChunkFrame | { t: string }
          >(this.relayKey, this.lanSession||gw.relayRoomId, txt);
          if (msg.t === "res") {
            const res = msg as RelayRpcResponse;
            const waiter = this.relayPending.get(res.id);
            if (waiter) {
              this.relayPending.delete(res.id);
              window.clearTimeout(waiter.timer);
              waiter.resolve(res);
            }
          } else if (msg.t === "chunk") {
            const ch = msg as RelayChunkFrame;
            if (!ch.id || ch.total <= 0 || ch.seq < 0 || ch.seq >= ch.total) return;
            // 清理超过 60s 未收齐的过期分片，防止内存泄漏
            const now = Date.now();
            for (const [k, v] of this.relayChunks) {
              if (now - v.createdAt > 60_000) this.relayChunks.delete(k);
            }
            let entry = this.relayChunks.get(ch.id);
            if (!entry || entry.total !== ch.total) {
              entry = {
                total: ch.total,
                parts: new Array<Uint8Array | undefined>(ch.total),
                received: 0,
                createdAt: now,
              };
              this.relayChunks.set(ch.id, entry);
            }
            if (!entry.parts[ch.seq]) {
              entry.parts[ch.seq] = base64ToUint8Array(ch.data);
              entry.received += 1;
            }
            if (entry.received === entry.total) {
              this.relayChunks.delete(ch.id);
              let totalLen = 0;
              for (const part of entry.parts) totalLen += part?.byteLength ?? 0;
              const merged = new Uint8Array(totalLen);
              let offset = 0;
              for (const part of entry.parts) {
                if (!part) continue;
                merged.set(part, offset);
                offset += part.byteLength;
              }
              const decoded = new TextDecoder().decode(merged);
              const res = JSON.parse(decoded) as RelayRpcResponse;
              const waiter = this.relayPending.get(res.id);
              if (waiter) {
                this.relayPending.delete(res.id);
                window.clearTimeout(waiter.timer);
                waiter.resolve(res);
              }
            }
          } else if (msg.t === "evBatch") {
            const batch = msg as RelayEventBatch;
            for (const ev of batch.events ?? []) {
              this.eventListener?.(ev);
            }
          }
        } catch {
          // 密钥不匹配或密文损坏，直接丢弃
        }
      };
    });

    try {
      await this.relayReadyPromise;
    } finally {
      this.relayReadyPromise = null;
    }
  }

  private async relayRpc(
    method: string,
    path: string,
    body?: unknown,
    timeoutMs = 30000
  ): Promise<RelayRpcResponse> {
    await this.ensureRelayConnected();
    if (!this.relayWs || this.relayWs.readyState !== WebSocket.OPEN || !this.relayKey || !this.gateway?.relayRoomId) {
      throw new Error("E2EE 中继未连接");
    }
    const id = `r-${Date.now()}-${++this.reqCounter}`;
    const frame = await encryptE2eeJson(this.relayKey, this.lanSession||this.gateway.relayRoomId, {
      t: "req",
      id,
      method,
      path,
      ...(body !== undefined ? { body } : {}),
    });

    return new Promise<RelayRpcResponse>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.relayPending.delete(id);
        reject(new Error("等待 Mac 响应超时，请确认你的 Mac 已开启 FeatherCode 扫码远控"));
      }, timeoutMs);
      this.relayPending.set(id, { resolve, reject, timer });
      try {
        this.relayWs?.send(frame);
      } catch (e) {
        window.clearTimeout(timer);
        this.relayPending.delete(id);
        reject(e instanceof Error ? e : new Error("发送加密帧失败"));
      }
    });
  }

  private getDirectBaseUrl(): string {
    return this.gateway?.baseUrl ? normalizeGatewayUrl(this.gateway.baseUrl) : "";
  }

  private buildDirectHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(extra ?? {}),
    };
    const gw = this.gateway;
    if (gw) {
      const bearer = gw.sessionToken || gw.accessToken;
      if (bearer && gw.baseUrl) {
        headers["Authorization"] = `Bearer ${bearer}`;
      }
      if (gw.cfAccessClientId && gw.cfAccessClientSecret) {
        headers["CF-Access-Client-Id"] = gw.cfAccessClientId;
        headers["CF-Access-Client-Secret"] = gw.cfAccessClientSecret;
      }
    }
    return headers;
  }

  private async request<T>(path: string, init?: { method?: string; bodyObj?: unknown }): Promise<T> {
    const method = init?.method ?? "GET";

    if (this.isRelayMode()) {
      const resp = await this.relayRpc(method, path, init?.bodyObj);
      if (resp.status >= 400) {
        const errMsg =
          (resp.body && typeof resp.body === "object" && "error" in resp.body
            ? String((resp.body as { error?: unknown }).error)
            : null) || `请求失败 (${resp.status})`;
        throw new Error(errMsg);
      }
      return (resp.body ?? {}) as T;
    }

    const url = `${this.getDirectBaseUrl()}${path}`;
    const res = await fetch(url, {
      method,
      credentials: this.getDirectBaseUrl() ? "omit" : "same-origin",
      headers: this.buildDirectHeaders(),
      body: init?.bodyObj !== undefined ? JSON.stringify(init.bodyObj) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      const err = new Error(data.error || "会话已失效，请重新登录") as Error & { status?: number };
      err.status = 401;
      throw err;
    }
    if (!res.ok) {
      const err = new Error(data.error || `请求失败 (${res.status})`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return data as T;
  }

  async checkMe(): Promise<boolean> {
    if (this.isRelayMode()) return false;
    try {
      await this.request<{ authenticated: boolean }>("/api/auth/me");
      return true;
    } catch {
      return false;
    }
  }

  async login(token: string): Promise<{ ok: boolean; sessionToken: string }> {
    return this.request<{ ok: boolean; sessionToken: string }>("/api/auth/login", {
      method: "POST",
      bodyObj: { token },
    });
  }

  async logout(): Promise<void> {
    if (this.isRelayMode()) {
      this.disconnectRelay();
      return;
    }
    try {
      await this.request("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
  }

  async pushDestination(destination:string){
    return this.request<{env:string;thread:string}>("/api/push",{method:"POST",bodyObj:{destination}});
  }
  async pushActivity(token:string,activity:unknown){
    if(!this.isRelayMode())throw new Error("需要端到端加密连接");
    return this.request("/api/push",{method:"POST",bodyObj:{token,activity}});
  }
  async pushDevice(token:string,enabled:boolean) {
    if(!this.isRelayMode())throw new Error("需要端到端加密连接");
    return this.request("/api/push",{method:"POST",bodyObj:{token,enabled}});
  }

  async bootstrap(): Promise<MobileBootstrapResponse> {
    return this.request<MobileBootstrapResponse>("/api/bootstrap");
  }

  async connectEnv(envId: string): Promise<EnvConnectionSnapshot> {
    return this.request<EnvConnectionSnapshot>(`/api/envs/${encodeURIComponent(envId)}/connect`, {
      method: "POST",
    });
  }

  async disconnectEnv(envId: string): Promise<void> {
    await this.request(`/api/envs/${encodeURIComponent(envId)}/disconnect`, {
      method: "POST",
    });
  }

  async listThreads(envId: string): Promise<ThreadSummary[]> {
    const res = await this.request<{ data?: ThreadSummary[] }>(
      `/api/envs/${encodeURIComponent(envId)}/threads`
    );
    return res.data ?? [];
  }

  async readThread(
    envId: string,
    threadId: string,
    opts?: { tail?: number; compact?: boolean }
  ): Promise<{
    thread: ThreadSummary | null;
    pagination: MobileThreadPagination | null;
    queuedMessages: MobileQueuedMessage[];
  }> {
    const qs = new URLSearchParams();
    if (opts?.tail && opts.tail > 0) qs.set("tail", String(opts.tail));
    if (opts?.compact) qs.set("compact", "true");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const res = await this.request<{
      thread?: ThreadSummary;
      mobilePagination?: MobileThreadPagination;
      queuedMessages?: MobileQueuedMessage[];
    }>(`/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}${suffix}`);
    return {
      thread: res.thread ?? null,
      pagination: res.mobilePagination ?? null,
      queuedMessages: Array.isArray(res.queuedMessages) ? res.queuedMessages : [],
    };
  }

  async moveThreadProject(envId: string, threadId: string, cwd: string): Promise<void> {
    await this.request(`/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}/project`, {
      method: "POST", bodyObj: { cwd },
    });
  }

  async saveProject(envId: string, path: string, newDirectory?: string): Promise<WorkspaceProject> {
    return this.request<WorkspaceProject>(`/api/envs/${encodeURIComponent(envId)}/projects`, {
      method: "POST",
      bodyObj: { path, newDirectory },
    });
  }

  async startThread(envId: string, cwd?: string | null, model?: string): Promise<ThreadSummary | null> {
    const res = await this.request<{ thread?: ThreadSummary }>(
      `/api/envs/${encodeURIComponent(envId)}/threads`,
      {
        method: "POST",
        bodyObj: { cwd: cwd || undefined, model },
      }
    );
    return res.thread ?? null;
  }

  async forkThread(
    envId: string,
    threadId: string,
    cwd?: string | null,
    lastTurnId?: string
  ): Promise<(ThreadSummary & { mobilePagination?: MobileThreadPagination }) | null> {
    const res = await this.request<{ thread?: ThreadSummary; mobilePagination?: MobileThreadPagination }>(
      `/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}/fork`,
      {
        method: "POST",
        bodyObj: { cwd: cwd || undefined, lastTurnId },
      }
    );
    return res.thread ? { ...res.thread, mobilePagination: res.mobilePagination } : null;
  }

  async sendTurn(
    envId: string,
    threadId: string,
    payload: {
      text: string;
      cwd?: string | null;
      activeTurnId?: string | null;
      mode?: "auto" | "steer" | "queue";
      model?: string;
      effort?: string;
      approvalPolicy?: string;
      sandboxMode?: string;
      images?: string[];
      isNewChat?: boolean;
    }
  ): Promise<MobileSendTurnResult> {
    return this.request<MobileSendTurnResult>(
      `/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}/turn`,
      {
        method: "POST",
        bodyObj: payload,
      }
    );
  }

  async removeQueuedTurn(
    envId: string,
    threadId: string,
    id: string
  ): Promise<{ ok: boolean; queue: MobileQueuedMessage[] }> {
    return this.request<{ ok: boolean; queue: MobileQueuedMessage[] }>(
      `/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}/queue/remove`,
      {
        method: "POST",
        bodyObj: { id },
      }
    );
  }

  async sendQueuedTurnNow(
    envId: string,
    threadId: string,
    id: string,
    interrupt = false
  ): Promise<{ ok: boolean; interrupting?: boolean; sent?: boolean; queue: MobileQueuedMessage[] }> {
    return this.request<{
      ok: boolean;
      interrupting?: boolean;
      sent?: boolean;
      queue: MobileQueuedMessage[];
    }>(
      `/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}/queue/send-now`,
      {
        method: "POST",
        bodyObj: { id, interrupt },
      }
    );
  }

  async renameThread(envId: string, threadId: string, name: string): Promise<{ ok: boolean; name: string }> {
    return this.request<{ ok: boolean; name: string }>(
      `/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}/rename`,
      {
        method: "POST",
        bodyObj: { name },
      }
    );
  }

  async archiveThread(envId: string, threadId: string, archived = true): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>(
      `/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}/archive`,
      {
        method: "POST",
        bodyObj: { archived },
      }
    );
  }

  async compactThread(envId: string, threadId: string): Promise<void> {
    await this.request(
      `/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}/compact`,
      {
        method: "POST",
      }
    );
  }

  async fuzzySearchFiles(
    envId: string,
    workspaceRoot: string,
    query: string
  ): Promise<Array<{ path: string; file_name: string; root?: string }>> {
    const q = new URLSearchParams({ workspaceRoot, query });
    const res = await this.request<{
      files?: Array<{ path: string; file_name: string; root?: string }>;
    }>(`/api/envs/${encodeURIComponent(envId)}/files/search?${q.toString()}`);
    return Array.isArray(res.files) ? res.files : [];
  }

  async getWorkflows(): Promise<{ boards: unknown[]; list: unknown[] }> {
    return this.request<{ boards: unknown[]; list: unknown[] }>("/api/workflows");
  }

  async saveWorkflows(payload: { boards?: unknown[]; list?: unknown[] }): Promise<void> {
    await this.request("/api/workflows", {
      method: "POST",
      bodyObj: payload,
    });
  }

  async interruptTurn(envId: string, threadId: string, turnId?: string | null): Promise<void> {
    await this.request(
      `/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}/interrupt`,
      {
        method: "POST",
        bodyObj: { turnId: turnId || undefined },
      }
    );
  }

  async respondApproval(envId: string, requestId: unknown, result: unknown): Promise<void> {
    await this.request(`/api/envs/${encodeURIComponent(envId)}/approvals/respond`, {
      method: "POST",
      bodyObj: { requestId, result },
    });
  }

  async inspectGit(envId: string, cwd: string): Promise<GitWorkspaceSnapshot> {
    return this.request<GitWorkspaceSnapshot>(
      `/api/envs/${encodeURIComponent(envId)}/git?cwd=${encodeURIComponent(cwd)}`
    );
  }

  async readFile(
    envId: string,
    workspaceRoot: string,
    path: string,
    sessionId?: string | null
  ): Promise<MobileFilePreviewData> {
    const q = new URLSearchParams({ workspaceRoot, path });
    if (sessionId) q.set("sessionId", sessionId);
    return this.request<MobileFilePreviewData>(
      `/api/envs/${encodeURIComponent(envId)}/file?${q.toString()}`
    );
  }

  async inspectSubagent(
    envId: string,
    params: {
      parentThreadId?: string | null;
      subagentId?: string | null;
      logPath?: string | null;
      subagentIndex?: number;
      roleHint?: string | null;
    }
  ): Promise<{
    found: boolean;
    conversationId?: string | null;
    logPath?: string | null;
    role?: string | null;
    agentType?: string | null;
    model?: string | null;
    prompt?: string | null;
    status?: string;
    stepCount?: number;
    toolCallCount?: number;
    currentAction?: string | null;
    latestThinking?: string | null;
    latestOutput?: string | null;
    updatedAtMs?: number | null;
    recentEvents?: Array<{ kind: string; title: string; detail?: string; time?: string }>;
  }> {
    const q = new URLSearchParams();
    if (params.parentThreadId) q.set("parentThreadId", params.parentThreadId);
    if (params.subagentId) q.set("subagentId", params.subagentId);
    if (params.logPath) q.set("logPath", params.logPath);
    if (typeof params.subagentIndex === "number") {
      q.set("subagentIndex", String(params.subagentIndex));
    }
    if (params.roleHint) q.set("roleHint", params.roleHint);
    return this.request(`/api/envs/${encodeURIComponent(envId)}/subagent?${q.toString()}`);
  }

  async tailTaskLog(
    envId: string,
    logPath: string
  ): Promise<{
    path: string;
    content: string;
    totalBytes: number;
    truncated: boolean;
    modifiedAtMs: number | null;
    exists: boolean;
  }> {
    const q = new URLSearchParams({ path: logPath });
    return this.request(
      `/api/envs/${encodeURIComponent(envId)}/task-log?${q.toString()}`
    );
  }

  /** 获取可打开的原始文件 URL：直连模式走 HTTP URL，E2EE 中继模式在本地解密后生成 Blob URL */
  async resolveRawFileUrl(envId: string, workspaceRoot: string, path: string): Promise<string> {
    const q = new URLSearchParams({ workspaceRoot, path });
    const apiPath = `/api/envs/${encodeURIComponent(envId)}/file/raw?${q.toString()}`;
    if (this.isRelayMode()) {
      const resp = await this.relayRpc("GET", apiPath, undefined, 45000);
      if (resp.status >= 400 || !resp.bodyBase64) {
        throw new Error(`拉取原始文件失败 (${resp.status})`);
      }
      const bin = atob(resp.bodyBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: resp.contentType || "application/octet-stream" });
      return URL.createObjectURL(blob);
    }

    const base = this.getDirectBaseUrl();
    if (base && this.gateway?.sessionToken) {
      q.set("token", this.gateway.sessionToken);
    }
    return `${base}/api/envs/${encodeURIComponent(envId)}/file/raw?${q.toString()}`;
  }

  async refreshRateLimits(envId: string): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(
      `/api/envs/${encodeURIComponent(envId)}/rate-limits`
    );
  }

  openDirectWebSocket(
    onEvent: (ev: AppEvent) => void,
    onStateChange: (connected: boolean) => void
  ): WebSocket {
    const base = this.getDirectBaseUrl();
    let wsUrl: string;
    if (base) {
      const parsed = new URL(base);
      const proto = parsed.protocol === "https:" ? "wss:" : "ws:";
      const tok = this.gateway?.sessionToken || "";
      wsUrl = `${proto}//${parsed.host}/api/ws${tok ? `?token=${encodeURIComponent(tok)}` : ""}`;
    } else {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      wsUrl = `${proto}//${window.location.host}/api/ws`;
    }

    const ws = new WebSocket(wsUrl);
    ws.onopen = () => onStateChange(true);
    ws.onclose = () => onStateChange(false);
    ws.onerror = () => onStateChange(false);
    ws.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(String(evt.data)) as AppEvent;
        onEvent(parsed);
      } catch {
        // ignore
      }
    };
    return ws;
  }
}

export const companionApi = new CompanionApiClient();
