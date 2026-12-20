/**
 * "Hôm nay còn tiêu được" (D47, thay bản "≈ ¥X/ngày" của UX #5).
 *
 * Mức của hôm nay được CHỐT từ đầu ngày rồi trừ dần theo chi tiêu trong ngày, nên con số chính
 * giảm đúng bằng số tiền vừa tiêu (bản cũ chia lại cả quỹ nên chỉ giảm 1/N, khó hiểu):
 * - Quỹ đầu ngày = Σ max(0, còn lại + đã tiêu hôm nay) của các danh mục ngân sách không cố định
 *   (thiết yếu, linh hoạt, một lần, chưa gán nhóm), kẹp không vượt tiền khả dụng đến kỳ lương
 *   (cộng lại phần đã tiêu hôm nay). Khoản cố định (tiền nhà…) trả một lần nên không chia ngày.
 * - Mức hôm nay = quỹ đầu ngày ÷ số ngày còn lại của kỳ (tính cả hôm nay), làm tròn xuống.
 * - Còn tiêu được hôm nay = mức hôm nay − đã tiêu hôm nay (âm = đã vượt).
 * - Từ mai = quỹ hiện tại ÷ số ngày còn lại sau hôm nay: tiêu ít thì các ngày sau được nhiều hơn,
 *   tiêu quá thì các ngày sau giảm.
 * Chưa có ngân sách kỳ này thì quỹ là tiền khả dụng đến kỳ lương và mọi khoản chi đều được tính.
 */
import { diffDays, type LocalDate } from "@/domain/dates";
import type { Currency } from "@/domain/money";

export interface AllowanceLine {
  category: { id: string; spendingGroup: string | null };
  remaining: number;
}

export interface TodayAllowance {
  /** Mức của hôm nay, chốt từ đầu ngày. */
  todayBudget: number;
  /** Đã tiêu hôm nay ở các danh mục được tính (chi − hoàn). */
  spentToday: number;
  /** todayBudget − spentToday; âm = đã vượt mức hôm nay. */
  leftToday: number;
  /** Mức mỗi ngày từ mai; null khi hôm nay là ngày cuối của kỳ. */
  fromTomorrow: number | null;
  /** Số ngày còn lại của kỳ, tính cả hôm nay (≥ 1). */
  days: number;
  /** Quỹ đầu ngày đem chia (sau khi kẹp). */
  poolStart: number;
  /** Quỹ hiện tại (sau chi tiêu hôm nay, sau khi kẹp). */
  poolNow: number;
  /** "budget": từ ngân sách; "cash": chưa có ngân sách, tính theo tiền khả dụng. */
  basis: "budget" | "cash";
  /** Quỹ ngân sách lớn hơn tiền khả dụng nên bị kẹp. */
  limitedByCash: boolean;
}

/** Bước làm tròn xuống của con số mỗi ngày. */
export const ALLOWANCE_STEP: Record<Currency, number> = { JPY: 10, VND: 1_000 };

export function todayAllowance(input: {
  /** null khi kỳ chưa có ngân sách. */
  lines: readonly AllowanceLine[] | null;
  /** Chi tiêu hôm nay theo danh mục (chi − hoàn). */
  spentToday: ReadonlyMap<string, number>;
  /** Tiền khả dụng đến kỳ lương (đã trừ chi tiêu hôm nay). */
  available: number;
  today: LocalDate;
  /** Hết kỳ (nửa mở): kỳ ngân sách, hoặc ngày lương kế khi chưa có ngân sách. */
  endExclusive: LocalDate;
  currency: Currency;
}): TodayAllowance {
  const days = Math.max(1, diffDays(input.today, input.endExclusive));
  const step = ALLOWANCE_STEP[input.currency];
  const floorStep = (n: number) => Math.floor(Math.max(0, n) / step) * step;

  let spentAll = 0;
  for (const v of input.spentToday.values()) spentAll += v;
  const cashNow = Math.max(0, input.available);
  const cashStart = Math.max(0, input.available + spentAll);

  let spentToday: number;
  let poolStart: number;
  let poolNow: number;
  let limitedByCash = false;
  if (input.lines === null) {
    spentToday = spentAll;
    poolStart = cashStart;
    poolNow = cashNow;
  } else {
    const flexible = input.lines.filter((l) => l.category.spendingGroup !== "fixed");
    spentToday = 0;
    let budgetStart = 0;
    let budgetNow = 0;
    for (const l of flexible) {
      const spent = input.spentToday.get(l.category.id) ?? 0;
      spentToday += spent;
      budgetStart += Math.max(0, l.remaining + spent);
      budgetNow += Math.max(0, l.remaining);
    }
    poolStart = Math.min(budgetStart, cashStart);
    poolNow = Math.min(budgetNow, cashNow);
    limitedByCash = budgetStart > cashStart || budgetNow > cashNow;
  }

  const todayBudget = floorStep(poolStart / days);
  return {
    todayBudget,
    spentToday,
    leftToday: todayBudget - spentToday,
    fromTomorrow: days > 1 ? floorStep(poolNow / (days - 1)) : null,
    days,
    poolStart,
    poolNow,
    basis: input.lines === null ? "cash" : "budget",
    limitedByCash,
  };
}
