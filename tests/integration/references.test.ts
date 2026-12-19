/**
 * D46 (kiểm thử POT-01): xóa cứng tự kiểm tham chiếu, không phụ thuộc `PRAGMA foreign_keys` (Turso
 * tắt mặc định), và kiểm tra toàn vẹn dữ liệu chỉ đọc.
 */
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as w3 from "@/db/import-schema";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import { buildFixture } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import * as accountsRepo from "@/server/repo/accounts";
import * as categoriesRepo from "@/server/repo/categories";
import { withWriteTransaction } from "@/server/repo/executor";
import { checkDataIntegrity, foreignKeysTo } from "@/server/repo/references";
import { createTestDb, type TestDb } from "../support/test-db";

const TODAY = "2026-12-15" as LocalDate;
let t: TestDb;

beforeEach(async () => {
  t = await createTestDb();
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

const newAccount = (name: string) =>
  withWriteTransaction(t.db, (tx) =>
    accountsRepo.createAccount(tx, { name, type: "cash", openingBalance: 0, openingDate: TODAY }),
  );
const newCategory = (name: string) =>
  withWriteTransaction(t.db, (tx) =>
    categoriesRepo.createCategory(tx, { name, kind: "expense", spendingGroup: "essential" }),
  );

describe("D46: xóa cứng tự kiểm tham chiếu", () => {
  it("đọc được khóa ngoại từ schema (cả CASCADE lẫn RESTRICT)", async () => {
    const refs = await foreignKeysTo(t.db, "accounts");
    const actions = new Set(refs.map((r) => r.onDelete.toUpperCase()));
    expect(actions.has("CASCADE")).toBe(true);
    expect(actions.has("RESTRICT")).toBe(true);
    expect(refs.some((r) => r.tbl === "transactions" && r.col === "account_id")).toBe(true);
  });

  for (const fk of ["ON", "OFF"] as const) {
    it(`PRAGMA foreign_keys = ${fk}: dòng con CASCADE bị xóa theo, tham chiếu RESTRICT chặn xóa`, async () => {
      await t.db.run(sql.raw(`PRAGMA foreign_keys = ${fk}`));
      const acc = await newAccount(`Ví ${fk}`);
      const cat = await newCategory(`Danh mục ${fk}`);
      await t.db.insert(w3.categoryRules).values([
        {
          name: "Theo tài khoản",
          matchType: "contains",
          pattern: "abc",
          categoryId: cat.id,
          accountId: acc.id,
          priority: 1,
        },
        {
          name: "Chuyển",
          matchType: "contains",
          pattern: "pasmo",
          kind: "transfer",
          transferAccountId: acc.id,
          priority: 2,
        },
      ]);

      // Danh mục đang được quy tắc dùng (RESTRICT) ⇒ không xóa được.
      await expect(
        withWriteTransaction(t.db, (tx) => categoriesRepo.deleteCategory(tx, cat.id)),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      // Tài khoản chỉ bị quy tắc tham chiếu kiểu CASCADE ⇒ xóa được, quy tắc đi theo.
      await withWriteTransaction(t.db, (tx) => accountsRepo.deleteAccount(tx, acc.id));
      expect(
        await t.db
          .select()
          .from(s.accounts)
          .where(sql`${s.accounts.id} = ${acc.id}`),
      ).toHaveLength(0);
      const left = await t.db.select().from(w3.categoryRules);
      expect(left.some((r) => r.accountId === acc.id || r.transferAccountId === acc.id)).toBe(
        false,
      );

      // Quy tắc đã đi ⇒ danh mục giờ xóa được.
      await withWriteTransaction(t.db, (tx) => categoriesRepo.deleteCategory(tx, cat.id));
      expect((await checkDataIntegrity(t.db)).orphanRows).toBe(0);
    });
  }
});

describe("D46: kiểm tra toàn vẹn dữ liệu", () => {
  it("dữ liệu mẫu nhất quán", async () => {
    expect(await checkDataIntegrity(t.db)).toEqual({
      orphanRows: 0,
      orphanTables: [],
      splitMismatches: 0,
      overlappingPeriods: 0,
    });
  });

  it("phát hiện dòng mồ côi, tổng dòng tách lệch và kỳ chồng lấn", async () => {
    await t.db.run(sql`PRAGMA foreign_keys = OFF`);
    await t.db.run(
      sql`INSERT INTO category_rules (id, name, match_type, pattern, category_id, priority, created_at, updated_at)
          VALUES ('rule-orphan', 'x', 'contains', 'x', 'no-such-category', 1, 0, 0)`,
    );
    const [tx] = await t.db
      .select({ id: s.transactions.id, amount: s.transactions.amount })
      .from(s.transactions)
      .where(sql`${s.transactions.type} = 'expense' AND ${s.transactions.deletedAt} IS NULL`)
      .limit(1);
    await t.db.run(sql`UPDATE transactions SET amount = amount + 1 WHERE id = ${tx!.id}`);
    await t.db.run(
      sql`INSERT INTO budget_periods (id, start, end_exclusive, mode, created_at) VALUES
          ('ov-a', '2099-01-01', '2099-03-01', 'calendar_month', 0),
          ('ov-b', '2099-02-01', '2099-04-01', 'calendar_month', 0)`,
    );
    const r = await checkDataIntegrity(t.db);
    expect(r.orphanRows).toBeGreaterThanOrEqual(1);
    expect(r.orphanTables).toContain("category_rules");
    expect(r.splitMismatches).toBe(1);
    expect(r.overlappingPeriods).toBe(1);
  });
});
