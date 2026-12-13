/** View-model Tổng quan (Đợt 1). */
import type { CategorySpendComparisonVM, OverviewVM, TimeFilter } from "@/contracts";
import { resolveTimeFilter, shiftTimeFilter } from "@/contracts";
import { addDays, diffDays, minDate, rangeContains, type LocalDate } from "@/domain/dates";
import { yen } from "@/domain/money";
import { spendingByCategory, sumMap } from "@/domain/spending";
import { advanceSummary, lineVMs } from "./budget";
import {
  actualSeries,
  cashflowCore,
  forecastSeries,
  resolveFilter,
  shortfallVM,
  upcomingPlanned,
} from "./cashflow";
import { computeBudget, resolvePeriod, type DataSet } from "./dataset";
import { budgetPeriodRefVM, categoryRef, compare, periodRefVM, rangeVM } from "./refs";

export function buildOverviewVM(ds: DataSet, today: LocalDate, time?: TimeFilter): OverviewVM {
  const ctx = { payDay: ds.settings.payDay };
  const filter = resolveFilter(ds, today, time);
  const core = cashflowCore(ds, today);

  // Chi tiêu: phần đã trôi qua của khoảng lọc, so với cùng số ngày đầu kỳ trước cùng loại.
  const elapsedDays = Math.max(0, diffDays(filter.elapsed.start, filter.elapsed.endExclusive));
  const prevFull = resolveTimeFilter(shiftTimeFilter(filter.time, -1, ctx), ctx);
  const prevRange = {
    start: prevFull.start,
    endExclusive: minDate(addDays(prevFull.start, elapsedDays), prevFull.endExclusive),
  };
  const spentNow = spendingByCategory(ds.ledger, filter.elapsed);
  const spentPrev = spendingByCategory(ds.ledger, prevRange);
  const byCategory: CategorySpendComparisonVM[] = ds.categories
    .filter((c) => c.kind === "expense")
    .map((c) => ({
      category: categoryRef(c),
      ...compare(spentNow.get(c.id) ?? yen(0), spentPrev.get(c.id) ?? yen(0)),
    }))
    .filter((c) => c.current !== 0 || c.previous !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || b.current - a.current);

  let income = 0;
  for (const t of ds.ledger)
    if (t.type === "income" && rangeContains(filter.elapsed, t.date)) income += t.amount;

  // Ngân sách: kỳ đã lưu chứa ngày neo của bộ lọc (D4a); chưa tạo → xem trước theo mặc định.
  const budgetPeriod = resolvePeriod(ds, filter.anchor);
  const comp = computeBudget(ds, budgetPeriod);
  const lines = lineVMs(ds, comp);

  return {
    today,
    period: periodRefVM(ds, core.period, today),
    nextPayday: core.nextPayday,
    daysUntilPayday: diffDays(today, core.nextPayday),
    filter: { time: filter.time, range: rangeVM(ds, filter.range, today), anchor: filter.anchor },
    headline: {
      availableUntilPayday: core.available.amount,
      currentBalance: core.currentBalance,
      lowestProjected: core.forecast.lowest,
    },
    shortfall: shortfallVM(core),
    spending: {
      range: rangeVM(ds, filter.elapsed, today),
      thisPeriod: compare(sumMap(spentNow), sumMap(spentPrev)),
      previousPeriod: rangeVM(ds, prevRange, today),
      byCategory,
    },
    incomeInRange: yen(income),
    cashflowSeries: [...actualSeries(ds, filter.elapsed), ...forecastSeries(core)],
    budget: {
      period: budgetPeriodRefVM(ds, budgetPeriod, today),
      isPreview: !budgetPeriod.row,
      lines,
      totals: {
        adjustedLimit: comp.totals.adjustedLimit,
        spent: comp.totals.spent,
        remaining: comp.totals.remaining,
      },
      overspentCount: lines.filter((l) => l.status === "over").length,
    },
    advanceSummary: advanceSummary(ds, budgetPeriod, today),
    upcoming: upcomingPlanned(ds, today, core.nextPayday),
    isEmpty: ds.ledger.length === 0,
  };
}
