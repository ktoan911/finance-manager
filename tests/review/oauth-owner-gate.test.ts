/**
 * Kiểm định độc lập vòng 1 (docs/reviews/w1-security.md): chạy TRỌN luồng Google OAuth của Better Auth thật
 * (sign-in/social → callback/google) trên DB libSQL thật đã migrate. Chỉ giả lập token endpoint của Google
 * (`https://oauth2.googleapis.com/token`) để trả id_token có email/email_verified tuỳ ý.
 *
 * Mục tiêu: người không phải chủ sở hữu không thể có user/session, dù đi bằng đường nào.
 */
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "../support/test-db";

const OWNER = "owner@example.com";
const BASE = "http://localhost:3000";
let testDb: TestDb;
const saved = { ...process.env };

function b64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

/** id_token không ký: Better Auth đọc id_token từ token endpoint bằng decodeJwt (kênh server-server). */
function idToken(claims: Record<string, unknown>): string {
  const now = Math.floor(Date.now() / 1000);
  return [
    b64url({ alg: "RS256", kid: "test" }),
    b64url({
      iss: "https://accounts.google.com",
      aud: "test-id",
      iat: now,
      exp: now + 3600,
      name: "Người thử",
      ...claims,
    }),
    "sig",
  ].join(".");
}

function setEnv() {
  for (const k of Object.keys(process.env)) {
    if (/^(TURSO_|BETTER_AUTH_|GOOGLE_|OWNER_EMAIL|AUTH_DEV_LOGIN|APP_FIXED_NOW)/.test(k)) {
      delete process.env[k];
    }
  }
  Object.assign(process.env, {
    NODE_ENV: "development",
    TURSO_DATABASE_URL: testDb.url,
    BETTER_AUTH_SECRET: "r".repeat(40),
    BETTER_AUTH_URL: BASE,
    GOOGLE_CLIENT_ID: "test-id",
    GOOGLE_CLIENT_SECRET: "test-secret",
    OWNER_EMAIL: OWNER,
    AUTH_DEV_LOGIN: "0",
  });
}

async function freshAuth() {
  vi.resetModules();
  const mod = await import("@/server/auth/auth");
  return mod.getAuth();
}

function cookiesFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => c && !/=$/.test(c))
    .join("; ");
}

