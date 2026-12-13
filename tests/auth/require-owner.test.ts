import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
const redirectMock = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => redirectMock(url) }));
vi.mock("@/server/env", () => ({ getServerEnv: () => ({ OWNER_EMAIL: "owner@example.com" }) }));
vi.mock("@/server/auth/auth", () => ({ getAuth: async () => ({ api: { getSession } }) }));

import {
  requireOwner,
  requireOwnerForAction,
  requireOwnerForRoute,
} from "@/server/auth/require-owner";

const ownerSession = {
  user: { id: "u1", email: "Owner@Example.com", emailVerified: true, name: "Chủ" },
};
const strangerSession = {
  user: { id: "u2", email: "stranger@example.com", emailVerified: true, name: "Lạ" },
};
const unverifiedOwner = {
  user: { id: "u3", email: "owner@example.com", emailVerified: false, name: null },
};

beforeEach(() => {
  getSession.mockReset();
  redirectMock.mockClear();
});

describe("requireOwner", () => {
  it("redirects to /login without a session", async () => {
    getSession.mockResolvedValue(null);
    await expect(requireOwner()).rejects.toThrow("NEXT_REDIRECT:/login");
  });
  it("redirects another user's session and never returns it", async () => {
    getSession.mockResolvedValue(strangerSession);
    await expect(requireOwner()).rejects.toThrow("NEXT_REDIRECT:/login?error=forbidden");
  });
  it("redirects an owner-email session whose email is unverified", async () => {
    getSession.mockResolvedValue(unverifiedOwner);
    await expect(requireOwner()).rejects.toThrow("NEXT_REDIRECT:/login?error=forbidden");
  });
  it("returns the owner session", async () => {
    getSession.mockResolvedValue(ownerSession);
    await expect(requireOwner()).resolves.toEqual({
      userId: "u1",
      email: "Owner@Example.com",
      name: "Chủ",
    });
  });
});

describe("requireOwnerForAction", () => {
  it("returns UNAUTHORIZED / FORBIDDEN / ok", async () => {
    getSession.mockResolvedValueOnce(null);
    expect(await requireOwnerForAction()).toMatchObject({
      ok: false,
      error: { code: "UNAUTHORIZED" },
    });
    getSession.mockResolvedValueOnce(strangerSession);
    expect(await requireOwnerForAction()).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
    getSession.mockResolvedValueOnce(ownerSession);
    expect(await requireOwnerForAction()).toMatchObject({ ok: true });
  });
});

describe("requireOwnerForRoute", () => {
  it("returns 401 with private, no-store and no data", async () => {
    getSession.mockResolvedValue(null);
    const r = await requireOwnerForRoute();
    if (r.ok) throw new Error("expected denial");
    expect(r.response.status).toBe(401);
    expect(r.response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await r.response.json()).toEqual({
      error: { code: "UNAUTHORIZED", message: "Bạn cần đăng nhập." },
    });
  });
  it("returns 403 for another user", async () => {
    getSession.mockResolvedValue(strangerSession);
    const r = await requireOwnerForRoute();
    if (r.ok) throw new Error("expected denial");
    expect(r.response.status).toBe(403);
    expect(r.response.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it("passes the owner", async () => {
    getSession.mockResolvedValue(ownerSession);
    const r = await requireOwnerForRoute();
    expect(r.ok).toBe(true);
  });
});
