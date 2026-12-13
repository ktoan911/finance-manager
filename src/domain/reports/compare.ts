/**
 * So sánh kỳ: cùng mốc với kỳ trước (nửa mở, D4) và trung bình các kỳ **đã hoàn tất**.
 */
import {
  addDays,
  diffDays,
  rangeLengthDays,
  shiftPeriod,
  type DateRange,
  type LocalDate,
  type PeriodContext,
  type PeriodKind,
} from "../dates";
import { yen, type Yen } from "../money";
import { summarizeSpending, type SpendEntry } from "./spending";

/** Chia nguyên làm tròn nửa ra xa số 0 (`d > 0`). */
export function roundDiv(n: number, d: number): number {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || d <= 0) {
    throw new RangeError("roundDiv cần số nguyên và mẫu số > 0");
  }
  const q = Math.floor((2 * Math.abs(n) + d) / (2 * d));
  return n < 0 ? -q : q;
}

export interface SameDayComparison {
  /** Khoảng thực dùng của kỳ này (cắt tới `asOf` khi kỳ đang dở). Rỗng nếu kỳ chưa bắt đầu. */
  currentRange: DateRange;
  /** Khoảng thực dùng của kỳ đối chiếu. */
  comparisonRange: DateRange;
  fullCurrent: DateRange;
  fullComparison: DateRange;
  /** Số ngày đã qua của kỳ này, gồm cả `asOf`. */
  elapsedDays: number;
  comparisonDays: number;
  currentIsPartial: boolean;
  notStarted: boolean;
  /** Kỳ đối chiếu ngắn hơn số ngày đã qua nên bị giới hạn ở cuối kỳ đó. */
  clamped: boolean;
  /** Hai khoảng thực dùng khác độ dài (để ghi chú). */
  lengthsDiffer: boolean;
}

/**
 * Kỳ đang dở: lấy đúng số ngày đã trôi qua (tính cả `asOf`) từ đầu kỳ đối chiếu, giới hạn ở cuối kỳ đối chiếu.
 * Ví dụ 25/11–24/12 tới 13/12 = 19 ngày, so với 25/10 + 19 ngày = 25/10–12/11.
 * Kỳ đã hoàn tất so trọn kỳ trước.
 */
export function sameDayComparison(
  current: DateRange,
  comparison: DateRange,
  asOf: LocalDate,
): SameDayComparison {
  const curLen = rangeLengthDays(current);
  const cmpLen = rangeLengthDays(comparison);
  const complete = asOf >= current.endExclusive;
  const notStarted = asOf < current.start;
  const elapsed = complete ? curLen : notStarted ? 0 : diffDays(current.start, asOf) + 1;
  const comparisonDays = complete ? cmpLen : Math.min(elapsed, cmpLen);
  const currentRange: DateRange = {
    start: current.start,
    endExclusive: addDays(current.start, elapsed),
  };
  const comparisonRange: DateRange = {
    start: comparison.start,
    endExclusive: addDays(comparison.start, comparisonDays),
  };
  return {
    currentRange,
    comparisonRange,
    fullCurrent: current,
    fullComparison: comparison,
    elapsedDays: elapsed,
    comparisonDays,
    currentIsPartial: !complete,
    notStarted,
    clamped: !complete && elapsed > cmpLen,
    lengthsDiffer: elapsed !== comparisonDays,
  };
}

export interface TotalsComparison {
  current: Yen;
  comparison: Yen;
  /** current − comparison. */
  difference: Yen;
  /** difference / |comparison|; `null` khi kỳ đối chiếu bằng 0 ("Không có mẫu số để tính tỷ lệ"). */
  ratio: number | null;
  noDenominator: boolean;
}

export function compareTotals(current: Yen, comparison: Yen): TotalsComparison {
  const difference = yen(current - comparison);
  return {
    current,
    comparison,
    difference,
    ratio: comparison === 0 ? null : difference / Math.abs(comparison),
    noDenominator: comparison === 0,
  };
}

export interface PeriodComparison extends TotalsComparison {
  days: SameDayComparison;
  /** Kỳ nào không có giao dịch nào để hiện "—". */
  currentHasData: boolean;
  comparisonHasData: boolean;
}

/** Tổng chi của kỳ này (đã cắt tới `asOf`) so với cùng mốc của `comparison`. */
export function comparePeriods(
  entries: readonly SpendEntry[],
  current: DateRange,
  comparison: DateRange,
  asOf: LocalDate,
): PeriodComparison {
  const days = sameDayComparison(current, comparison, asOf);
  const cur = days.notStarted
    ? { total: yen(0), entryCount: 0 }
    : summarizeSpending(entries, days.currentRange);
  const cmp = summarizeSpending(entries, days.comparisonRange);
  return {
    ...compareTotals(cur.total, cmp.total),
    days,
    currentHasData: cur.entryCount > 0,
    comparisonHasData: cmp.entryCount > 0,
  };
}

