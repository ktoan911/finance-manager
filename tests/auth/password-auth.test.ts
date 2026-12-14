/**
 * D8a: đăng nhập bằng email + mật khẩu với Better Auth thật + DB libSQL thật (đã migrate).
 * Đăng ký chỉ nhận OWNER_EMAIL và chỉ một lần; chủ sở hữu đã có (Google) thì đặt mật khẩu qua API.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "../support/test-db";

const OWNER = "owner@example.com";
const BASE = "http://localhost:3000";
const PASSWORD = "test-owner-passphrase-123";
let testDb: TestDb;
const saved = { ...process.env };

function setEnv(extra: Record<string, string> = {}) {
  for (const k of Object.keys(process.env)) {
    if (/^(TURSO_|BETTER_AUTH_|GOOGLE_|OWNER_EMAIL|AUTH_DEV_LOGIN|APP_FIXED_NOW)/.test(k)) {
      delete process.env[k];
    }
  }
  Object.assign(process.env, {
    TURSO_DATABASE_URL: testDb.url,
    BETTER_AUTH_SECRET: "t".repeat(40),
    BETTER_AUTH_URL: BASE,
    GOOGLE_CLIENT_ID: "test-id",
    GOOGLE_CLIENT_SECRET: "test-secret",
    OWNER_EMAIL: OWNER,
    AUTH_DEV_LOGIN: "0",
    NODE_ENV: "development",
    ...extra,
  });
}

async function freshAuth() {
  vi.resetModules();
  const mod = await import("@/server/auth/auth");
  return mod.getAuth();
}

type Auth = Awaited<ReturnType<typeof freshAuth>>;

function post(auth: Auth, path: string, body: unknown, cookie?: string) {
  const headers = new Headers({ "content-type": "application/json", origin: BASE });
  if (cookie) headers.set("cookie", cookie);
  return auth.handler(
    new Request(`${BASE}/api/auth${path}`, { method: "POST", headers, body: JSON.stringify(body) }),
  );
}

function sessionCookie(res: Response): string {
  const raw = res.headers
    .getSetCookie()
    .find((c) => c.startsWith("better-auth.session_token=") && !/session_token=;/.test(c));
  return raw?.split(";")[0] ?? "";
}

async function count(sql: string): Promise<number> {
  const rows = await testDb.db.$client.execute(sql);
  return Number(rows.rows[0]?.n);
}

beforeEach(async () => {
  testDb = await createTestDb();
  setEnv();
});
afterEach(() => {
  testDb.cleanup();
});
afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});

describe("đăng ký bằng mật khẩu (D8a)", () => {
  it("chủ sở hữu đăng ký được một lần, có session hợp lệ và email được đánh dấu", async () => {
    const auth = await freshAuth();
    const res = await post(auth, "/sign-up/email", {
      email: "Owner@Example.com",
      password: PASSWORD,
      name: "owner",
    });
    expect(res.status).toBe(200);
    const cookie = sessionCookie(res);
    expect(cookie).toMatch(/better-auth\.session_token=/);

    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email).toBe(OWNER);
    expect(session?.user.emailVerified).toBe(true);
    const { checkOwner } = await import("@/server/auth/owner-session");
    expect(checkOwner(session, OWNER).ok).toBe(true);

    expect(await count("SELECT COUNT(*) AS n FROM account WHERE provider_id = 'credential'")).toBe(
      1,
    );

    const again = await post(auth, "/sign-up/email", {
      email: OWNER,
      password: "test-other-passphrase-456",
      name: "x",
    });
    expect(again.status).toBe(422);
    expect(await count("SELECT COUNT(*) AS n FROM user")).toBe(1);
  });

  it("email khác OWNER_EMAIL không đăng ký được, không tạo user", async () => {
    const auth = await freshAuth();
    const strangers = ["stranger@example.com", "owner@example.com.evil.test", "xowner@example.com"];
    for (const email of strangers) {
      const res = await post(auth, "/sign-up/email", { email, password: PASSWORD, name: "x" });
      expect(res.status, email).toBe(403);
      expect(res.headers.get("set-cookie") ?? "").not.toMatch(/session_token=/);
    }
    expect(await count("SELECT COUNT(*) AS n FROM user")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM session")).toBe(0);
  });

  it("mật khẩu ngắn hơn 12 ký tự bị từ chối", async () => {
    const auth = await freshAuth();
    const res = await post(auth, "/sign-up/email", {
      email: OWNER,
      password: "ngan-qua",
      name: "x",
    });
    expect(res.status).toBe(400);
    expect(await count("SELECT COUNT(*) AS n FROM user")).toBe(0);
  });
});

describe("đăng nhập bằng mật khẩu (D8a)", () => {
  it("đúng mật khẩu → session; sai mật khẩu hoặc email lạ → 401", async () => {
    const auth = await freshAuth();
    expect(
      (await post(auth, "/sign-up/email", { email: OWNER, password: PASSWORD, name: "o" })).status,
    ).toBe(200);

    const ok = await post(auth, "/sign-in/email", { email: OWNER, password: PASSWORD });
    expect(ok.status).toBe(200);
    const session = await auth.api.getSession({
      headers: new Headers({ cookie: sessionCookie(ok) }),
    });
    expect(session?.user.email).toBe(OWNER);

    const wrong = await post(auth, "/sign-in/email", {
      email: OWNER,
      password: "test-wrong-passphrase-999",
    });
    expect(wrong.status).toBe(401);
    const stranger = await post(auth, "/sign-in/email", {
      email: "stranger@example.com",
      password: PASSWORD,
    });
    expect(stranger.status).toBe(401);
  });

  it("chủ sở hữu đã có (dev/Google) đặt mật khẩu rồi đăng nhập bằng mật khẩu", async () => {
    setEnv({ AUTH_DEV_LOGIN: "1" });
    const auth = await freshAuth();
    const dev = await post(auth, "/dev-login", {});
    expect(dev.status).toBe(200);
    const cookie = sessionCookie(dev);

    // Đã có user nên không đăng ký lại được.
    expect(
      (await post(auth, "/sign-up/email", { email: OWNER, password: PASSWORD, name: "o" })).status,
    ).toBe(422);

    await auth.api.setPassword({
      body: { newPassword: PASSWORD },
      headers: new Headers({ cookie }),
    });
    const res = await post(auth, "/sign-in/email", { email: OWNER, password: PASSWORD });
    expect(res.status).toBe(200);
  });
});
