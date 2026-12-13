/**
 * Thiết lập chung cho bộ nghiệm thu (setupFiles: áp cho mọi file `.acc.ts`).
 *
 * - Cổng chủ sở hữu được mock như tests/auth: `auth.mode = "owner"` (mặc định) hoặc `"anon"`.
 * - `getDb()` (`@/db/client`, theo docs/contracts.md §7) trả DB libSQL của test hiện tại; là `vi.fn`
 *   để kịch bản 13 kiểm "không chạm dữ liệu".
 * - `next/cache`, `next/headers`, `next/navigation` được thay bằng bản không cần runtime Next.
 */
import { vi } from "vitest";

vi.mock("@/server/auth/require-owner", async () => {
  const { harness } = await import("./state");
  const session = { userId: "owner-1", email: "owner@example.com", name: "Chủ sở hữu" };
  const denied = { code: "UNAUTHORIZED" as const, message: "Bạn cần đăng nhập." };
  return {
    requireOwner: vi.fn(async () => {
      if (harness.auth.mode === "anon") throw new Error("NEXT_REDIRECT:/login");
      return session;
    }),
    requireOwnerForAction: vi.fn(async () =>
      harness.auth.mode === "anon" ? { ok: false, error: denied } : { ok: true, session },
    ),
    requireOwnerForRoute: vi.fn(async () =>
      harness.auth.mode === "anon"
        ? { ok: false, response: new Response(JSON.stringify({ error: denied }), { status: 401 }) }
        : { ok: true, session },
    ),
  };
});

vi.mock("@/db/client", async () => {
  const { harness } = await import("./state");
  return { getDb: harness.getDb };
});

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  refresh: vi.fn(),
  unstable_cache: <T>(fn: T) => fn,
  unstable_noStore: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

Object.assign(process.env, {
  NODE_ENV: "test",
  OWNER_EMAIL: "owner@example.com",
  BETTER_AUTH_SECRET: "a".repeat(40),
  BETTER_AUTH_URL: "http://localhost:3000",
  AUTH_DEV_LOGIN: "0",
});