// ---------------------------------------------------------------------------
// Trung bình các kỳ đã hoàn tất
// ---------------------------------------------------------------------------

export const MAX_AVERAGE_PERIODS = 12;
export const DEFAULT_AVERAGE_PERIODS = 3;

/** Các kỳ trước `current`, mới nhất trước, tính bằng lịch (`shiftPeriod`). Kỳ chuyển tiếp: tự đưa danh sách đã lưu. */
export function listPreviousPeriods(
  kind: PeriodKind,
  current: DateRange,
  ctx: PeriodContext,
  max = 60,
): DateRange[] {
  const out: DateRange[] = [];
  let range = current;
  for (let i = 0; i < max; i++) {
    range = shiftPeriod(kind, range, -1, ctx);
    out.push(range);
  }
  return out;
}

export type ExcludedReason =
  /** Kỳ chưa kết thúc (gồm kỳ đang chạy). */
  | "not_completed"
  /** Không có dữ liệu nào bao phủ kỳ này (trước ngày dữ liệu đầu tiên). */
  | "no_data"
  /** Dữ liệu chỉ bắt đầu giữa kỳ. */
  | "partial_data";

export interface AveragePeriodInput {
  entries: readonly SpendEntry[];
  /** Ứng viên, mới nhất trước. */
  candidates: readonly DateRange[];
  asOf: LocalDate;
  /** Số kỳ muốn dùng, 1–12 (mặc định 3). */
  count?: number;
  /** Ngày có dữ liệu sớm nhất của bộ lọc/tài khoản; `null` = chưa có dữ liệu. */
  dataStart: LocalDate | null;
}

export interface PeriodTotal {
  range: DateRange;
  total: Yen;
}

export interface AverageResult {
  requested: number;
  used: PeriodTotal[];
  excluded: { range: DateRange; reason: ExcludedReason }[];
  sampleCount: number;
  /** Có ít kỳ hơn yêu cầu. */
  insufficient: boolean;
  sum: Yen;
  /** Trung bình trước khi làm tròn (chỉ để so sánh), `null` nếu không có kỳ mẫu. */
  averageExact: number | null;
  /** Làm tròn nửa ra xa số 0 đến yên. */
  average: Yen | null;
}

export function averageOfCompletedPeriods(input: AveragePeriodInput): AverageResult {
  const requested = input.count ?? DEFAULT_AVERAGE_PERIODS;
  if (!Number.isInteger(requested) || requested < 1 || requested > MAX_AVERAGE_PERIODS) {
    throw new RangeError(`Số kỳ phải từ 1 đến ${MAX_AVERAGE_PERIODS}`);
  }
  const used: PeriodTotal[] = [];
  const excluded: AverageResult["excluded"] = [];
  for (const range of input.candidates) {
    if (used.length >= requested) break;
    if (range.endExclusive > input.asOf) {
      excluded.push({ range, reason: "not_completed" });
    } else if (input.dataStart === null || range.endExclusive <= input.dataStart) {
      excluded.push({ range, reason: "no_data" });
    } else if (range.start < input.dataStart) {
      excluded.push({ range, reason: "partial_data" });
    } else {
      used.push({ range, total: summarizeSpending(input.entries, range).total });
    }
  }
  const sum = yen(used.reduce((a, p) => a + p.total, 0));
  const n = used.length;
  return {
    requested,
    used,
    excluded,
    sampleCount: n,
    insufficient: n < requested,
    sum,
    averageExact: n === 0 ? null : sum / n,
    average: n === 0 ? null : yen(roundDiv(sum, n)),
  };
}

/** Kỳ (đang dở hoặc trọn) so với trung bình trọn kỳ. Chênh lệch tính trên trung bình chưa làm tròn rồi làm tròn. */
export function compareToAverage(
  currentTotal: Yen,
  average: AverageResult,
): TotalsComparison | null {
  if (average.average === null || average.sampleCount === 0) return null;
  const n = average.sampleCount;
  const difference = yen(roundDiv(currentTotal * n - average.sum, n));
  return {
    current: currentTotal,
    comparison: average.average,
    difference,
    ratio: average.sum === 0 ? null : difference / Math.abs(average.sum / n),
    noDenominator: average.sum === 0,
  };
}
