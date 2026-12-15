/**
 * D38: Web Push tự viết bằng `node:crypto` (không thêm thư viện): khóa VAPID (RFC 8292, JWT ES256)
 * và mã hóa nội dung `aes128gcm` (RFC 8188 + RFC 8291). Không I/O ngoài `fetch` khi gửi.
 */
import {
  createECDH,
  createCipheriv,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";

export interface VapidKeys {
  /** JWK P-256 (`kty`, `crv`, `x`, `y`, `d`). */
  jwk: { kty: "EC"; crv: "P-256"; x: string; y: string; d: string };
  /** Khóa công khai dạng điểm không nén (65 byte) base64url — `applicationServerKey` của trình duyệt. */
  publicKey: string;
}

export interface PushSubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export const b64url = (buf: Uint8Array): string => Buffer.from(buf).toString("base64url");
export const fromB64url = (s: string): Buffer => Buffer.from(s, "base64url");

export function generateVapidKeys(): VapidKeys {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" }) as {
    x: string;
    y: string;
    d: string;
  };
  const publicKey = b64url(Buffer.concat([Buffer.from([4]), fromB64url(jwk.x), fromB64url(jwk.y)]));
  return { jwk: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d }, publicKey };
}

/** JWT VAPID cho `audience` = origin của endpoint, hết hạn sau 12 giờ. */
export function vapidAuthorization(
  keys: VapidKeys,
  endpoint: string,
  subject: string,
  nowMs: number,
): string {
  const header = b64url(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64url(
    Buffer.from(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(nowMs / 1000) + 12 * 3600,
        sub: subject,
      }),
    ),
  );
  const input = `${header}.${payload}`;
  const key = createPrivateKey({ key: keys.jwk, format: "jwk" });
  const signature = sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${input}.${b64url(signature)}, k=${keys.publicKey}`;
}

const RECORD_SIZE = 4096;

/**
 * Mã hóa `aes128gcm` một bản ghi (RFC 8291 §3.4): khóa tạm của server, ECDH với `p256dh` của trình
 * duyệt, IKM = HKDF(auth, ecdh, "WebPush: info"‖0‖ua‖as), rồi CEK/NONCE từ salt ngẫu nhiên.
 * `salt`/`asKeys` chỉ truyền trong test.
 */
export function encryptPayload(
  sub: Pick<PushSubscriptionKeys, "p256dh" | "auth">,
  plaintext: Uint8Array,
  test?: { salt: Buffer; asPrivateKey: Buffer },
): Buffer {
  const uaPublic = fromB64url(sub.p256dh);
  const authSecret = fromB64url(sub.auth);
  if (uaPublic.length !== 65 || authSecret.length < 16)
    throw new Error("Khóa đăng ký không hợp lệ");
  const ecdh = createECDH("prime256v1");
  if (test) ecdh.setPrivateKey(test.asPrivateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const salt = test?.salt ?? randomBytes(16);
  const cek = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16),
  );
  const nonce = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12),
  );
  if (plaintext.length + 17 > RECORD_SIZE - 86) throw new Error("Nội dung đẩy quá dài");
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(plaintext), Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

export interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

export type SendOutcome = "sent" | "gone" | "failed";

/** Gửi một tin; 404/410 = thiết bị đã hủy đăng ký (xóa khỏi danh sách). Không ném. */
export async function sendPush(
  sub: PushSubscriptionKeys,
  message: PushMessage,
  keys: VapidKeys,
  subject: string,
  options: { fetchImpl?: typeof fetch; nowMs?: number; timeoutMs?: number } = {},
): Promise<{ outcome: SendOutcome; status: number | null }> {
  const doFetch = options.fetchImpl ?? fetch;
  try {
    const body = encryptPayload(sub, Buffer.from(JSON.stringify(message), "utf8"));
    const res = await doFetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: vapidAuthorization(keys, sub.endpoint, subject, options.nowMs ?? Date.now()),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: "normal",
      },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
    if (res.status === 404 || res.status === 410) return { outcome: "gone", status: res.status };
    return { outcome: res.ok ? "sent" : "failed", status: res.status };
  } catch (error) {
    console.error("[push] send failed", error instanceof Error ? error.message : error);
    return { outcome: "failed", status: null };
  }
}

/** Endpoint đẩy hợp lệ: https tới dịch vụ đẩy của trình duyệt (chặn gửi tới địa chỉ tùy ý). */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== "https:") return false;
    const h = u.hostname;
    return (
      h === "fcm.googleapis.com" ||
      h.endsWith(".push.apple.com") ||
      h.endsWith(".push.services.mozilla.com") ||
      h.endsWith(".notify.windows.com") ||
      h === "updates.push.services.mozilla.com"
    );
  } catch {
    return false;
  }
}
