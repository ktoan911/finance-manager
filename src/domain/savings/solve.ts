import { type LocalDate } from "../dates";
import { isYen, MAX_ABS_YEN, YenRangeError, yen, type Yen } from "../money";
import { valuationOf, type ValuationMode } from "./compare";
import { horizonEndDate, simulateStrategy } from "./engine";
import { contributionDates } from "./schedule";
import { ensure, isIntIn, type SavingsIssue } from "./errors";
import {
  MAX_HORIZON_MONTHS,
  type SavingsInput,
  type StrategyKey,
  type StrategyResult,
} from "./types";

/** Đầu vào chung cho tính ngược: mọi thứ trừ số góp tháng và tầm nhìn. */
export type SavingsBaseInput = Omit<SavingsInput, "monthlyDeposit" | "horizonMonths">;

export interface SolveOptions {
  /** Mặc định `at_end` (tổng sau thuế tại ngày xem). */
  valuation?: ValuationMode;
}

export interface RequiredMonthlyResult {
  status:
    | "reached_without_monthly"
    | "found"
    /** Góp hằng tháng không đổi được kết quả ((c) Gửi một lần). */
    | "unreachable"
    /** Mức cần góp vượt miền D3. */
    | "out_of_range"
    /** Không định giá được (thiếu lãi rút sớm và không kỳ hạn). */
    | "not_computable";
  monthlyDeposit: Yen | null;
  /** Kết quả mô phỏng tại mức tìm được. */
  result: StrategyResult | null;
  finalTotal: Yen | null;
  /** Bằng chứng nhỏ nhất: tổng cuối tại `monthlyDeposit − 1` (< mục tiêu). `null` khi mức = 0. */
  finalTotalBelow: Yen | null;
  simulations: number;
  issues: readonly SavingsIssue[];
}

const OVERFLOW = Number.POSITIVE_INFINITY;

function assertTarget(target: Yen) {
  ensure(isYen(target) && target > 0, "target phải là Yen > 0");
}

/**
 * Mức góp hằng tháng nhỏ nhất để tổng cuối (sau thuế) ≥ `target` sau `horizonMonths` tháng
 * (D15a-H).
 *
 * 1. `f(0) ≥ T` → 0. Chặn trên D3: `maxP = floor((1e12 − ban đầu) / H)`; `f(maxP) < T` → `out_of_range`.
 * 2. Nghiệm tuyến tính: lấy `Q = ceil((T − f(0)) / H)` (đủ nếu lãi = 0), nội suy
 *    `P₀ = ceil((T − f0)·Q / (f(Q) − f0))`.
 * 3. Kiểm bằng mô phỏng số nguyên quanh `P₀` (nhảy gấp đôi để kẹp), rồi chia đôi.
 * 4. Trả mức `P` với `f(P) ≥ T` và `f(P − 1) < T` (bằng chứng trong `finalTotalBelow`).
 *
 * `f` không giảm theo `P` (xem README: số nhận của mỗi khoản không giảm khi gốc tăng 1 yên, kể cả khi
 * hai thành phần thuế cùng nhảy), nên điểm đổi dấu là nhỏ nhất toàn miền.
 */
