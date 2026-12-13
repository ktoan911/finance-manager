import { describe, expect, it } from "vitest";
import { DEFAULT_LOCAL_DATABASE_URL, parseDatabaseEnv, parseServerEnv } from "./env-schema";

const prodBase = {
  NODE_ENV: "production",
  TURSO_DATABASE_URL: "libsql://example.turso.io",
  TURSO_AUTH_TOKEN: "token",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "https://so-tien.example.com",
  GOOGLE_CLIENT_ID: "id",
  GOOGLE_CLIENT_SECRET: "secret",
  OWNER_EMAIL: "Owner@Example.com",
};

describe("env schema (D9)", () => {
  it("defaults the local database URL outside production", () => {
    expect(parseDatabaseEnv({ NODE_ENV: "development" }).TURSO_DATABASE_URL).toBe(
      DEFAULT_LOCAL_DATABASE_URL,
    );
    expect(parseDatabaseEnv({ NODE_ENV: "test", TURSO_DATABASE_URL: "" }).TURSO_DATABASE_URL).toBe(
      DEFAULT_LOCAL_DATABASE_URL,
    );
    expect(() => parseDatabaseEnv({ NODE_ENV: "production" })).toThrow(/TURSO_DATABASE_URL/);
  });

  it("requires OWNER_EMAIL and lower-cases it", () => {
    expect(() => parseServerEnv({ NODE_ENV: "development" })).toThrow(/OWNER_EMAIL/);
    expect(parseServerEnv(prodBase).OWNER_EMAIL).toBe("owner@example.com");
  });

  it("requires auth secrets in production", () => {
    const { GOOGLE_CLIENT_SECRET: _omit, ...missing } = prodBase;
    expect(() => parseServerEnv(missing)).toThrow(/GOOGLE_CLIENT_SECRET/);
  });

  it("refuses AUTH_DEV_LOGIN=1 and APP_FIXED_NOW in production (D8)", () => {
    expect(() => parseServerEnv({ ...prodBase, AUTH_DEV_LOGIN: "1" })).toThrow(/AUTH_DEV_LOGIN/);
    expect(() => parseServerEnv({ ...prodBase, APP_FIXED_NOW: "2026-12-13T03:00:00Z" })).toThrow(
      /APP_FIXED_NOW/,
    );
    expect(
      parseServerEnv({ NODE_ENV: "development", OWNER_EMAIL: "a@b.co", AUTH_DEV_LOGIN: "1" })
        .AUTH_DEV_LOGIN,
    ).toBe("1");
  });

  it("does not leak secret values in error messages", () => {
    try {
      parseServerEnv({ ...prodBase, BETTER_AUTH_SECRET: "short-secret-value" });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toContain("BETTER_AUTH_SECRET");
      expect(String(error)).not.toContain("short-secret-value");
    }
  });
});