/** Chạy trọn luồng OAuth; Google "trả" các claim cho trước. */
async function googleLogin(claims: Record<string, unknown>) {
  const auth = await freshAuth();
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      return new Response(
        JSON.stringify({
          access_token: "at",
          token_type: "Bearer",
          expires_in: 3600,
          scope: "openid email profile",
          id_token: idToken(claims),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return realFetch(input, init);
  });

  const start = await auth.handler(
    new Request(`${BASE}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ provider: "google", callbackURL: "/", errorCallbackURL: "/login" }),
    }),
  );
  expect(start.status).toBe(200);
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get("state");
  expect(state).toBeTruthy();

  const cb = await auth.handler(
    new Request(`${BASE}/api/auth/callback/google?code=fake-code&state=${state}`, {
      headers: { cookie: cookiesFrom(start) },
    }),
  );
  const sessionCookie = cb.headers
    .getSetCookie()
    .find((c) => c.startsWith("better-auth.session_token=") && !/session_token=;/.test(c));
  const session = sessionCookie
    ? await auth.api.getSession({ headers: new Headers({ cookie: sessionCookie.split(";")[0]! }) })
    : null;
  return { status: cb.status, location: cb.headers.get("location") ?? "", session, auth };
}

/** Cookie session hợp lệ như Better Auth ký: `token.base64(HMAC-SHA256(secret, token))`, URL-encode. */
function signCookie(token: string): string {
  const sig = createHmac("sha256", "r".repeat(40)).update(token).digest("base64");
  return encodeURIComponent(`${token}.${sig}`);
}

async function count(sql: string): Promise<number> {
  const r = await testDb.db.$client.execute(sql);
  return Number(r.rows[0]?.n);
}

beforeAll(async () => {
  testDb = await createTestDb();
  setEnv();
});
afterEach(() => {
  vi.unstubAllGlobals();
});
afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  testDb.cleanup();
});

describe("review: Google OAuth owner gate (luồng thật)", () => {
  it("người lạ có email đã xác minh: không tạo user, không có session", async () => {
    const r = await googleLogin({
      sub: "g-stranger",
      email: "stranger@example.com",
      email_verified: true,
    });
    expect(r.session).toBeNull();
    expect(r.location).toMatch(/\/login\?error=/);
    expect(await count("SELECT COUNT(*) n FROM user")).toBe(0);
    expect(await count("SELECT COUNT(*) n FROM session")).toBe(0);
  });

  it("email chủ sở hữu nhưng email_verified=false: bị chặn", async () => {
    const r = await googleLogin({ sub: "g-unverified", email: OWNER, email_verified: false });
    expect(r.session).toBeNull();
    expect(await count("SELECT COUNT(*) n FROM user")).toBe(0);
  });

  it('email_verified dạng chuỗi "false" vẫn bị chặn', async () => {
    const r = await googleLogin({ sub: "g-unverified2", email: OWNER, email_verified: "false" });
    expect(r.session).toBeNull();
    expect(await count("SELECT COUNT(*) n FROM user")).toBe(0);
  });

  it("email giống chủ sở hữu nhưng là chuỗi con/hậu tố: bị chặn", async () => {
    for (const email of ["owner@example.com.evil.test", "xowner@example.com", "owner@example.co"]) {
      const r = await googleLogin({ sub: `g-${email}`, email, email_verified: true });
      expect(r.session, email).toBeNull();
    }
    expect(await count("SELECT COUNT(*) n FROM user")).toBe(0);
  });

  it("chủ sở hữu (khác hoa thường) đăng nhập được; email lưu dạng chữ thường", async () => {
    const r = await googleLogin({
      sub: "g-owner",
      email: "Owner@Example.COM",
      email_verified: true,
    });
    expect(r.session?.user.email).toBe(OWNER);
    expect(r.location).toBe("/");
  });

  it("SEC-13: token OAuth lưu dạng mã hoá, không lưu rõ trong bảng account", async () => {
    const r = await googleLogin({ sub: "g-owner-enc", email: OWNER, email_verified: true });
    expect(r.session).not.toBeNull();
    const row = await testDb.db.$client.execute(
      "SELECT access_token, id_token FROM account WHERE account_id = 'g-owner-enc'",
    );
    const access = String(row.rows[0]?.access_token);
    expect(access).not.toBe("at"); // giá trị Google trả trong test
    expect(access.length).toBeGreaterThan(2);
    expect(row.rows[0]?.id_token ?? null).toBeNull(); // id_token không được lưu
  });

  it("tài khoản Google KHÁC mang email chủ sở hữu nhưng chưa xác minh: không được liên kết vào user chủ", async () => {
    const r = await googleLogin({ sub: "g-attacker", email: OWNER, email_verified: false });
    expect(r.session).toBeNull();
    expect(await count("SELECT COUNT(*) n FROM account WHERE account_id = 'g-attacker'")).toBe(0);
  });

  it("session của user bị xoá, session hết hạn, cookie giả: getSession trả null", async () => {
    const r = await googleLogin({ sub: "g-owner", email: OWNER, email_verified: true });
    expect(r.session).not.toBeNull();
    const auth = r.auth;
    const ctx = await auth.$context;
    const token = r.session!.session.token;

    // Cookie giả (không có chữ ký đúng)
    const forged = await auth.api.getSession({
      headers: new Headers({ cookie: `better-auth.session_token=${token}.forgedsig` }),
    });
    expect(forged).toBeNull();

    // Hết hạn: lùi expires_at rồi đọc bằng cookie hợp lệ do Better Auth ký
    const signed = await ctx.internalAdapter.createSession(r.session!.user.id);
    expect(signed).not.toBeNull();
    // Đối chứng: cookie tự ký hợp lệ được chấp nhận trước khi hết hạn.
    const valid = await auth.api.getSession({
      headers: new Headers({ cookie: `better-auth.session_token=${signCookie(signed!.token)}` }),
    });
    expect(valid?.user.email).toBe(OWNER);
    await testDb.db.$client.execute({
      sql: "UPDATE session SET expires_at = ? WHERE token = ?",
      args: [Date.now() - 1000, signed!.token],
    });
    const cookieVal = signCookie(signed!.token);
    const expired = await auth.api.getSession({
      headers: new Headers({ cookie: `better-auth.session_token=${cookieVal}` }),
    });
    expect(expired).toBeNull();

    // User bị xoá: session cascade
    const fresh = await ctx.internalAdapter.createSession(r.session!.user.id);
    const freshCookie = signCookie(fresh!.token);
    await testDb.db.$client.execute({
      sql: "DELETE FROM user WHERE id = ?",
      args: [r.session!.user.id],
    });
    const gone = await auth.api.getSession({
      headers: new Headers({ cookie: `better-auth.session_token=${freshCookie}` }),
    });
    expect(gone).toBeNull();
  });
});
