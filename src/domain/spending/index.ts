/**
 * Chi tiêu theo danh mục (D5): Σ dòng tách expense − Σ dòng tách refund trong khoảng ngày.
 * Transfer (gồm trả thẻ, nạp PASMO) và adjustment không bao giờ tính vào chi tiêu.
 */
import {
  addDays,
  diffDays,
  minDate,
  rangeContains,
  type DateRange,
  type LocalDate,
} from "../dates";
import { yen, type Yen } from "../money";
import type { LedgerTransaction } from "../transactions";

/** Chi tiêu ròng theo danh mục trong `range` (có thể âm nếu hoàn tiền lớn hơn chi trong kỳ). */
export function spendingByCategory(
  transactions: readonly LedgerTransaction[],
  range: DateRange,
): Map<string, Yen> {
  const totals = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.type !== "expense" && tx.type !== "refund") continue;
    if (!rangeContains(range, tx.date)) continue;
    const sign = tx.type === "expense" ? 1 : -1;
    for (const s of tx.splits)
      totals.set(s.categoryId, (totals.get(s.categoryId) ?? 0) + sign * s.amount);
  }
  const out = new Map<string, Yen>();
  for (const [k, v] of totals) out.set(k, yen(v));
  return out;
}

/** D68: chi (chi − hoàn) theo từng ngày và danh mục trong `range`, tăng dần theo ngày. */
export function spendingByDay(
  transactions: readonly LedgerTransaction[],
  range: DateRange,
): { date: LocalDate; categoryId: string; amount: Yen }[] {
  const byDate = new Map<LocalDate, LedgerTransaction[]>();
  for (const tx of transactions) {
    if (!rangeContains(range, tx.date)) continue;
    const list = byDate.get(tx.date);
    if (list) list.push(tx);
    else byDate.set(tx.date, [tx]);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([date, txs]) =>
      [...spendingByCategory(txs, range)].map(([categoryId, amount]) => ({
        date,
        categoryId,
        amount,
      })),
    );
}

/** Tổng thu (dòng tách income) theo danh mục trong `range`. */
export function incomeByCategory(
  transactions: readonly LedgerTransaction[],
  range: DateRange,
): Map<string, Yen> {
  const totals = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.type !== "income" || !rangeContains(range, tx.date)) continue;
    for (const s of tx.splits) totals.set(s.categoryId, (totals.get(s.categoryId) ?? 0) + s.amount);
  }
  const out = new Map<string, Yen>();
  for (const [k, v] of totals) out.set(k, yen(v));
  return out;
}

export function sumMap(map: ReadonlyMap<string, Yen>): Yen {
  let total = 0;
  for (const v of map.values()) total += v;
  return yen(total);
}

/**
 * Số ngày đã trôi qua của `range` tính đến hết ngày `today` (0 nếu chưa bắt đầu, tối đa cả kỳ).
 * Kỳ 25/11–24/12, hôm nay 13/12 → 19 ngày (25/11…13/12).
 */
export function elapsedDays(range: DateRange, today: LocalDate): number {
  if (today < range.start) return 0;
  const endEx = minDate(addDays(today, 1), range.endExclusive);
  return diffDays(range.start, endEx);
}

/** `[previous.start, previous.start + n ngày)`, cắt ở cuối kỳ trước. */
export function sameElapsedRange(previous: DateRange, days: number): DateRange | null {
  if (days <= 0) return null;
  return {
    start: previous.start,
    endExclusive: minDate(addDays(previous.start, days), previous.endExclusive),
  };
}

export interface CategorySpendingComparison {
  categoryId: string;
  current: Yen;
  /** Kỳ trước, cùng số ngày đã trôi qua. */
  previousSameElapsed: Yen;
  /** Kỳ trước, cả kỳ. */
  previousFull: Yen;
  /** current − previousSameElapsed. */
  deltaSameElapsed: Yen;
}

export interface SpendingComparison {
  current: DateRange;
  previous: DateRange;
  elapsedDays: number;
  previousSameElapsedRange: DateRange | null;
  rows: CategorySpendingComparison[];
  totals: Omit<CategorySpendingComparison, "categoryId">;
}

/** So sánh chi tiêu kỳ hiện tại với kỳ trước (cùng số ngày đã trôi qua và cả kỳ). */
export function compareSpending(
  transactions: readonly LedgerTransaction[],
  current: DateRange,
  previous: DateRange,
  today: LocalDate,
): SpendingComparison {
  const days = elapsedDays(current, today);
  const sameRange = sameElapsedRange(previous, days);
  const cur = spendingByCategory(transactions, current);
  const prevSame = sameRange ? spendingByCategory(transactions, sameRange) : new Map<string, Yen>();
  const prevFull = spendingByCategory(transactions, previous);
  const ids = new Set([...cur.keys(), ...prevSame.keys(), ...prevFull.keys()]);
  const zero = yen(0);
  const rows = [...ids].map((categoryId) => {
    const c = cur.get(categoryId) ?? zero;
    const ps = prevSame.get(categoryId) ?? zero;
    return {
      categoryId,
      current: c,
      previousSameElapsed: ps,
      previousFull: prevFull.get(categoryId) ?? zero,
      deltaSameElapsed: yen(c - ps),
    };
  });
  rows.sort((a, b) => b.current - a.current || a.categoryId.localeCompare(b.categoryId));
  const totals = {
    current: sumMap(cur),
    previousSameElapsed: sumMap(prevSame),
    previousFull: sumMap(prevFull),
    deltaSameElapsed: yen(sumMap(cur) - sumMap(prevSame)),
  };
  return {
    current,
    previous,
    elapsedDays: days,
    previousSameElapsedRange: sameRange,
    rows,
    totals,
  };
}
