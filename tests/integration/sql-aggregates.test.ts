/**
 * BE-3: các tổng hợp ở SQL phải khớp đúng quy tắc domain (D5) và đường nạp theo khoảng phải cho
 * cùng số liệu như nạp toàn bộ.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDb } from "@/db/create-client";
import type { LocalDate } from "@/domain/dates";
import { addDays } from "@/domain/dates";
import { spendingByCategory } from "@/domain/spending";
import { accountBalances } from "@/domain/transactions";
import { buildFixture } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { transactionsRepo, withWriteTransaction } from "@/server/repo";
import { toCashflowAccount } from "@/server/repo/mappers";
import { loadDataSet } from "@/server/repo/views";
import { createTestDb, type TestDb } from "../support/test-db";

const TODAY = "2026-12-13" as LocalDate;
let t: TestDb;
beforeEach(async () => {
  t = await createTestDb();
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

describe("sumEffectsBefore = domain accountBalances", () => {
  it.each(["2026-10-25", "2026-11-10", "2026-12-14", "2027-01-01"])("trước %s", async (d) => {
    const before = d as LocalDate;
    const all = await transactionsRepo.loadLedger(t.db);
    const accounts = (await t.db.query.accounts.findMany()).map(toCashflowAccount);
    const expected = accountBalances(accounts, all, addDays(before, -1));
    const sums = await transactionsRepo.sumEffectsBefore(t.db, before);
    for (const a of accounts) {
      expect(a.openingBalance + (sums.get(a.id) ?? 0), a.id).toBe(expected.get(a.id));
    }
  });

  it("dataset theo khoảng cho cùng số dư và chi tiêu như nạp toàn bộ", async () => {
    const span = { start: "2026-11-25" as LocalDate, endExclusive: "2026-12-25" as LocalDate };
    const ds = await loadDataSet(t.db, TODAY, () => span);
    const all = await transactionsRepo.loadLedger(t.db);
    const accounts = (await t.db.query.accounts.findMany()).map(toCashflowAccount);
    const full = accountBalances(accounts, all, TODAY);
    const scoped = accountBalances(ds.cashflowAccounts, ds.ledger, TODAY);
    expect(scoped).toEqual(full);
    expect(spendingByCategory(ds.ledger, span)).toEqual(spendingByCategory(all, span));
    expect(ds.ledger.every((x) => x.date >= span.start && x.date < span.endExclusive)).toBe(true);
  });
});

describe("pagedTransactionIds: tổng và phân trang ở SQL", () => {
  const range = { start: "2026-10-25" as LocalDate, endExclusive: "2026-12-25" as LocalDate };

  it("tổng khớp domain; trang lấy đúng thứ tự mới nhất trước", async () => {
    const all = (await transactionsRepo.loadLedger(t.db, { range })).sort((a, b) =>
      a.date < b.date ? 1 : a.date > b.date ? -1 : 0,
    );
    const res = await transactionsRepo.pagedTransactionIds(
      t.db,
      { range },
      { limit: 10, offset: 0 },
    );
    expect(res.totalItems).toBe(all.length);
    expect(res.income).toBe(
      all.filter((x) => x.type === "income").reduce((s, x) => s + x.amount, 0),
    );
    const spending = [...spendingByCategory(all, range).values()].reduce((s, v) => s + v, 0);
    expect(res.spending).toBe(spending);
    expect(res.transferCount).toBe(all.filter((x) => x.type === "transfer").length);
    expect(res.ids).toHaveLength(10);
    const page2 = await transactionsRepo.pagedTransactionIds(
      t.db,
      { range },
      { limit: 10, offset: 10 },
    );
    expect(page2.ids.some((id) => res.ids.includes(id))).toBe(false);
  });

  it("lọc danh mục chỉ tính dòng của danh mục; tìm chữ không phân biệt hoa thường có dấu", async () => {
    const all = await transactionsRepo.loadLedger(t.db, { range });
    const dining = "cat_dining";
    const res = await transactionsRepo.pagedTransactionIds(
      t.db,
      { range, categoryId: dining },
      { limit: 100, offset: 0 },
    );
    expect(res.spending).toBe(spendingByCategory(all, range).get(dining));
    const byText = await transactionsRepo.pagedTransactionIds(
      t.db,
      { range, q: "QUÁN CƠM" },
      { limit: 100, offset: 0 },
    );
    expect(byText.totalItems).toBeGreaterThan(0);
    const lower = await transactionsRepo.pagedTransactionIds(
      t.db,
      { range, q: "quán cơm" },
      { limit: 100, offset: 0 },
    );
    expect(lower.ids).toEqual(byText.ids);
  });
});

describe("BE-8: DB bận quá lâu → CONFLICT có nghĩa, không INTERNAL", () => {
  it("hết lượt thử khi client khác giữ khóa ghi", async () => {
    const other = await createDb({ url: t.url });
    const holder = await other.$client.transaction("write");
    try {
      await expect(withWriteTransaction(t.db, async () => 1, { retries: 1 })).rejects.toMatchObject(
        { code: "CONFLICT", message: expect.stringContaining("bận") },
      );
    } finally {
      await holder.rollback();
      other.$client.close();
    }
  });
});
