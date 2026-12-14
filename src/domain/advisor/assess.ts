/**
 * Đánh giá chi tiêu theo danh mục qua tối đa 6 kỳ ngân sách đã qua (D25 §4.1). Hàm thuần.
 */
import type { SpendingGroup } from "@/contracts/enums";
import type { DateRange } from "../dates";
import { formatMoney, yen, type Currency, type Yen } from "../money";
import { medianYen, meanYen, pct1, roundingStepFor, trendOf, volatilityPct } from "./stats";

/** Xô của danh mục chi: `one_off` và chưa gán nhóm → `flexible`. */
export type CategoryBucket = "fixed" | "essential" | "flexible";

export function bucketOf(group: SpendingGroup | null): CategoryBucket {
  if (group === "fixed" || group === "essential") return group;
  return "flexible";
}

export type AdvisorFlagCode = "over_limit_strong" | "often_over_limit" | "rising" | "unusual_large";

/** Ngưỡng cờ (D25, builder chọn; ghi ở docs/calculation-rules.md §9). */
export const ADVISOR_THRESHOLDS = {
  /** Vượt hạn mức mạnh: chi ≥ 120 % hạn mức. */
  overLimitStrongPct: 120,
  /** Khoản bất thường: chi ≥ 150 % trung vị … */
  unusualVsMedianPct: 150,
  /** … và chênh ≥ max(10 bước làm tròn, 3 % thu nhập). */
  unusualMinSteps: 10,
  unusualMinIncomePct: 3,
  /** Số kỳ đầy đủ tối thiểu để "đủ dữ liệu". */
  minPeriods: 2,
  maxPeriods: 6,
} as const;

export interface AdvisorCategory {
  id: string;
  name: string;
  group: SpendingGroup | null;
  archived: boolean;
}

/** Một kỳ đã qua. `limits` = hạn mức điều chỉnh từng danh mục (null nếu kỳ chưa lưu). */
export interface HistoryPeriod extends DateRange {
  /** `full`: cả kỳ nằm sau ngày bắt đầu có dữ liệu; `partial`: chỉ một phần. */
  coverage: "full" | "partial";
  spending: ReadonlyMap<string, Yen>;
  limits: ReadonlyMap<string, Yen> | null;
  income: Yen;
}

export interface AssessInput {
  currency: Currency;
  categories: readonly AdvisorCategory[];
  /** Kỳ đã qua, cũ → mới; kỳ cuối là kỳ được đánh giá. */
  history: readonly HistoryPeriod[];
  /** Thu nhập của kỳ được đánh giá (D13.2) và nguồn. */
  income: { amount: Yen; source: "actual" | "planned" | "mixed" | "none" };
}

export interface CategoryAssessment {
  id: string;
  categoryId: string;
  name: string;
  bucket: CategoryBucket;
  periods: number;
  series: Yen[];
  median: Yen;
  mean: Yen;
  last: Yen;
  deltaVsMedian: Yen;
  deltaPct: number | null;
  trend: "up" | "down" | "stable" | "unknown";
  overLimitCount: number;
  volatilityPct: number | null;
  lastLimit: Yen | null;
  flags: AdvisorFlagCode[];
}

export interface AdvisorFlag {
  code: AdvisorFlagCode;
  refId: string;
  message: string;
}

export interface SpendingAssessment {
  period: DateRange;
  /** Các kỳ dùng để tính (đầy đủ; nếu chưa có kỳ đầy đủ nào thì dùng kỳ thiếu). */
  usedPeriods: DateRange[];
  fullPeriods: number;
  dataStatus: "ok" | "insufficient_data";
  dataNote: string | null;
  income: { amount: Yen; source: "actual" | "planned" | "mixed" | "none" };
  totalSpent: Yen;
  medianTotalSpent: Yen;
  saved: Yen;
  savingsRatePct: number | null;
  categories: CategoryAssessment[];
  flags: AdvisorFlag[];
}

const FLAG_ORDER: AdvisorFlagCode[] = [
  "over_limit_strong",
  "unusual_large",
  "rising",
  "often_over_limit",
];

