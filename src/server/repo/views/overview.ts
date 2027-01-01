/** View-model Tổng quan (Đợt 1). */
import type { CategorySpendComparisonVM, OverviewVM, TimeFilter } from "@/contracts";
import { negativeBalanceWarnings } from "@/domain/cashflow";
import { addDays, diffDays, minDate, rangeContains, type LocalDate } from "@/domain/dates";
import { yen } from "@/domain/money";
import { spendingByCategory, spendingByDay, sumMap } from "@/domain/spending";
import type { Executor } from "../executor";
import { advanceSummary, budgetSpan, lineVMs } from "./budget";
import {
  actualSeries,
  cashflowCore,
  cashflowSpan,
  forecastSeries,
  paydayShiftedFrom,
  shortfallVM,
  upcomingPlanned,
} from "./cashflow";
import { readWorkCalendar } from "../work-calendar";
import { coverage, filterNav, resolveFilter } from "./filter";
import { computeBudget, coverRanges, loadDataSet, resolvePeriod } from "./dataset";
import { budgetPeriodRefVM, categoryRef, compare, periodRefVM, rangeVM } from "./refs";

export async function buildOverviewVM(
  ex: Executor,
  today: LocalDate,
  time?: TimeFilter,
): Promise<OverviewVM> {
  // Chỉ nạp giao dịch trong khoảng trang cần: kỳ lọc + cùng mốc kỳ trước + kỳ ngân sách (và kỳ kế)
  // + hôm nay → hết tầm dự báo (BE-3).
  const ds = await loadDataSet(ex, today, (c) => {
    const f = resolveFilter(c, today, time);
    return coverRanges([f.elapsed, f.previous, budgetSpan(c, f.anchor)], cashflowSpan(c, today));
  });
  const filter = resolveFilter(ds, today, time);
  const core = cashflowCore(ds, today);
  const archivedIds = new Set(ds.cashflowAccounts.filter((a) => a.archived).map((a) => a.id));

  // Chi tiêu: phần đã trôi qua của khoảng lọc, so với cùng số ngày đầu kỳ trước cùng loại.
  const elapsedDays = Math.max(0, diffDays(filter.elapsed.start, filter.elapsed.endExclusive));
  const prevRange = {
    start: filter.previous.start,
    endExclusive: minDate(
      addDays(filter.previous.start, elapsedDays),
      filter.previous.endExclusive,
    ),
  };
  const spentNow = spendingByCategory(ds.ledger, filter.elapsed);
  const spentToday = spendingByCategory(ds.ledger, {
    start: today,
    endExclusive: addDays(today, 1),
  });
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
  const workCalendar = await readWorkCalendar(ex);
  const lines = lineVMs(ds, comp);

  return {
    today,
    period: periodRefVM(ds, core.period, today),
    nextPayday: core.nextPayday,
    paydayShiftedFrom: paydayShiftedFrom(core),
    daysUntilPayday: diffDays(today, core.nextPayday),
    filter: {
      time: filter.time,
      range: rangeVM(ds, filter.range, today),
      anchor: filter.anchor,
      // Kỳ so sánh thực tế là cùng số ngày đầu kỳ trước: độ phủ tính trên khoảng đó.
      nav: {
        ...filterNav(ds, filter),
        previousPeriodHasData: coverage(prevRange, ds.dataStartDate),
      },
    },
    headline: {
      availableUntilPayday: core.available.amount,
      currentBalance: core.currentBalance,
      lowestProjected: core.forecast.lowest,
    },
    shortfall: shortfallVM(core),
    accountWarnings: negativeBalanceWarnings(
      core.accountBalances.map((b) => ({
        id: b.accountId,
        name: b.name,
        type: b.type,
        balance: b.balance,
        archived: archivedIds.has(b.accountId),
      })),
      ds.settings.currency,
    ),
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
    spentToday: [...spentToday].map(([categoryId, amount]) => ({ categoryId, amount })),
    spentByDay: spendingByDay(ds.ledger, {
      start: minDate(budgetPeriod.shape.start, today),
      endExclusive: addDays(today, 1),
    }),
    workCalendar,
    upcoming: upcomingPlanned(ds, today, core.nextPayday),
    isEmpty: !ds.hasTransactions,
  };
}
