/**
 * D35: kế hoạch gửi tiết kiệm cho trợ lý ("muốn có X sau N tháng thì gửi bao nhiêu mỗi tháng, mở mấy
 * sổ, lãi tối thiểu bao nhiêu"). Hàm thuần, số nguyên; giá trị từng lần gửi tính bằng đúng
 * `savingsBookValue` của sổ gửi (lãi nhập gốc, thuế từng sổ), nên số khớp với trang Tiết kiệm.
 *
 * Mô hình: gửi `start` ngay hôm nay, rồi mỗi tháng gửi `monthly` (lần đầu hôm nay, lần cuối
 * tháng thứ N−1), tất cả giữ tới ngày `today + N tháng`. Gửi có kỳ hạn thì mỗi lần gửi là một sổ;
 * sổ góp (積立) thì chỉ một sổ, số tiền như nhau.
 */
import { addMonths, type LocalDate } from "@/domain/dates";
import type { Compounding, RatePpm } from "@/domain/savings";
import { savingsBookValue, type SavingsBookTaxProfile } from "./index";

export const SAVINGS_PLAN_MAX_MONTHS = 120;
const MAX_RATE_PPM = 100_000;

export interface SavingsPlanBase {
  today: LocalDate;
  months: number;
  start: number;
  compounding: Compounding;
  taxProfile: SavingsBookTaxProfile;
}

/** Tổng nhận được ở ngày cuối. */
export function savingsPlanFinal(base: SavingsPlanBase, monthly: number, ratePpm: RatePpm): number {
  const end = addMonths(base.today, base.months);
  const book = (principal: number, openDate: LocalDate) =>
    principal > 0
      ? savingsBookValue(
          {
            principal,
            ratePpm,
            compounding: base.compounding,
            taxProfile: base.taxProfile,
            openDate,
          },
          end,
        ).value
      : 0;
  let total = book(base.start, base.today);
  if (monthly > 0) {
    for (let k = 0; k < base.months; k++) total += book(monthly, addMonths(base.today, k));
  }
  return total;
}

/** Số gửi mỗi tháng nhỏ nhất để đạt `target` (0 khi số ban đầu đã đủ). */
export function requiredMonthly(base: SavingsPlanBase, target: number, ratePpm: RatePpm): number {
  if (savingsPlanFinal(base, 0, ratePpm) >= target) return 0;
  let lo = 0;
  let hi = Math.max(1, Math.ceil(target / Math.max(1, base.months)));
  while (savingsPlanFinal(base, hi, ratePpm) < target) hi *= 2;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (savingsPlanFinal(base, mid, ratePpm) >= target) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Lãi suất năm nhỏ nhất (RatePpm) để đạt `target` với số gửi `monthly`; null khi 100 % vẫn thiếu. */
export function minimumRate(
  base: SavingsPlanBase,
  target: number,
  monthly: number,
): RatePpm | null {
  if (savingsPlanFinal(base, monthly, 0) >= target) return 0;
  if (savingsPlanFinal(base, monthly, MAX_RATE_PPM) < target) return null;
  let lo = 0;
  let hi = MAX_RATE_PPM;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (savingsPlanFinal(base, monthly, mid) >= target) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Số sổ: gửi có kỳ hạn thì mỗi lần gửi một sổ; sổ góp chỉ một sổ. */
export function savingsPlanBooks(start: number, monthly: number, months: number): number {
  return (start > 0 ? 1 : 0) + (monthly > 0 ? months : 0);
}

/** Làm tròn lên bội số `step` (gợi ý số gửi dễ nhớ). */
export function roundUpTo(amount: number, step: number): number {
  return Math.ceil(amount / step) * step;
}
