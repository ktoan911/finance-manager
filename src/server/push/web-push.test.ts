import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify,
} from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  b64url,
  encryptPayload,
  fromB64url,
  generateVapidKeys,
  isAllowedPushEndpoint,
  sendPush,
  vapidAuthorization,
} from "./web-push";

/** Phía trình duyệt: giải mã aes128gcm theo RFC 8291 để kiểm bản mã của server. */
function decrypt(body: Buffer, uaPrivate: Buffer, uaPublic: Buffer, auth: Buffer): string {
  const salt = body.subarray(0, 16);
  const idlen = body[20]!;
  const asPublic = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(uaPrivate);
  const shared = ecdh.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, auth, info, 32));
  const cek = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16),
  );
  const nonce = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12),
  );
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  expect(plain[plain.length - 1]).toBe(2);
  return plain.subarray(0, plain.length - 1).toString("utf8");
}

function browserSubscription() {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const auth = randomBytes(16);
  return {
    ua,
    auth,
    sub: {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      p256dh: b64url(ua.getPublicKey()),
      auth: b64url(auth),
    },
  };
}

describe("D38: Web Push", () => {
  it("khớp ví dụ của RFC 8291 §5", () => {
    const out = encryptPayload(
      {
        p256dh:
          "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        auth: "BTBZMqHH6r4Tts7J_aSIgg",
      },
      Buffer.from("When I grow up, I want to be a watermelon"),
      {
        salt: fromB64url("DGv6ra1nlYgDCS1FRnbzlw"),
        asPrivateKey: fromB64url("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
      },
    );
    expect(b64url(out)).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  it("mã hóa aes128gcm giải mã lại được ở phía trình duyệt", () => {
    const { ua, auth, sub } = browserSubscription();
    const msg = JSON.stringify({ title: "Sổ Tiền", body: "Chi hôm nay ¥3.200", url: "/thong-bao" });
    const body = encryptPayload(sub, Buffer.from(msg));
    expect(body.readUInt32BE(16)).toBe(4096);
    expect(body[20]).toBe(65);
    expect(decrypt(body, ua.getPrivateKey(), ua.getPublicKey(), auth)).toBe(msg);
  });

  it("JWT VAPID ký ES256 đúng khóa công khai, aud là origin của endpoint", () => {
    const keys = generateVapidKeys();
    expect(fromB64url(keys.publicKey)).toHaveLength(65);
    const header = vapidAuthorization(
      keys,
      "https://web.push.apple.com/QGuQyavXutnMPHsTTwYEfjMnVA",
      "https://example.test",
      1_797_000_000_000,
    );
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    expect(m).not.toBeNull();
    const [, h, p, s, k] = m!;
    expect(k).toBe(keys.publicKey);
    expect(JSON.parse(fromB64url(p!).toString())).toEqual({
      aud: "https://web.push.apple.com",
      exp: 1_797_000_000 + 43_200,
      sub: "https://example.test",
    });
    const pub = createPublicKey({
      key: { kty: "EC", crv: "P-256", x: keys.jwk.x, y: keys.jwk.y },
      format: "jwk",
    });
    const ok = verify(
      "sha256",
      Buffer.from(`${h}.${p}`),
      { key: pub, dsaEncoding: "ieee-p1363" },
      fromB64url(s!),
    );
    expect(ok).toBe(true);
  });

  it("gửi: 201 → sent, 410 → gone, lỗi mạng → failed", async () => {
    const keys = generateVapidKeys();
    const { sub } = browserSubscription();
    const msg = { title: "a", body: "b", url: "/" };
    const seen: RequestInit[] = [];
    const ok = await sendPush(sub, msg, keys, "https://example.test", {
      fetchImpl: (async (_u: string, init: RequestInit) => {
        seen.push(init);
        return new Response(null, { status: 201 });
      }) as unknown as typeof fetch,
    });
    expect(ok.outcome).toBe("sent");
    const headers = seen[0]!.headers as Record<string, string>;
    expect(headers["Content-Encoding"]).toBe("aes128gcm");
    expect(headers.TTL).toBe("86400");
    const gone = await sendPush(sub, msg, keys, "https://example.test", {
      fetchImpl: (async () => new Response(null, { status: 410 })) as unknown as typeof fetch,
    });
    expect(gone.outcome).toBe("gone");
    const failed = await sendPush(sub, msg, keys, "https://example.test", {
      fetchImpl: (async () => {
        throw new Error("offline");
      }) as unknown as typeof fetch,
    });
    expect(failed.outcome).toBe("failed");
  });

  it("chỉ nhận endpoint của dịch vụ đẩy", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/x")).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(
      true,
    );
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/x")).toBe(false);
    expect(isAllowedPushEndpoint("https://evil.example.com/x")).toBe(false);
    expect(isAllowedPushEndpoint("không phải url")).toBe(false);
  });
});
