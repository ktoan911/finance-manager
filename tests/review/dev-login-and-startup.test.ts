/**
 * Kiểm định độc lập vòng 1 (docs/reviews/w1-security.md): đăng nhập dev (SEC-1) và kiểm env lúc khởi động (SEC-2).
 * `it.fails` = đang lỗi (thân test viết theo hành vi mong đợi). Sửa xong thì đổi thành `it`.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "../support/test-db";

let testDb: TestDb;
const saved = { ...process.env };

beforeAll(async () => {
  testDb = await createTestDb();
  for (const k of Object.keys(process.env)) {
    if (/^(TURSO_|BETTER_AUTH_|GOOGLE_|OWNER_EMAIL|AUTH_DEV_LOGIN|APP_FIXED_NOW)/.test(k))
      delete process.env[k];
  }
  Object.assign(process.env, {
    NODE_ENV: "development",
    TURSO_DATABASE_URL: testDb.url,
    BETTER_AUTH_SECRET: "d".repeat(40),
    BETTER_AUTH_URL: "http://localhost:3000",
    OWNER_EMAIL: "owner@example.com",
    AUTH_DEV_LOGIN: "1",
  });
});
afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  testDb.cleanup();
});

async function devLogin(url: string, headers: Record<string, string> = {}) {
  vi.resetModules();
  const auth = await (await import("@/server/auth/auth")).getAuth();
  const res = await auth.handler(new Request(url, { method: "POST", headers }));
  return { status: res.status, cookie: res.headers.get("set-cookie") ?? "" };
}

describe("review SEC-1: đăng nhập dev", () => {
  it("đối chứng: localhost, cùng origin → 200 + cookie", async () => {
    const r = await devLogin("http://localhost:3000/api/auth/dev-login", {
      origin: "http://localhost:3000",
      "sec-fetch-site": "same-origin",
    });
    expect(r.status).toBe(200);
    expect(r.cookie).toMatch(/session_token=/);
  });

  it.fails("SEC-1: yêu cầu tới qua IP LAN (Host ≠ BETTER_AUTH_URL) bị từ chối", async () => {
    const r = await devLogin("http://192.168.0.41:3000/api/auth/dev-login");
    expect(r.status).toBe(403);
  });

  it.fails("SEC-1: DNS rebinding (Host lạ, cùng origin với chính nó) bị từ chối", async () => {
    const r = await devLogin("http://rebind.attacker.test:3000/api/auth/dev-login", {
      origin: "http://rebind.attacker.test:3000",
      "sec-fetch-site": "same-origin",
    });
    expect(r.status).toBe(403);
  });

  it.fails("SEC-1: POST cross-site (Origin lạ, không cookie) bị từ chối", async () => {
    const r = await devLogin("http://localhost:3000/api/auth/dev-login", {
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "no-cors",
    });
    expect(r.status).toBe(403);
  });
});

describe("review SEC-2: cấu hình sai phải làm app từ chối KHỞI ĐỘNG", () => {
  it.fails("SEC-2: có hook khởi động (src/instrumentation.ts) gọi getServerEnv()", () => {
    const file = join(process.cwd(), "src", "instrumentation.ts");
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toMatch(/getServerEnv\s*\(/);
  });
});
