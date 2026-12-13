/**
 * Kiểm định độc lập vòng 1 (docs/reviews/w1-security.md): đăng nhập dev (SEC-1) và kiểm env lúc khởi động (SEC-2).
 * Đã sửa (SEC-1, SEC-2): các ca từng là `it.fails` nay là `it`.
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

  it("SEC-1: yêu cầu tới qua IP LAN (Host ≠ BETTER_AUTH_URL) bị từ chối", async () => {
    const r = await devLogin("http://192.168.0.41:3000/api/auth/dev-login");
    expect(r.status).toBe(403);
  });

  it("SEC-1: DNS rebinding (Host lạ, cùng origin với chính nó) bị từ chối", async () => {
    const r = await devLogin("http://rebind.attacker.test:3000/api/auth/dev-login", {
      origin: "http://rebind.attacker.test:3000",
      "sec-fetch-site": "same-origin",
    });
    expect(r.status).toBe(403);
  });

  it("SEC-1: POST cross-site (Origin lạ, không cookie) bị từ chối", async () => {
    const r = await devLogin("http://localhost:3000/api/auth/dev-login", {
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "no-cors",
    });
    expect(r.status).toBe(403);
  });
});

describe("review SEC-2: cấu hình sai phải làm app từ chối KHỞI ĐỘNG", () => {
  it("SEC-2: có hook khởi động (src/instrumentation.ts) gọi getServerEnv()", () => {
    const file = join(process.cwd(), "src", "instrumentation.ts");
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toMatch(/instrumentation-node/);
    const node = readFileSync(join(process.cwd(), "src", "instrumentation-node.ts"), "utf8");
    expect(node).toMatch(/getServerEnv\s*\(/);
    expect(node).toMatch(/process\.exit\(1\)/);
  });
});

describe("SEC-1: hàm kiểm request đăng nhập dev", () => {
  it("cho loopback và host của BETTER_AUTH_URL, chặn còn lại", async () => {
    const { isAllowedDevHost } = await import("@/server/auth/dev-login-plugin");
    for (const h of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "localhost"]) {
      expect(isAllowedDevHost(h), h).toBe(true);
    }
    for (const h of ["192.168.0.41:3000", "evil.test", "localhost.evil.test", "", undefined]) {
      expect(isAllowedDevHost(h), String(h)).toBe(false);
    }
    expect(isAllowedDevHost("dev.example.test", "http://dev.example.test")).toBe(true);
  });
  it("request lập trình không có Origin/Sec-Fetch-Site vẫn đăng nhập được (e2e)", async () => {
    const r = await devLogin("http://127.0.0.1:3000/api/auth/dev-login");
    expect(r.status).toBe(200);
  });
});
