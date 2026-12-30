import type {
  AppEvent,
  EnvConnectionSnapshot,
  EnvProfile,
  GitWorkspaceSnapshot,
  PendingServerRequest,
  ThreadSummary,
  WorkspaceProject,
} from "@/types/codex";

export interface SavedGateway {
  id: string;
  name: string;
  baseUrl: string; // 空字符串表示同源 Web 伴侣模式
  accessToken: string;
  sessionToken?: string;
  cfAccessClientId?: string;
  cfAccessClientSecret?: string;
}

export interface MobileBootstrapResponse {
  profiles: EnvProfile[];
  snapshots: Record<string, EnvConnectionSnapshot>;
  projectsByEnv: Record<string, WorkspaceProject[]>;
  pendingApprovals: PendingServerRequest[];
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

const STORAGE_GATEWAYS = "fc_mobile_gateways_v1";
const STORAGE_ACTIVE_GW = "fc_mobile_active_gw_v1";

/** 检测是否运行在 Tauri 2 移动端 App 容器中（需要配置远程网关 URL） */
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
  if (!/^https?:\/\//i.test(s)) {
    s = `https://${s}`;
  }
  return s.replace(/\/+$/, "");
}

/** 解析桌面端复制的一键登录链接 `https://fc.example.com/?pair=fc_xxx` 或 `feathercode://pair?...` */
export function parsePairingInput(raw: string): { baseUrl: string; token: string; name: string } | null {
  const trimmed = raw.trim();
  try {
    const u = new URL(trimmed);
    const pair = u.searchParams.get("pair")?.trim();
    if ((u.protocol === "https:" || u.protocol === "http:") && pair) {
      return {
        baseUrl: `${u.protocol}//${u.host}`,
        token: pair,
        name: u.hostname,
      };
    }
    if (u.protocol === "feathercode:") {
      const target = u.searchParams.get("url")?.trim();
      const tok = u.searchParams.get("token")?.trim();
      if (target && tok) {
        const parsedTarget = new URL(normalizeGatewayUrl(target));
        return {
          baseUrl: `${parsedTarget.protocol}//${parsedTarget.host}`,
          token: tok,
          name: parsedTarget.hostname,
        };
      }
    }
  } catch {
    // 非 URL 输入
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
    // ignore quota error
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

export class CompanionApiClient {
  private gateway: SavedGateway | null = null;

  setGateway(gw: SavedGateway | null) {
    this.gateway = gw;
  }

  getGateway(): SavedGateway | null {
    return this.gateway;
  }

  private getBaseUrl(): string {
    return this.gateway?.baseUrl ? normalizeGatewayUrl(this.gateway.baseUrl) : "";
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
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

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const url = `${this.getBaseUrl()}${path}`;
    const res = await fetch(url, {
      credentials: this.getBaseUrl() ? "omit" : "same-origin",
      ...init,
      headers: this.buildHeaders(init?.headers as Record<string, string> | undefined),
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
      body: JSON.stringify({ token }),
    });
  }

  async logout(): Promise<void> {
    try {
      await this.request("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
  }

  async bootstrap(): Promise<MobileBootstrapResponse> {
    return this.request<MobileBootstrapResponse>("/api/bootstrap");
  }

  async connectEnv(envId: string): Promise<EnvConnectionSnapshot> {
    return this.request<EnvConnectionSnapshot>(`/api/envs/${encodeURIComponent(envId)}/connect`, {
      method: "POST",
    });
  }

  async listThreads(envId: string): Promise<ThreadSummary[]> {
    const res = await this.request<{ data?: ThreadSummary[] }>(
      `/api/envs/${encodeURIComponent(envId)}/threads`
    );
    return res.data ?? [];
  }

  async readThread(envId: string, threadId: string): Promise<ThreadSummary | null> {
    const res = await this.request<{ thread?: ThreadSummary }>(
      `/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}`
    );
    return res.thread ?? null;
  }

  async startThread(envId: string, cwd?: string | null): Promise<ThreadSummary | null> {
    const res = await this.request<{ thread?: ThreadSummary }>(
      `/api/envs/${encodeURIComponent(envId)}/threads`,
      {
        method: "POST",
        body: JSON.stringify({ cwd: cwd || undefined }),
      }
    );
    return res.thread ?? null;
  }

  async sendTurn(
    envId: string,
    threadId: string,
    payload: { text: string; cwd?: string | null; activeTurnId?: string | null }
  ): Promise<void> {
    await this.request(
      `/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}/turn`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );
  }

  async interruptTurn(envId: string, threadId: string, turnId: string): Promise<void> {
    await this.request(
      `/api/envs/${encodeURIComponent(envId)}/threads/${encodeURIComponent(threadId)}/interrupt`,
      {
        method: "POST",
        body: JSON.stringify({ turnId }),
      }
    );
  }

  async respondApproval(envId: string, requestId: unknown, result: unknown): Promise<void> {
    await this.request(`/api/envs/${encodeURIComponent(envId)}/approvals/respond`, {
      method: "POST",
      body: JSON.stringify({ requestId, result }),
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
    path: string
  ): Promise<MobileFilePreviewData> {
    const q = new URLSearchParams({ workspaceRoot, path });
    return this.request<MobileFilePreviewData>(
      `/api/envs/${encodeURIComponent(envId)}/file?${q.toString()}`
    );
  }

  buildRawFileUrl(envId: string, workspaceRoot: string, path: string): string {
    const q = new URLSearchParams({ workspaceRoot, path });
    const base = this.getBaseUrl();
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

  openWebSocket(onEvent: (ev: AppEvent) => void, onStateChange: (connected: boolean) => void): WebSocket {
    const base = this.getBaseUrl();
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
        // 忽略非法帧
      }
    };
    return ws;
  }
}

export const companionApi = new CompanionApiClient();
