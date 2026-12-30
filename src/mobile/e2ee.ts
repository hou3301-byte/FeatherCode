/**
 * FeatherCode 端到端加密模块（WebCrypto AES-256-GCM，与 Rust companion/e2ee.rs 字节级完全互通）
 * - 256-bit 对称密钥仅存在于二维码 URL `#` 锚点与用户本机内存/本地存储，永不发送给中继服务器；
 * - 每次加密使用全新 96-bit 随机 IV，并用 roomId 作为 AAD 防止跨房重放攻击。
 */

export interface EncryptedEnvelope {
  v: number;
  iv: string;
  ct: string;
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64url.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function importE2eeKey(keyB64Url: string): Promise<CryptoKey> {
  const raw = base64UrlToBytes(keyB64Url.trim());
  if (raw.byteLength !== 32) {
    throw new Error("E2EE 密钥长度无效（需 32 字节）");
  }
  return crypto.subtle.importKey(
    "raw",
    raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptE2eeJson(
  key: CryptoKey,
  roomId: string,
  payload: unknown
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const aad = new TextEncoder().encode(roomId);
  const ctBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    key,
    encoded
  );
  const env: EncryptedEnvelope = {
    v: 1,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ctBuf)),
  };
  return JSON.stringify(env);
}

export async function decryptE2eeJson<T = unknown>(
  key: CryptoKey,
  roomId: string,
  frameText: string
): Promise<T> {
  const env = JSON.parse(frameText) as EncryptedEnvelope;
  if (!env || env.v !== 1 || !env.iv || !env.ct) {
    throw new Error("无效的 E2EE 加密帧格式");
  }
  const iv = base64ToBytes(env.iv);
  const ct = base64ToBytes(env.ct);
  const aad = new TextEncoder().encode(roomId);
  const plainBuf = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer,
      additionalData: aad,
    },
    key,
    ct.buffer.slice(ct.byteOffset, ct.byteOffset + ct.byteLength) as ArrayBuffer
  );
  const text = new TextDecoder().decode(plainBuf);
  return JSON.parse(text) as T;
}