export function requiredMonthlyDeposit(
  target: Yen,
  horizonMonths: number,
  strategy: StrategyKey,
  base: SavingsBaseInput,
  options: SolveOptions = {},
): RequiredMonthlyResult {
  assertTarget(target);
  ensure(isIntIn(horizonMonths, 1, MAX_HORIZON_MONTHS), "horizonMonths không hợp lệ");
  const valuation = options.valuation ?? "at_end";
  let simulations = 0;
  const cache = new Map<number, { final: number; result: StrategyResult | null }>();
  const f = (monthly: number) => {
    const hit = cache.get(monthly);
    if (hit) return hit;
    simulations++;
    let entry: { final: number; result: StrategyResult | null };
    try {
      const result = simulateStrategy(strategy, {
        ...base,
        horizonMonths,
        monthlyDeposit: yen(monthly),
      });
      const v = valuationOf(result, valuation);
      entry = { final: v === null ? Number.NaN : v.finalTotal, result };
    } catch (e) {
      // Tổng vượt D3 vì lãi: chắc chắn ≥ mục tiêu (mục tiêu ≤ 1e12).
      if (!(e instanceof YenRangeError)) throw e;
      entry = { final: OVERFLOW, result: null };
    }
    cache.set(monthly, entry);
    return entry;
  };
  const done = (
    status: RequiredMonthlyResult["status"],
    monthly: number | null,
    issues: SavingsIssue[] = [],
  ): RequiredMonthlyResult => {
    const at = monthly === null ? null : f(monthly);
    const below = monthly !== null && monthly > 0 ? f(monthly - 1) : null;
    return {
      status,
      monthlyDeposit: monthly === null ? null : yen(monthly),
      result: at?.result ?? null,
      finalTotal: at && Number.isFinite(at.final) ? yen(at.final) : null,
      finalTotalBelow: below && Number.isFinite(below.final) ? yen(below.final) : null,
      simulations,
      issues,
    };
  };

  const f0 = f(0).final;
  if (Number.isNaN(f0)) return done("not_computable", null);
  if (f0 >= target) return done("reached_without_monthly", 0);
  const outOfRange: SavingsIssue = {
    code: "out_of_range",
    message: "Mức cần góp vượt giới hạn tính. Thử điều chỉnh mục tiêu hoặc kéo dài thời gian.",
  };
  if (strategy === "lump_sum") {
    return done("unreachable", null, [
      {
        code: "target_unreachable",
        message: "Gửi một lần chỉ dùng tiền ban đầu; góp hằng tháng không đổi được kết quả.",
      },
    ]);
  }
  const contributions = contributionDates({ ...base, horizonMonths }).length;
  if (!contributions)
    return done("unreachable", null, [
      {
        code: "target_unreachable",
        message: "Chưa có ngày góp trong tầm nhìn. Chọn ngày góp sớm hơn hoặc kéo dài thời gian.",
      },
    ]);
  const maxP = Math.floor((MAX_ABS_YEN - base.initialDeposit) / contributions);
  if (maxP < 1 || f(maxP).final < target) return done("out_of_range", null, [outOfRange]);

  // Bước 2: nghiệm tuyến tính.
  let Q = Math.min(maxP, Math.ceil((target - f0) / contributions));
  while (f(Q).final < target) Q = Math.min(maxP, Q * 2);
  const fQ = f(Q).final;
  let estimate = Q;
  if (Number.isFinite(fQ) && fQ > f0) {
    const num = BigInt(target - f0) * BigInt(Q);
    const den = BigInt(fQ - f0);
    estimate = Math.min(Q, Math.max(1, Number((num + den - BigInt(1)) / den)));
  }

  // Bước 3: kẹp [lo, hi] với f(lo) < T ≤ f(hi), nhảy gấp đôi quanh nghiệm tuyến tính.
  let lo: number;
  let hi: number;
  if (f(estimate).final >= target) {
    hi = estimate;
    let step = 1;
    lo = Math.max(0, hi - step);
    while (lo > 0 && f(lo).final >= target) {
      hi = lo;
      step *= 2;
      lo = Math.max(0, hi - step);
    }
  } else {
    lo = estimate;
    let step = 1;
    hi = Math.min(Q, lo + step);
    while (f(hi).final < target) {
      lo = hi;
      step *= 2;
      hi = Math.min(Q, lo + step);
    }
  }
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (f(mid).final >= target) hi = mid;
    else lo = mid;
  }
  const atHi = f(hi);
  if (!Number.isFinite(atHi.final)) return done("out_of_range", null, [outOfRange]);
  return done("found", hi);
}

export interface MonthsToReachResult {
  status: "reached_at_start" | "found" | "not_reached" | "not_computable";
  /** Số tháng H nhỏ nhất đạt mục tiêu (0 nếu đủ ngay ngày đầu). */
  months: number | null;
  /** Ngày đạt = `addMonths(start, months)`. */
  reachDate: LocalDate | null;
  result: StrategyResult | null;
  /** Số tháng đã kiểm. */
  simulations: number;
  issues: readonly SavingsIssue[];
}

/**
 * Số tháng nhỏ nhất để tổng cuối ≥ `target` với mức góp `monthly`. Duyệt H = 1, 2, … theo thứ tự
 * (không giả định đơn điệu theo H), dừng ở `min(maxMonths, ceil((T − ban đầu) / monthly))` vì
 * tổng cuối ≥ tổng gốc.
 */
export function monthsToReach(
  target: Yen,
  monthly: Yen,
  strategy: StrategyKey,
  base: SavingsBaseInput,
  options: SolveOptions & { maxMonths?: number } = {},
): MonthsToReachResult {
  assertTarget(target);
  ensure(isYen(monthly) && monthly >= 0, "monthly phải là Yen ≥ 0");
  const maxMonths = options.maxMonths ?? MAX_HORIZON_MONTHS;
  ensure(isIntIn(maxMonths, 1, MAX_HORIZON_MONTHS), "maxMonths không hợp lệ");
  const valuation = options.valuation ?? "at_end";
  if (base.initialDeposit >= target) {
    return {
      status: "reached_at_start",
      months: 0,
      reachDate: base.startDate,
      result: null,
      simulations: 0,
      issues: [],
    };
  }
  const principalBound =
    monthly > 0 &&
    strategy !== "lump_sum" &&
    !base.firstContributionDate &&
    base.contributionDay == null
      ? Math.ceil((target - base.initialDeposit) / monthly)
      : maxMonths;
  const limit = Math.min(maxMonths, principalBound);
  let simulations = 0;
  for (let H = 1; H <= limit; H++) {
    const input = {
      ...base,
      endDate: undefined,
      horizonMonths: H,
      monthlyDeposit: monthly,
    };
    if (base.initialDeposit + monthly * contributionDates(input).length > MAX_ABS_YEN) break;
    simulations++;
    const result = simulateStrategy(strategy, input);
    const v = valuationOf(result, valuation);
    if (v === null) {
      return {
        status: "not_computable",
        months: null,
        reachDate: null,
        result,
        simulations,
        issues: [],
      };
    }
    if (v.finalTotal >= target) {
      return {
        status: "found",
        months: H,
        reachDate: horizonEndDate(base.startDate, H),
        result,
        simulations,
        issues: [],
      };
    }
  }
  return {
    status: "not_reached",
    months: null,
    reachDate: null,
    result: null,
    simulations,
    issues: [
      {
        code: "target_unreachable",
        message: `Chưa đạt mục tiêu trong ${limit} tháng với mức góp này.`,
      },
    ],
  };
}
