import { describe, expect, it } from "vitest";
import {
  assertDevLoginSafe,
  isDevLoginEnabled,
  isOwnerIdentity,
  normalizeEmail,
} from "@/server/auth/owner";
import { parseServerEnv } from "@/server/env-schema";

const OWNER = "owner@example.com";

describe("isOwnerIdentity (D8)", () => {
  it("accepts the owner email when verified", () => {
    expect(isOwnerIdentity({ email: OWNER, emailVerified: true }, OWNER)).toBe(true);
  });
  it("rejects an unverified email", () => {
    expect(isOwnerIdentity({ email: OWNER, emailVerified: false }, OWNER)).toBe(false);
    expect(isOwnerIdentity({ email: OWNER, emailVerified: undefined }, OWNER)).toBe(false);
    expect(isOwnerIdentity({ email: OWNER, emailVerified: null }, OWNER)).toBe(false);
  });
  it("rejects any other email", () => {
    expect(isOwnerIdentity({ email: "someone@example.com", emailVerified: true }, OWNER)).toBe(
      false,
    );
  });
  it("is case-insensitive on both sides", () => {
    expect(isOwnerIdentity({ email: "Owner@Example.COM", emailVerified: true }, OWNER)).toBe(true);
    expect(isOwnerIdentity({ email: OWNER, emailVerified: true }, "OWNER@example.com")).toBe(true);
  });
  it("trims surrounding whitespace", () => {
    expect(isOwnerIdentity({ email: `  ${OWNER}\n`, emailVerified: true }, `\t${OWNER} `)).toBe(
      true,
    );
    expect(normalizeEmail("  A@B.c ")).toBe("a@b.c");
  });
  it("does not match prefixes, suffixes or substrings", () => {
    for (const email of [
      `x${OWNER}`,
      `${OWNER}.evil.com`,
      `${OWNER}x`,
      `evil+${OWNER}`,
      `owner@example.com@evil.com`,
      "owner@example.co",
      "wner@example.com",
    ]) {
      expect(isOwnerIdentity({ email, emailVerified: true }, OWNER), email).toBe(false);
    }
  });
  it("rejects missing email and empty owner config", () => {
    expect(isOwnerIdentity({ email: null, emailVerified: true }, OWNER)).toBe(false);
    expect(isOwnerIdentity({ email: undefined, emailVerified: true }, OWNER)).toBe(false);
    expect(isOwnerIdentity({ email: "", emailVerified: true }, "")).toBe(false);
    expect(isOwnerIdentity({ email: "  ", emailVerified: true }, "  ")).toBe(false);
  });
  it("requires emailVerified to be exactly true (no truthy coercion)", () => {
    expect(
      isOwnerIdentity({ email: OWNER, emailVerified: "true" as unknown as boolean }, OWNER),
    ).toBe(false);
    expect(isOwnerIdentity({ email: OWNER, emailVerified: 1 as unknown as boolean }, OWNER)).toBe(
      false,
    );
  });
});

describe("dev login gate (D8)", () => {
  it("is enabled only outside production with AUTH_DEV_LOGIN=1", () => {
    expect(isDevLoginEnabled({ NODE_ENV: "development", AUTH_DEV_LOGIN: "1" })).toBe(true);
    expect(isDevLoginEnabled({ NODE_ENV: "test", AUTH_DEV_LOGIN: "1" })).toBe(true);
    expect(isDevLoginEnabled({ NODE_ENV: "development", AUTH_DEV_LOGIN: "0" })).toBe(false);
    expect(isDevLoginEnabled({ NODE_ENV: "development" })).toBe(false);
  });
  it("is disabled in production even when AUTH_DEV_LOGIN=1", () => {
    expect(isDevLoginEnabled({ NODE_ENV: "production", AUTH_DEV_LOGIN: "1" })).toBe(false);
  });
  it("throws at startup if enabled in production", () => {
    expect(() => assertDevLoginSafe({ NODE_ENV: "production", AUTH_DEV_LOGIN: "1" })).toThrow(
      /AUTH_DEV_LOGIN/,
    );
    expect(() => assertDevLoginSafe({ NODE_ENV: "production", AUTH_DEV_LOGIN: "0" })).not.toThrow();
    expect(() =>
      assertDevLoginSafe({ NODE_ENV: "development", AUTH_DEV_LOGIN: "1" }),
    ).not.toThrow();
  });
  it("is refused by the env schema in production", () => {
    expect(() =>
      parseServerEnv({
        NODE_ENV: "production",
        TURSO_DATABASE_URL: "libsql://x.turso.io",
        BETTER_AUTH_SECRET: "s".repeat(32),
        BETTER_AUTH_URL: "https://example.com",
        GOOGLE_CLIENT_ID: "id",
        GOOGLE_CLIENT_SECRET: "secret",
        OWNER_EMAIL: OWNER,
        AUTH_DEV_LOGIN: "1",
      }),
    ).toThrow(/AUTH_DEV_LOGIN/);
  });
});
