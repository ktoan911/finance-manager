/**
 * D33: Tổng tiết kiệm và sổ gửi. Hàm thuần, không I/O; tiền là số nguyên (D3).
 *
 * Tổng tiết kiệm (số khả dụng) =
 *     Σ (thu nhập − chi) của mọi ngày từ đầu kỳ ngân sách đầu tiên tới trước kỳ hiện tại
 *   + phần dư của kỳ hiện tại (thu nhập − số đã dành để tiêu, xem `currentPeriodContribution`)
 *   + Σ điều chỉnh tay
 *   − Σ gốc sổ đang gửi + Σ (tiền rút − gốc) của sổ đã rút
 *   − tiền đang cho vay (phần đã đưa ra từ Tổng tiết kiệm, chưa được trả)
 *
 * Kỳ đã qua đóng góp `thu nhập − chi`, tức phần ngân sách không tiêu hết tự cộng dồn vào, không
 * cần chốt kỳ. Kỳ hiện tại đóng góp ngay khi đặt ngân sách: `thu nhập − Σ max(hạn mức, đã chi)`.
 */
import type { LocalDate } from "@/domain/dates";
import { addMonths } from "@/domain/dates";
import { yen, type Yen } from "@/domain/money";
import {
  bookInterest,
  JAPAN_TAX_PROFILE,
  TAX_EXEMPT_PROFILE,
  type Compounding,
  type RatePpm,
  type TaxProfile,
} from "@/domain/savings";

export type SavingsBookTaxProfile = "japan" | "exempt";

export const SAVINGS_BOOK_TAX: Record<SavingsBookTaxProfile, TaxProfile> = {
  japan: JAPAN_TAX_PROFILE,
  exempt: TAX_EXEMPT_PROFILE,
};

/** Một dòng hạn mức của kỳ hiện tại (danh mục chi). */
export interface CommittedLine {
  adjustedLimit: number;
  spent: number;
}

/**
 * Số đã dành để tiêu trong kỳ hiện tại: mỗi danh mục lấy số lớn hơn giữa hạn mức và số đã chi (chi
 * vượt hạn mức vẫn là tiền đã ra), cộng phần chi không thuộc dòng hạn mức nào.
 */
export function committedSpending(lines: readonly CommittedLine[], totalSpent: number): number {
  let committed = 0;
  let linesSpent = 0;
  for (const l of lines) {
    committed += Math.max(l.adjustedLimit, l.spent, 0);
    linesSpent += l.spent;
  }
  return committed + Math.max(0, totalSpent - linesSpent);
}

/**
 * Phần dư của kỳ hiện tại đưa vào Tổng tiết kiệm. Lương chưa ghi mà đã có hạn mức thì không trừ
 * trước cả hạn mức (tiền đó sẽ đến từ lương), chỉ trừ phần đã thật sự chi vượt thu nhập và phần
 * rút khẩn cấp chưa tiêu (`emergencyReserved`, D35) để Tổng giảm ngay khi rút.
 */
export function currentPeriodContribution(
  income: number,
  committed: number,
  spent: number,
  emergencyReserved = 0,
): number {
  return Math.max(income - committed, Math.min(0, income - spent) - emergencyReserved);
}

/**
 * D35: phần tiền rút khẩn cấp còn chưa tiêu của kỳ hiện tại: với mỗi danh mục nhận tiền rút khẩn
 * cấp E, phần chưa tiêu là `min(E, hạn mức − đã chi)` (không âm).
 */
export function emergencyReserved(
  lines: readonly { emergency: number; adjustedLimit: number; spent: number }[],
): number {
  let total = 0;
  for (const l of lines) {
    if (l.emergency <= 0) continue;
    total += Math.max(0, Math.min(l.emergency, l.adjustedLimit - l.spent));
  }
  return total;
}

export interface SavingsBookInput {
  principal: number;
  ratePpm: RatePpm;
  compounding: Compounding;
  taxProfile: SavingsBookTaxProfile;
  openDate: LocalDate;
}

/**
 * Giá trị sổ vào ngày `on`: gốc + lãi sau thuế, lãi nhập gốc theo `compounding` (tính theo ngày
 * thực tế/365, làm tròn xuống tới yên ở mỗi lần nhập lãi, thuế tính từng lần như D15).
 * `none`: lãi đơn, chỉ cộng khi rút.
 */
