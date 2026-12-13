/**
 * Better Auth thật + DB libSQL thật (đã migrate): cổng chủ sở hữu ở tầng tạo user/session
 * và đăng nhập dev.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "../support/test-db";

const OWNER = "owner@example.com";
let testDb: TestDb;
const saved = { ...process.env };

function setEnv(extra: Record<string, string>) {
  for (const k of Object.keys(process.env)) {
    if (/^(TURSO_|BETTER_AUTH_|GOOGLE_|OWNER_EMAIL|AUTH_DEV_LOGIN|APP_FIXED_NOW)/.test(k)) {
      delete process.env[k];
    }
  }
  Object.assign(process.env, {
    TURSO_DATABASE_URL: testDb.url,
    BETTER_AUTH_SECRET: "t".repeat(40),
    BETTER_AUTH_URL: "http://localhost:3000",
    GOOGLE_CLIENT_ID: "test-id",
    GOOGLE_CLIENT_SECRET: "test-secret",
    OWNER_EMAIL: OWNER,
    ...extra,
  });
}

async function freshAuth() {
  vi.resetModules();
  const mod = await import("@/server/auth/auth");
  return mod.getAuth();
}

beforeAll(async () => {
  testDb = await createTestDb();
});
afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  testDb.cleanup();
});

describe("Better Auth owner gate", () => {
  it("fails closed when a user is created outside an endpoint context", async () => {
    setEnv({ AUTH_DEV_LOGIN: "0", NODE_ENV: "development" });
    const auth = await freshAuth();
    const ia = (await auth.$context).internalAdapter;
    await expect(
      ia.createUser(
        { email: "stranger@example.com", name: "x", emailVerified: true },
        { method: "oauth", oauth: { providerId: "google" } },
      ),
    ).rejects.toThrow();
    expect(await ia.findUserByEmail("stranger@example.com")).toBeNull();
  });

  it("does not register the dev-login endpoint when AUTH_DEV_LOGIN is off", async () => {
    setEnv({ AUTH_DEV_LOGIN: "0", NODE_ENV: "development" });
    const auth = await freshAuth();
    expect("devLogin" in auth.api).toBe(false);
    const res = await auth.handler(
      new Request("http://localhost:3000/api/auth/dev-login", { method: "POST" }),
    );
    expect(res.status).toBe(404);
  });

  it("dev login creates an httpOnly owner session cookie that getSession accepts", async () => {
    setEnv({ AUTH_DEV_LOGIN: "1", NODE_ENV: "development" });
    const auth = await freshAuth();
    const res = await auth.handler(
      new Request("http://localhost:3000/api/auth/dev-login", { method: "POST" }),
    );
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/better-auth\.session_token=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).not.toMatch(/Secure/i); // chỉ secure ở production

    const cookie = setCookie.split(";")[0] ?? "";
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email.toLowerCase()).toBe(OWNER);
    expect(session?.user.emailVerified).toBe(true);
  });

  it("a session for a non-owner user cannot be created (session hook)", async () => {
    setEnv({ AUTH_DEV_LOGIN: "0", NODE_ENV: "development" });
    const auth = await freshAuth();
    const ctx = await auth.$context;
    // Chèn thẳng một user lạ vào DB (bỏ qua hook) rồi thử tạo session.
    await testDb.db.$client.execute({
      sql: `INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
            VALUES ('stranger-1', 'Lạ', 'stranger@example.com', 1, 0, 0)`,
      args: [],
    });
    const created = await ctx.internalAdapter.createSession("stranger-1");
    expect(created).toBeNull();
    const rows = await testDb.db.$client.execute(
      "SELECT COUNT(*) AS n FROM session WHERE user_id = 'stranger-1'",
    );
    expect(Number(rows.rows[0]?.n)).toBe(0);
  });

  it("refuses to start dev login in production", async () => {
    setEnv({ AUTH_DEV_LOGIN: "1", NODE_ENV: "production" });
    await expect(freshAuth()).rejects.toThrow(/AUTH_DEV_LOGIN/);
  });
});

describe("cổng thật với Better Auth thật (SEC-11)", () => {
  it("cookie session giả → getSession null → checkOwner UNAUTHORIZED", async () => {
    setEnv({ AUTH_DEV_LOGIN: "0", NODE_ENV: "development" });
    const auth = await freshAuth();
    const { checkOwner } = await import("@/server/auth/owner-session");
    const session = await auth.api.getSession({
      headers: new Headers({ cookie: "better-auth.session_token=forged.forged" }),
    });
    expect(session).toBeNull();
    expect(checkOwner(session, OWNER)).toMatchObject({ ok: false, code: "UNAUTHORIZED" });
  });
});
