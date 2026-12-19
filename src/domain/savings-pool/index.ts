/**
 * D33/D44: Tiết kiệm tự do và sổ gửi. Hàm thuần, không I/O; tiền là số nguyên (D3).
 *
 * D44 (chủ dự án): Tổng số dư các tài khoản = Tiết kiệm tự do + số còn lại của ngân sách kỳ này
 * + tiền đang giữ trong quỹ mục tiêu. Nên
 *
 *     Tiết kiệm tự do = Tổng số dư tài khoản (như trang Tài khoản, gồm dư nợ thẻ, không gồm vay/nợ)
 *                     − Σ (hạn mức − đã chi đến hôm nay) các danh mục kỳ hiện tại (chi lố ⇒ âm,
 *                       cứ để âm; D46: chi ghi trước cho ngày sau chưa tính vì tiền chưa rời tài khoản)
 *                     + phần kỳ này ứng từ kỳ sau (kỳ sau đã giảm đúng số đó)
 *                     − tiền đang giữ trong quỹ mục tiêu
 *
 * Sổ gửi ngân hàng là khoản riêng, không tính vào đâu. Cho vay, trả thẻ, nhận lương… đều đi qua
 * tài khoản nên tự khớp; hết kỳ thì số còn lại của kỳ cũ tự về Tiết kiệm tự do.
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

/**
 * D44: số còn lại của ngân sách kỳ hiện tại = Σ (hạn mức − đã chi) − phần ứng từ kỳ sau. Danh mục
 * chi lố góp số âm (cứ để âm tới ngày lương). Phần ứng (`advanceIn`) không tính vì kỳ sau đã
 * giảm hạn mức đúng số đó: ứng tháng sau không làm đổi Tiết kiệm tự do.
 */
/**
 * D46 (kiểm thử BUG-01): số còn lại tính theo số đã chi ĐẾN HÔM NAY. Khoản chi ghi trước cho ngày
 * sau hôm nay vẫn còn trong tài khoản, nên vẫn nằm trong phần ngân sách đã dành, không thành Tiết
 * kiệm tự do. `spentToDate` theo danh mục; danh mục vắng = 0.
 */
export function budgetRemainingAsOf(
  lines: readonly { categoryId: string; adjustedLimit: number; advanceIn?: number }[],
  spentToDate: ReadonlyMap<string, number>,
): number {
  return budgetRemaining(
    lines.map((l) => ({
      adjustedLimit: l.adjustedLimit,
      spent: spentToDate.get(l.categoryId) ?? 0,
      advanceIn: l.advanceIn ?? 0,
    })),
  );
}

export function budgetRemaining(
  lines: readonly { adjustedLimit: number; spent: number; advanceIn?: number }[],
): number {
  let total = 0;
  for (const l of lines) total += l.adjustedLimit - l.spent - Math.max(0, l.advanceIn ?? 0);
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
 * thực tế/365, làm tròn xuống tới yên ở mỗi lần nhập lãi; lãi nhập gốc trước thuế và thuế tính một
 * lần trên tổng lãi khi rút, như engine D15a-D `compound_gross`).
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
  /** Tổng số dư các tài khoản đang dùng (không gồm tài khoản vay/nợ). */
  accountsTotal: number;
  /** `budgetRemaining` của kỳ hiện tại. */
  budgetRemaining: number;
  /** Tiền đang giữ trong quỹ mục tiêu. */
  goalsHeld: number;
}

export function savingsPoolAvailable(p: SavingsPoolParts): Yen {
  return yen(p.accountsTotal - p.budgetRemaining - p.goalsHeld);
}

/**
 * D39/D40/D44: Tiết kiệm tự do sau khi thêm `delta` vào hạn mức một danh mục của kỳ hiện tại.
 * `source = "savings"` (sửa hạn mức cơ bản, điều chỉnh, rút từ Tiết kiệm tự do bù vào): tăng thì
 * lấy từ Tiết kiệm tự do, giảm thì trả về. `source = "next_period"` (ứng kỳ sau): không đổi, kỳ
 * sau nhịn đúng số đó.
 */
export function poolAfterLimitChange(p: {
  available: number;
  delta: number;
  source?: "savings" | "next_period";
}): number {
  if (p.source === "next_period" && p.delta > 0) return p.available;
  return p.available - p.delta;
}
