import { vi } from "vitest";
import type { Db } from "@/db/create-client";

/** Trạng thái dùng chung giữa mock (setup.ts) và kịch bản. */
export const harness = {
  auth: { mode: "owner" as "owner" | "anon" },
  db: null as Db | null,
  getDb: vi.fn(async (): Promise<Db> => {
    if (!harness.db) throw new Error("acceptance: chưa tạo DB cho test này");
    return harness.db;
  }),
};
