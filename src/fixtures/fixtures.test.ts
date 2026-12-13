import { describe, expect, it } from "vitest";
import { transactionListQuerySchema } from "@/contracts";
import { addDays, type LocalDate } from "@/domain/dates";
import { formatYen } from "@/domain/money";
import {
  FX,
  buildFixture,
  fixtureAccountsVM,
  fixtureBudgetAmounts,
  fixtureBudgetPeriodVM,
  fixtureCashflowVM,
  fixtureOverviewVM,
  fixtureSettingsVM,
  fixtureTransactionListVM,
} from "./index";

// Nhiều "hôm nay": giữa kỳ, đúng ngày lương, ngay trước ngày lương, qua năm, tháng 2.
const TODAYS: LocalDate[] = [
  "2026-12-13",
  "2026-11-25",
  "2026-12-24",
  "2026-12-25",
  "2027-01-05",
  "2027-02-27",
];

describe.each(TODAYS)("buildFixture(%s)", (today) => {
  const fx = buildFixture(today);

  it("is deterministic", () => {
    expect(buildFixture(today)).toEqual(fx);
  });

  it("only has real transactions up to today and consistent splits", () => {
    for (const t of fx.transactions) expect(t.date <= today).toBe(true);
    for (const t of fx.transactions) {
      const splits = fx.transactionSplits.filter((s) => s.transactionId === t.id);
      if (t.type === "transfer" || t.type === "adjustment") expect(splits).toHaveLength(0);
      else expect(splits.reduce((a, s) => a + s.amount, 0)).toBe(t.amount);
    }
  });

  it("uses fictional names only (D11)", () => {
    expect(fx.accounts.map((a) => a.name)).toEqual([
      "Tiền mặt",
      "Ngân hàng chính",
      "PASMO",
      "Thẻ tín dụng",
    ]);
    const names = fx.categories.map((c) => c.name);
    for (const n of [
      "Tiền nhà",
      "Ăn ngoài",
      "Siêu thị",
      "Tàu điện",
      "Mua sắm",
      "Tiện ích",
      "Thu nhập",
    ]) {
      expect(names).toContain(n);
    }
  });

  it("contains the mandatory D6 case: A dining 36.000 / 0, B dining 26.000", () => {
    const a = fixtureBudgetAmounts(fx, fx.periods.current.start).get(FX.categories.dining);
    expect(a).toMatchObject({
      base: 30_000,
      transferIn: 2_000,
      advanceIn: 4_000,
      adjustedLimit: 36_000,
      spent: 36_000,
      remaining: 0,
    });
    const b = fixtureBudgetAmounts(fx, fx.periods.next.start).get(FX.categories.dining);
    expect(b).toMatchObject({ base: 30_000, advanceOut: 4_000, remaining: 26_000 });
  });

  it("overview shows 'Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000'", () => {
    const vm = fixtureOverviewVM(fx);
    expect(vm.advanceSummary).not.toBeNull();
    const s = vm.advanceSummary!;
    expect(
      `Bù kỳ sau ${formatYen(s.owedToNextPeriod)} · Kỳ sau còn ${formatYen(s.nextPeriodRemaining)}`,
    ).toBe("Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000");
    expect(vm.period.start).toBe(fx.periods.current.start);
    expect(vm.nextPayday).toBe(fx.periods.current.endExclusive);
    // Ba con số chính tách riêng.
    expect(typeof vm.headline.availableUntilPayday).toBe("number");
    expect(typeof vm.headline.currentBalance).toBe("number");
    expect(vm.headline.lowestProjected.date >= today).toBe(true);
  });

  it("overview time filter: spending follows the filter, budget follows the anchor (D4a)", () => {
    const month = fixtureOverviewVM(fx, { kind: "month", anchor: today });
    expect(month.filter.time.kind).toBe("month");
    expect(month.spending.range.start).toBe(today.slice(0, 8) + "01");
    expect(month.budget.period.start).toBe(fx.periods.current.start);
    expect(month.headline).toEqual(fixtureOverviewVM(fx).headline);
    const far = fixtureOverviewVM(fx, {
      kind: "payPeriod",
      anchor: addDays(fx.periods.next.endExclusive, 40),
    });
    expect(far.budget.isPreview).toBe(true);
    expect(far.budget.period.status).toBe("not_created");
    expect(far.advanceSummary).toBeNull();
  });

  it("budget page carries the same advance summary; accounts count pending plans", () => {
    const vm = fixtureBudgetPeriodVM(fx);
    expect(vm.advanceSummary?.owedToNextPeriod).toBe(4_000);
    expect(vm.advanceSummary?.nextPeriodRemaining).toBe(26_000);
    const bank = fixtureAccountsVM(fx).accounts.find((a) => a.id === FX.accounts.bank)!;
    expect(bank.pendingPlannedCount).toBe(
      fx.plannedItems.filter((p) => p.accountId === FX.accounts.bank && p.status === "planned")
        .length,
    );
    expect(bank.pendingPlannedCount).toBeGreaterThan(0);
  });

  it("cashflow history follows the filter only", () => {
    const cf = fixtureCashflowVM(fx, { kind: "week", anchor: today });
    const actual = cf.series.filter((p) => p.kind === "actual");
    expect(actual[0]?.date).toBe(cf.historyRange.start);
    expect(actual.at(-1)?.date).toBe(today);
    expect(cf.availableUntilPayday).toBe(fixtureCashflowVM(fx).availableUntilPayday);
  });

  it("cashflow components add up and exclude the next payday (half-open)", () => {
    const cf = fixtureCashflowVM(fx);
    expect(cf.components.reduce((a, c) => a + c.amount, 0)).toBe(cf.availableUntilPayday);
    expect(cf.components.some((c) => c.plannedItemId === "plan_salary_B")).toBe(false);
    expect(cf.components.some((c) => c.plannedItemId === "plan_bonus_A")).toBe(false); // chưa xác nhận
    expect(cf.components.some((c) => c.plannedItemId === "plan_cancelled_A")).toBe(false);
    const forecast = cf.series.filter((p) => p.kind === "forecast");
    expect(forecast[0]?.date).toBe(today);
    expect(forecast.at(-1)?.date).toBe(addDays(cf.horizonEndExclusive, -1));
    expect(Math.min(...forecast.map((p) => p.balance))).toBe(cf.lowestPoint.balance);
  });

  it("credit card: swipes are expenses, payments are transfers, not spending", () => {
    const list = fixtureTransactionListVM(
      fx,
      transactionListQuerySchema.parse({
        time: { kind: "custom", start: fx.periods.previous.start, endExclusive: addDays(today, 1) },
        pageSize: 200,
      }),
    );
    const cardPayments = list.items.filter(
      (t) => t.type === "transfer" && t.toAccount?.id === FX.accounts.card,
    );
    expect(cardPayments.length).toBeGreaterThanOrEqual(1);
    const pasmoTopUps = list.items.filter(
      (t) => t.type === "transfer" && t.toAccount?.id === FX.accounts.pasmo,
    );
    expect(pasmoTopUps.length).toBeGreaterThanOrEqual(2);
    const spending = list.items.reduce(
      (s, t) => s + (t.type === "expense" ? t.amount : t.type === "refund" ? -t.amount : 0),
      0,
    );
    expect(list.totals.spending).toBe(spending);
  });

  it("accounts: card balance is debt, liquid total excludes it", () => {
    const vm = fixtureAccountsVM(fx);
    const card = vm.accounts.find((a) => a.id === FX.accounts.card)!;
    expect(card.includeInCashflow).toBe(false);
    expect(vm.totals.liquid).toBe(
      vm.accounts.filter((a) => a.includeInCashflow).reduce((s, a) => s + a.balance, 0),
    );
  });

  it("budget page: current period exists, a far future one is a preview (D6a)", () => {
    const current = fixtureBudgetPeriodVM(fx);
    expect(current.isPreview).toBe(false);
    expect(current.period.status).toBe("open");
    const dining = current.lines.find((l) => l.category.id === FX.categories.dining)!;
    expect(dining.adjustedLimit).toBe(36_000);
    const future = fixtureBudgetPeriodVM(fx, addDays(fx.periods.next.endExclusive, 40));
    expect(future.isPreview).toBe(true);
    expect(future.period.status).toBe("not_created");
    expect(
      future.setup?.previewAllocations.find((a) => a.category.id === FX.categories.dining)?.amount,
    ).toBe(30_000);
  });

  it("settings expose default limits and forecastExtraDays", () => {
    const vm = fixtureSettingsVM(fx, { email: "owner@example.com", name: null });
    expect(vm.settings.forecastExtraDays).toBe(14);
    expect(vm.categories.find((c) => c.id === FX.categories.dining)?.defaultLimit).toBe(30_000);
    expect(vm.categories.find((c) => c.id === FX.categories.income)?.defaultLimit).toBeNull();
  });
});
