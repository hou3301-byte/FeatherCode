import { describe, expect, it } from "vitest";
import { decryptE2eeJson, encryptE2eeJson, importE2eeKey } from "@/mobile/e2ee";
import { parsePairingInput } from "@/mobile/api";

describe("Mobile E2EE AES-256-GCM & Pairing Parser", () => {
  it("encrypts and decrypts payloads and rejects wrong room AAD", async () => {
    // 32 字节 Base64URL 密钥
    const keyB64Url = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY";
    const roomId = "room_0123456789abcdef0123456789abcdef";
    const key = await importE2eeKey(keyB64Url);

    const payload = { t: "req", id: "r1", method: "GET", path: "/api/bootstrap" };
    const frame = await encryptE2eeJson(key, roomId, payload);
    const decoded = await decryptE2eeJson<typeof payload>(key, roomId, frame);
    expect(decoded).toEqual(payload);

    await expect(
      decryptE2eeJson(key, "wrong_room_0123456789abcdef0123456789", frame)
    ).rejects.toThrow();
  });

  it("parses E2EE hash pairing links and direct query pairing links", () => {
    const relayLink =
      "https://relay.example.com/#relay=https%3A%2F%2Frelay.example.com&room=0123456789abcdef0123456789abcdef&key=MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY";
    const parsedRelay = parsePairingInput(relayLink);
    expect(parsedRelay).toEqual({
      mode: "relay",
      baseUrl: "https://relay.example.com",
      name: "relay.example.com",
      roomId: "0123456789abcdef0123456789abcdef",
      e2eeKey: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY",
    });

    const directLink = "https://fc.example.com/?pair=fc_test_token_12345";
    const parsedDirect = parsePairingInput(directLink);
    expect(parsedDirect).toEqual({
      mode: "direct",
      baseUrl: "https://fc.example.com",
      name: "fc.example.com",
      token: "fc_test_token_12345",
    });
  });
});
