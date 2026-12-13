/**
 * Kịch bản 11 · Lọc giao dịch theo ngày/tài khoản/danh mục, khoảng nửa mở (spec §4, §6 Đợt 1 mục 2; D4).
 * Kịch bản 12 · Lưu trữ tài khoản/danh mục có lịch sử; không có đường xóa cứng (D5).
 */
import { describe, expect, it } from "vitest";
import * as accountActions from "@/server/actions/accounts";
import * as categoryActions from "@/server/actions/categories";
import { archiveAccount } from "@/server/actions/accounts";
import { archiveCategory } from "@/server/actions/categories";
import { createTransaction } from "@/server/actions/transactions";
import { getAccounts } from "@/server/queries/accounts";
import { listTransactions } from "@/server/queries/transactions";
import { getSettings } from "@/server/queries/settings";
import { addExpense, expectOk, key, onboard, setToday, withFreshDb } from "./support/app";

withFreshDb();

describe("11 · Lọc giao dịch (nửa mở)", () => {
  it("theo kỳ lương, khoảng tùy chọn, tài khoản, danh mục (cả dòng tách), loại", async () => {
    setToday("2026-12-27");
    const ids = await onboard();
    const t = async (date: string, accountId: string, categoryId: string, amount: number) =>
      (await addExpense({ date, accountId, categoryId, amount })).id;
    const d1124 = await t("2026-11-24", ids.acc.cash, ids.cat.dining, 1_124); // kỳ trước
    const d1125 = await t("2026-11-25", ids.acc.bank, ids.cat.dining, 1_125); // ngày đầu kỳ
    const d1224 = await t("2026-12-24", ids.acc.cash, ids.cat.groceries, 1_224); // ngày cuối kỳ
    const d1225 = await t("2026-12-25", ids.acc.bank, ids.cat.dining, 1_225); // ngày lương = kỳ mới
    const split = expectOk(
      await createTransaction({
        moneyEpoch: 0,
        type: "expense",
        idempotencyKey: key(),
        date: "2026-12-01",
        accountId: ids.acc.bank,
        amount: 5_000,
        splits: [
          { categoryId: ids.cat.groceries, amount: 3_000 },
          { categoryId: ids.cat.shopping, amount: 2_000 },
        ],
      }),
    ).transaction.id;

    const idsOf = (vm: { items: { id: string }[] }) => vm.items.map((i) => i.id).sort();

    const period = await listTransactions({ time: { kind: "payPeriod", anchor: "2026-12-01" } });
    expect(period.range).toMatchObject({
      start: "2026-11-25",
      endExclusive: "2026-12-25",
      lastDay: "2026-12-24",
    });
    expect(idsOf(period)).toEqual([d1125, d1224, split].sort());
    expect(period.totals.spending).toBe(1_125 + 1_224 + 5_000);

    const custom = await listTransactions({
      time: { kind: "custom", start: "2026-11-24", endExclusive: "2026-11-25" },
    });
    expect(idsOf(custom)).toEqual([d1124]);

    const next = await listTransactions({ time: { kind: "payPeriod", anchor: "2026-12-25" } });
    expect(idsOf(next)).toEqual([d1225]);

    const byAccount = await listTransactions({
      time: { kind: "payPeriod", anchor: "2026-12-01" },
      accountId: ids.acc.cash,
    });
    expect(idsOf(byAccount)).toEqual([d1224]);

    const byCategory = await listTransactions({
      time: { kind: "payPeriod", anchor: "2026-12-01" },
      categoryId: ids.cat.shopping,
    });
    expect(idsOf(byCategory)).toEqual([split]); // khớp nhờ dòng tách

    const byType = await listTransactions({
      time: { kind: "payPeriod", anchor: "2026-12-01" },
      type: "income",
    });
    expect(byType.items).toHaveLength(0);
  });
});

describe("12 · Lưu trữ thay vì xóa", () => {
  it("tài khoản/danh mục có lịch sử lưu trữ được; lịch sử còn nguyên; không dùng cho giao dịch mới", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const tx = await addExpense({
      date: "2026-12-01",
      accountId: ids.acc.cash,
      categoryId: ids.cat.dining,
      amount: 1_000,
    });

    const accountsBefore = await getAccounts();
    expect(accountsBefore.accounts.find((a) => a.id === ids.acc.cash)?.hasHistory).toBe(true);

    const archivedAccount = expectOk(await archiveAccount({ id: ids.acc.cash }), "archiveAccount");
    expect(archivedAccount.account.archived).toBe(true);
    const archivedCategory = expectOk(
      await archiveCategory({ id: ids.cat.dining }),
      "archiveCategory",
    );
    expect(archivedCategory.category.archived).toBe(true);

    // Lịch sử vẫn còn và vẫn đọc được.
    const list = await listTransactions({ time: { kind: "payPeriod", anchor: "2026-12-13" } });
    expect(list.items.map((i) => i.id)).toContain(tx.id);
    const accounts = await getAccounts();
    const cash = accounts.accounts.find((a) => a.id === ids.acc.cash);
    expect(cash).toMatchObject({ archived: true, balance: 19_000 });
    // Tài khoản đã lưu trữ không còn trong tổng thanh khoản (D7).
    expect(accounts.totals.liquid).toBe(300_000);
    expect(
      (await getSettings()).categories.find((c) => c.id === ids.cat.dining)?.archivedAt,
    ).not.toBeNull();

    // Không dùng được cho giao dịch mới.
    const onArchivedAccount = await createTransaction({
      moneyEpoch: 0,
      type: "expense",
      idempotencyKey: key(),
      date: "2026-12-05",
      accountId: ids.acc.cash,
      amount: 500,
      splits: [{ categoryId: ids.cat.groceries, amount: 500 }],
    });
    expect(onArchivedAccount.ok ? "ok" : onArchivedAccount.error.code).toBe("ARCHIVED");
    const onArchivedCategory = await createTransaction({
      moneyEpoch: 0,
      type: "expense",
      idempotencyKey: key(),
      date: "2026-12-05",
      accountId: ids.acc.bank,
      amount: 500,
      splits: [{ categoryId: ids.cat.dining, amount: 500 }],
    });
    expect(onArchivedCategory.ok ? "ok" : onArchivedCategory.error.code).toBe("ARCHIVED");

    // Khôi phục được.
    expect(
      expectOk(await archiveAccount({ id: ids.acc.cash, archived: false })).account.archived,
    ).toBe(false);
  });

  it("không có action xóa cứng tài khoản/danh mục (chỉ lưu trữ)", () => {
    const names = [...Object.keys(accountActions), ...Object.keys(categoryActions)];
    expect(names.filter((n) => /delete|remove|destroy/i.test(n))).toEqual([]);
  });
});
