import { DurableObject } from "cloudflare:workers";

export interface Env {
  RELAY_ROOMS: DurableObjectNamespace<RelayRoom>;
  ASSETS?: Fetcher;
}

const ROOM_ID_RE = /^[A-Za-z0-9_-]{32,128}$/;
const MAX_CLIENTS_PER_ROOM = 5;
const MAX_FRAME_BYTES = 2 * 1024 * 1024; // 单帧最大 2MB（覆盖加密图片/Diff）

const ALLOWED_TAURI_ORIGINS = new Set([
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
]);

function applySecurityHeaders(headers: Headers, origin: string | null) {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  if (origin && ALLOWED_TAURI_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    headers.set("Vary", "Origin");
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");

    if (request.method === "OPTIONS") {
      const headers = new Headers();
      applySecurityHeaders(headers, origin);
      return new Response(null, { status: 204, headers });
    }

    if (url.pathname === "/health") {
      const headers = new Headers({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      applySecurityHeaders(headers, origin);
      return new Response(
        JSON.stringify({
          ok: true,
          service: "feathercode-e2ee-relay",
          zeroKnowledge: true,
        }),
        { status: 200, headers }
      );
    }

    // E2EE WebSocket 房间路由：/ws/<roomId>?role=host|client
    const wsMatch = /^\/ws\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    if (wsMatch) {
      const roomId = wsMatch[1];
      if (!ROOM_ID_RE.test(roomId)) {
        return new Response("Invalid room id", { status: 400 });
      }
      const role = url.searchParams.get("role");
      if (role !== "host" && role !== "client") {
        return new Response("Invalid role", { status: 400 });
      }
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      const stub = env.RELAY_ROOMS.get(env.RELAY_ROOMS.idFromName(roomId));
      return stub.fetch(request);
    }

    // 静态托管移动端 PWA 界面（Workers Static Assets 不消耗脚本额度）
    if (env.ASSETS) {
      const assetResp = await env.ASSETS.fetch(request);
      if (assetResp.status !== 404) {
        const headers = new Headers(assetResp.headers);
        applySecurityHeaders(headers, origin);
        return new Response(assetResp.body, {
          status: assetResp.status,
          statusText: assetResp.statusText,
          headers,
        });
      }
    }

    return new Response("Not Found", { status: 404 });
  },
};

/**
 * 零知识端到端加密中继房间（基于 Durable Objects WebSocket Hibernation API）：
 * - 空闲长连接自动休眠，0 计算时长计费；
 * - 不落盘任何消息、不记录日志、不持有任何加密密钥；
 * - 仅按 role=host (Mac) 与 role=client (手机) 互相转发密文帧。
 */
export class RelayRoom extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const role = url.searchParams.get("role");
    if (role !== "host" && role !== "client") {
      return new Response("Invalid role", { status: 400 });
    }

    const pair = new WebSocketPair();
    const [clientSocket, serverSocket] = Object.values(pair);

    if (role === "host") {
      // 同房间仅保留最新 1 个活跃 Mac 主机连接，清理旧僵死连接
      for (const oldHost of this.ctx.getWebSockets("host")) {
        try {
          oldHost.close(4001, "Replaced by newer host session");
        } catch {
          // ignore
        }
      }
      this.ctx.acceptWebSocket(serverSocket, ["host"]);
      this.notifyClientsHostState(true);
    } else {
      const clients = this.ctx.getWebSockets("client");
      if (clients.length >= MAX_CLIENTS_PER_ROOM) {
        try {
          clients[0].close(4002, "Too many client sessions");
        } catch {
          // ignore
        }
      }
      this.ctx.acceptWebSocket(serverSocket, ["client"]);
      const hostOnline = this.ctx.getWebSockets("host").length > 0;
      try {
        serverSocket.send(JSON.stringify({ sys: "peer", hostOnline }));
      } catch {
        // ignore
      }
    }

    return new Response(null, { status: 101, webSocket: clientSocket });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const byteLen =
      typeof message === "string" ? message.length : message.byteLength;
    if (byteLen > MAX_FRAME_BYTES) {
      try {
        ws.close(1009, "Frame too large");
      } catch {
        // ignore
      }
      return;
    }

    // 处理轻量心跳（不转发对端，节省配额）
    if (typeof message === "string" && message === '{"sys":"ping"}') {
      try {
        ws.send('{"sys":"pong"}');
      } catch {
        // ignore
      }
      return;
    }

    const tags = this.ctx.getTags(ws);
    if (tags.includes("host")) {
      // Mac 端发来的密文帧 -> 广播给本房所有在线手机端
      for (const client of this.ctx.getWebSockets("client")) {
        try {
          client.send(message);
        } catch {
          // ignore broken socket
        }
      }
    } else if (tags.includes("client")) {
      // 手机端发来的密文帧 -> 转发给 Mac 主机端
      const hosts = this.ctx.getWebSockets("host");
      if (hosts.length === 0) {
        try {
          ws.send(JSON.stringify({ sys: "peer", hostOnline: false }));
        } catch {
          // ignore
        }
        return;
      }
      for (const host of hosts) {
        try {
          host.send(message);
        } catch {
          // ignore
        }
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const tags = this.ctx.getTags(ws);
    if (tags.includes("host")) {
      const remainingHosts = this.ctx.getWebSockets("host").filter((s) => s !== ws);
      if (remainingHosts.length === 0) {
        this.notifyClientsHostState(false);
      }
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  private notifyClientsHostState(hostOnline: boolean) {
    const payload = JSON.stringify({ sys: "peer", hostOnline });
    for (const client of this.ctx.getWebSockets("client")) {
      try {
        client.send(payload);
      } catch {
        // ignore
      }
    }
  }
}
