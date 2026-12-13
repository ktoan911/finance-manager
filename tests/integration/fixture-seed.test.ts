import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { buildFixture, FIXTURE_KEYS, FX } from "@/fixtures";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

let t: TestDb | undefined;
afterEach(() => t?.cleanup());

describe("fixture satisfies every DB constraint", () => {
  it.each(["2026-12-13", "2026-12-25", "2027-02-27"] as const)(
    "seeds for today=%s",
    async (today) => {
      t = await createTestDb();
      const fx = buildFixture(today);
      await insertFixture(t.db, fx);
      const txs = await t.db.select().from(s.transactions);
      expect(txs).toHaveLength(fx.transactions.length);
      const dining = await t.db
        .select()
        .from(s.categories)
        .where(eq(s.categories.id, FX.categories.dining));
      expect(dining[0]?.defaultLimit).toBe(30_000);

      // Gửi lại advance cùng khóa idempotency → bị UNIQUE chặn (D5/D6).
      const advance = fx.budgetMovements.find((m) => m.idempotencyKey === FIXTURE_KEYS.advanceA)!;
      await expect(
        t.db.insert(s.budgetMovements).values({ ...advance, id: "mv_retry" }),
      ).rejects.toThrow();

      // reset rồi nạp lại không lỗi.
      await insertFixture(t.db, fx, { reset: true });
      expect(await t.db.select().from(s.budgetMovements)).toHaveLength(2);
    },
  );
});