const byName = (a: { name: string; id: string }, b: { name: string; id: string }) =>
  a.name.localeCompare(b.name, "vi") || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function assessSpending(input: AssessInput): SpendingAssessment {
  const { history, currency } = input;
  if (history.length === 0) throw new RangeError("Cần ít nhất một kỳ để đánh giá");
  const period = history.at(-1)!;
  const full = history.filter((h) => h.coverage === "full");
  const used = (full.length > 0 ? full : history).slice(-ADVISOR_THRESHOLDS.maxPeriods);
  const usedLast = used.at(-1)!;
  const lastIsReviewed = usedLast.start === period.start;
  const step = roundingStepFor(currency);
  const incomeAmount = input.income.amount;
  const unusualMin = Math.max(
    step * ADVISOR_THRESHOLDS.unusualMinSteps,
    Math.floor((Math.max(0, incomeAmount) * ADVISOR_THRESHOLDS.unusualMinIncomePct) / 100),
  );

  const categories: CategoryAssessment[] = [];
  const flags: AdvisorFlag[] = [];
  for (const cat of input.categories) {
    const series = used.map((h) => yen(Math.max(0, h.spending.get(cat.id) ?? 0)));
    const lastLimit = period.limits?.get(cat.id) ?? null;
    const hasAny = series.some((v) => v > 0) || (period.spending.get(cat.id) ?? 0) !== 0;
    if (!hasAny && (lastLimit === null || cat.archived)) continue;
    const median = medianYen(series);
    const mean = meanYen(series);
    const last = lastIsReviewed
      ? series.at(-1)!
      : yen(Math.max(0, period.spending.get(cat.id) ?? 0));
    const deltaVsMedian = yen(last - median);
    let overLimitCount = 0;
    for (const h of used) {
      const limit = h.limits?.get(cat.id);
      if (limit !== undefined && (h.spending.get(cat.id) ?? 0) > limit) overLimitCount += 1;
    }
    const trend = trendOf(series);
    const catFlags: AdvisorFlagCode[] = [];
    const refId = `cat:${cat.id}`;
    if (
      lastLimit !== null &&
      lastLimit > 0 &&
      last * 100 >= lastLimit * ADVISOR_THRESHOLDS.overLimitStrongPct
    ) {
      catFlags.push("over_limit_strong");
      flags.push({
        code: "over_limit_strong",
        refId,
        message: `${cat.name} vượt hạn mức ${Math.round(((last - lastLimit) * 100) / lastLimit)} % (chi ${formatMoney(last, currency)} / hạn mức ${formatMoney(lastLimit, currency)})`,
      });
    }
    if (
      used.length >= 2 &&
      median > 0 &&
      last * 100 >= median * ADVISOR_THRESHOLDS.unusualVsMedianPct &&
      last - median >= unusualMin
    ) {
      catFlags.push("unusual_large");
      flags.push({
        code: "unusual_large",
        refId,
        message: `${cat.name} cao bất thường: ${formatMoney(last, currency)}, hơn trung vị ${formatMoney(deltaVsMedian, currency)}`,
      });
    }
    const tail = series.slice(-3);
    if (trend === "up" && tail.length === 3 && tail[0]! <= tail[1]! && tail[1]! <= tail[2]!) {
      catFlags.push("rising");
      flags.push({
        code: "rising",
        refId,
        message: `${cat.name} tăng đều ${tail.length} kỳ gần nhất`,
      });
    }
    if (used.length >= 3 && overLimitCount * 2 >= used.length) {
      catFlags.push("often_over_limit");
      flags.push({
        code: "often_over_limit",
        refId,
        message: `${cat.name} vượt hạn mức ${overLimitCount}/${used.length} kỳ`,
      });
    }
    categories.push({
      id: refId,
      categoryId: cat.id,
      name: cat.name,
      bucket: bucketOf(cat.group),
      periods: used.length,
      series,
      median,
      mean,
      last,
      deltaVsMedian,
      deltaPct: pct1(deltaVsMedian, median),
      trend,
      overLimitCount,
      volatilityPct: volatilityPct(series),
      lastLimit,
      flags: catFlags,
    });
  }
  categories.sort((a, b) => b.last - a.last || byName(a, b));
  const lastOf = new Map(categories.map((c) => [c.id, c.last]));
  flags.sort(
    (a, b) =>
      FLAG_ORDER.indexOf(a.code) - FLAG_ORDER.indexOf(b.code) ||
      (lastOf.get(b.refId) ?? 0) - (lastOf.get(a.refId) ?? 0) ||
      (a.refId < b.refId ? -1 : a.refId > b.refId ? 1 : 0),
  );

  const totalOf = (h: HistoryPeriod) =>
    input.categories.reduce((a, c) => a + Math.max(0, h.spending.get(c.id) ?? 0), 0);
  const totalSpent = yen(totalOf(period));
  const medianTotalSpent = medianYen(used.map((h) => yen(totalOf(h))));
  const saved = yen(incomeAmount - totalSpent);
  const fullCount = full.length;
  const enough = fullCount >= ADVISOR_THRESHOLDS.minPeriods;
  return {
    period: { start: period.start, endExclusive: period.endExclusive },
    usedPeriods: used.map((h) => ({ start: h.start, endExclusive: h.endExclusive })),
    fullPeriods: fullCount,
    dataStatus: enough ? "ok" : "insufficient_data",
    dataNote: enough
      ? null
      : `Chưa đủ dữ liệu: mới có ${fullCount} kỳ đầy đủ, cần ${ADVISOR_THRESHOLDS.minPeriods}. Số liệu chỉ để tham khảo.`,
    income: input.income,
    totalSpent,
    medianTotalSpent,
    saved,
    savingsRatePct: pct1(saved, incomeAmount),
    categories,
    flags,
  };
}