export function savingsBookValue(
  book: SavingsBookInput,
  on: LocalDate,
): { value: Yen; interest: Yen } {
  if (on <= book.openDate || book.ratePpm === 0) {
    return { value: yen(book.principal), interest: yen(0) };
  }
  const { net } = bookInterest(
    yen(book.principal),
    book.ratePpm,
    book.openDate,
    on,
    { compounding: book.compounding },
    SAVINGS_BOOK_TAX[book.taxProfile],
  );
  return { value: yen(book.principal + net), interest: net };
}

/** Mốc xem trước giá trị sổ (tháng kể từ hôm nay). */
export const SAVINGS_BOOK_HORIZONS_MONTHS = [3, 6, 12, 24, 36, 60] as const;

export function savingsBookProjections(
  book: SavingsBookInput,
  today: LocalDate,
  horizons: readonly number[] = SAVINGS_BOOK_HORIZONS_MONTHS,
): { months: number; date: LocalDate; value: Yen; interest: Yen }[] {
  return horizons.map((months) => {
    const date = addMonths(today, months);
    return { months, date, ...savingsBookValue(book, date) };
  });
}

export interface SavingsPoolParts {
  /** Σ (thu − chi) từ đầu kỳ đầu tiên tới trước kỳ hiện tại. */
  fromPastPeriods: number;
  /** Phần dư kỳ hiện tại (0 khi chưa có kỳ). */
  currentPeriod: number;
  adjustments: number;
  /** Σ gốc của sổ đang gửi. */
  openBooksPrincipal: number;
  /** Σ (tiền rút − gốc) của sổ đã rút: lãi đã nhận về. */
  closedBooksGain: number;
  /** Tiền đang cho vay lấy từ Tổng tiết kiệm (đã trừ phần được trả). */
  lentOut: number;
  /** D39: tiền đang giữ trong quỹ mục tiêu (đã dành riêng nên không còn "tự do"). */
  goalsHeld?: number;
}

export function savingsPoolAvailable(p: SavingsPoolParts): Yen {
  return yen(
    p.fromPastPeriods +
      p.currentPeriod +
      p.adjustments -
      p.openBooksPrincipal +
      p.closedBooksGain -
      p.lentOut -
      (p.goalsHeld ?? 0),
  );
}

/**
 * D40: phần đã dành để tiêu của một danh mục mà tiền đến từ kỳ sau ("Ứng kỳ sau": tháng này
 * tiêu, tháng sau nhịn) thì không trừ vào Tiết kiệm tự do kỳ này: trừ `min(ứng nhận, max(hạn mức,
 * đã chi, 0))` khỏi phần đã dành. Kỳ sau hạn mức giảm đúng số đó nên tổng các kỳ vẫn khớp.
 */
export function advanceFunded(
  lines: readonly { adjustedLimit: number; spent: number; advanceIn: number }[],
): number {
  let total = 0;
  for (const l of lines) {
    total += Math.min(Math.max(0, l.advanceIn), Math.max(l.adjustedLimit, l.spent, 0));
  }
  return total;
}

const lineCommitted = (l: { adjustedLimit: number; spent: number; advanceIn: number }) =>
  Math.max(l.adjustedLimit, l.spent, 0) - advanceFunded([l]);

/**
 * D39/D40: Tiết kiệm tự do sau khi thêm `delta` vào hạn mức một danh mục của kỳ hiện tại.
 * `source = "savings"` (sửa hạn mức cơ bản, điều chỉnh, "rút từ Tiết kiệm tự do bù vào"): tăng thì
 * lấy từ Tiết kiệm tự do, giảm thì trả về. `source = "next_period"` (ứng kỳ sau): phần bù chi lố
 * không trừ Tiết kiệm tự do (kỳ sau nhịn). Danh mục đã chi quá hạn mức mới thì phần chi vẫn tính.
 */
export function poolAfterLimitChange(p: {
  available: number;
  income: number;
  committed: number;
  spent: number;
  emergencyReserved: number;
  contribution: number;
  line: { adjustedLimit: number; spent: number; advanceIn?: number };
  delta: number;
  source?: "savings" | "next_period";
}): number {
  const before = { ...p.line, advanceIn: p.line.advanceIn ?? 0 };
  const after = {
    adjustedLimit: before.adjustedLimit + p.delta,
    spent: before.spent,
    advanceIn: before.advanceIn + (p.source === "next_period" ? Math.max(0, p.delta) : 0),
  };
  const committed = p.committed - lineCommitted(before) + lineCommitted(after);
  const contribution = currentPeriodContribution(p.income, committed, p.spent, p.emergencyReserved);
  return p.available - p.contribution + contribution;
}
