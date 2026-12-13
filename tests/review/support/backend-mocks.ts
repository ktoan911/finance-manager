/**
 * Mock dùng chung cho test review gọi server action/query thật (giống bộ nghiệm thu).
 * Mỗi file test phải gọi `vi.mock(...)` bằng các factory ở đây (vi.mock được hoist theo file).
 */
import { vi } from "vitest";
import type { Db } from "@/db/create-client";

export const state = {
  /** Danh sách client; `getDb()` trả lần lượt (round-robin) để mô phỏng nhiều instance. */
  dbs: [] as Db[],
  next: 0,
  getDb: vi.fn(async (): Promise<Db> => {
    const db = state.dbs[state.next % Math.max(1, state.dbs.length)];
    state.next++;
    if (!db) throw new Error("review: chưa có DB");
    return db;
  }),
};

export const ownerMock = () => {
  const session = { userId: "owner-1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: async () => session,
    requireOwnerForAction: async () => ({ ok: true, session }),
    requireOwnerForRoute: async () => ({ ok: true, session }),
  };
};

export const nextCacheMock = () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  refresh: vi.fn(),
});
