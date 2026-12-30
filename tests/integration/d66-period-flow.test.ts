/** D66: màn Dòng tiền – tiền vào từ mọi nguồn, đã chi, còn lại, định kỳ sắp tới. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { yen } from "@/domain/money";
import { createRule } from "@/server/repo/recurring-ops";
import type { LocalDate } from "@/domain/dates";
import { createTransaction } from "@/server/repo/transactions";
import { adjustSavings } from "@/server/repo/savings-pool";
import { buildPeriodFlowVM } from "@/server/repo/period-flow";
import { createTestDb, type TestDb } from "../support/test-db";

const TODAY = "2026-12-13" as LocalDate;
const key = () => crypto.randomUUID();
let t: TestDb;
beforeEach(async () => {
  t = await createTestDb();
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

const read = () => buildPeriodFlowVM(t.db, TODAY);
const topUp = (amount: number, date: LocalDate = TODAY) =>
  adjustSavings(
    t.db,
    { idempotencyKey: key(), amount, date, accountId: FX.accounts.bank },
    TODAY,
    "JPY",
  );

describe("buildPeriodFlowVM", () => {
  it("bổ sung Tiết kiệm tự do là tiền vào, gom một nguồn và liệt kê từng khoản", async () => {
    const before = await read();
    for (const n of [60_000, 54_500, 4_000]) await topUp(n);
    const after = await read();
    expect(after.moneyIn - before.moneyIn).toBe(118_500);
    expect(after.remaining - before.remaining).toBe(118_500);
    expect(after.spent).toBe(before.spent);
    const g = after.inSources.find((x) => x.items.some((i) => i.amount === 54_500))!;
    expect(g.source).toBe("Bổ sung Tiết kiệm tự do");
    expect(g.total).toBe(118_500);
    expect(g.items).toHaveLength(3);
  });

  it("chuyển giữa tài khoản của mình không đổi số nào", async () => {
    const before = await read();
    await createTransaction(t.db, {
      type: "transfer",
      date: TODAY,
      amount: 7_000,
      accountId: FX.accounts.bank,
      toAccountId: FX.accounts.cash,
      merchant: null,
      note: null,
      idempotencyKey: key(),
    });
    const after = await read();
    expect([after.moneyIn, after.spent, after.otherOut]).toEqual([
      before.moneyIn,
      before.spent,
      before.otherOut,
    ]);
  });

  it("khoản ghi trước cho ngày sau hôm nay chưa tính; lấy ra trừ vào còn lại, không phải chi", async () => {
    const before = await read();
    await topUp(9_000, "2026-12-20" as LocalDate);
    expect((await read()).moneyIn).toBe(before.moneyIn);
    await topUp(50_000);
    await topUp(-1_000);
    const after = await read();
    expect(after.spent).toBe(before.spent);
    expect(after.otherOut - before.otherOut).toBe(1_000);
    expect(after.remaining).toBe(after.moneyIn - after.spent - after.otherOut);
  });

  it("tổng theo nguồn khớp tổng tiền vào", async () => {
    const vm = await read();
    expect(vm.moneyIn).toBeGreaterThan(0);
    expect(vm.inSources.reduce((a, g) => a + g.total, 0)).toBe(vm.moneyIn);
    expect(vm.otherOutSources.reduce((a, g) => a + g.total, 0)).toBe(vm.otherOut);
  });

  it("định kỳ sắp tới: thu và chi đến hết ngày đầu kỳ sau, không lấy lần xa hơn, không trùng", async () => {
    const rule = (over: Partial<Parameters<typeof createRule>[1]>, materialize: boolean) =>
      createRule(
        t.db,
        {
          moneyEpoch: 0,
          idempotencyKey: key(),
          kind: "bill",
          name: "Tiền nhà",
          amount: yen(60_000),
          accountId: FX.accounts.bank,
          categoryId: FX.categories.utilities,
          frequency: { kind: "monthly", dayOfMonth: 20 },
          startDate: TODAY,
          endDate: null,
          autoConfirm: false,
          note: null,
          ...over,
        },
        TODAY,
        { materialize },
      );
    await rule({}, true);
    await rule({ name: "Internet", frequency: { kind: "monthly", dayOfMonth: 27 } }, false);
    await rule(
      {
        kind: "salary",
        name: "Lương",
        amount: yen(280_000),
        categoryId: FX.categories.income,
        frequency: { kind: "payday" },
        autoConfirm: true,
      },
      false,
    );
    const vm = await read();
    expect(vm.upcomingUntil).toBe("2026-12-25");
    expect(vm.upcoming.map((u) => [u.label, u.direction, u.date, u.amount])).toEqual([
      ["Tiền nhà", "out", "2026-12-20", 60_000],
      ["Lương", "in", "2026-12-25", 280_000],
    ]);
  });
});
