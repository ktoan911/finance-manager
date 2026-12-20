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

export interface BookTerms {
  /** Ngày đáo hạn; null = không kỳ hạn hoặc chưa nhập. */
  maturityDate: LocalDate | null;
  /** Lãi suất khi rút trước hạn (ppm); null = chưa nhập. */
  earlyRatePpm: RatePpm | null;
}

export interface WithdrawQuote {
  /** Rút vào `on` có phải rút trước hạn không (có kỳ hạn và chưa tới ngày đáo hạn). */
  early: boolean;
  /** Đã nhập đủ kỳ hạn + lãi rút trước hạn chưa (sổ có kỳ hạn mà thiếu thì `lost*` là ước tính). */
  termsKnown: boolean;
  /** Tiền nhận nếu rút vào `on`. */
  payout: Yen;
  /** Lãi (sau thuế) nhận được nếu rút vào `on`. */
  interest: Yen;
  /** Giá trị theo lãi suất hợp đồng tới `on` (nếu không bị phạt rút sớm). */
  contractValue: Yen;
  /** Lãi mất so với lãi hợp đồng tính tới `on` (do rút trước hạn). */
  lostAccrued: Yen;
  /** Giá trị nếu giữ tới đáo hạn (null khi không có kỳ hạn). */
  maturityValue: Yen | null;
  /** Mất so với giữ tới đáo hạn = maturityValue − payout (null khi không có kỳ hạn). */
  lostVsMaturity: Yen | null;
}

/**
 * D53: rút sổ vào ngày `on`. Có kỳ hạn mà rút trước ngày đáo hạn thì chỉ được lãi suất rút trước hạn
 * (中途解約利率, lãi đơn); chưa nhập lãi suất đó thì coi như 0 % (trường hợp xấu nhất) và báo
 * `termsKnown = false`. Không kỳ hạn hoặc đã tới hạn: giá trị theo lãi hợp đồng.
 */
export function quoteWithdrawal(
  book: SavingsBookInput,
  terms: BookTerms,
  on: LocalDate,
): WithdrawQuote {
  const contract = savingsBookValue(book, on);
  const maturity =
    terms.maturityDate && terms.maturityDate > book.openDate ? terms.maturityDate : null;
  const maturityValue = maturity ? savingsBookValue(book, maturity).value : null;
  if (!maturity || on >= maturity) {
    return {
      early: false,
      termsKnown: true,
      payout: contract.value,
      interest: contract.interest,
      contractValue: contract.value,
      lostAccrued: yen(0),
      maturityValue,
      lostVsMaturity:
        maturityValue === null ? null : yen(Math.max(0, maturityValue - contract.value)),
    };
  }
  const early = savingsBookValue(
    { ...book, ratePpm: (terms.earlyRatePpm ?? 0) as RatePpm, compounding: "none" },
    on,
  );
  return {
    early: true,
    termsKnown: terms.earlyRatePpm !== null,
    payout: early.value,
    interest: early.interest,
    contractValue: contract.value,
    lostAccrued: yen(Math.max(0, contract.value - early.value)),
    maturityValue,
    lostVsMaturity: yen(Math.max(0, (maturityValue ?? 0) - early.value)),
  };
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

/** D53: quỹ khẩn cấp luôn bằng 20 % Tiết kiệm tự do (chủ dự án chốt). */
export const EMERGENCY_RESERVE_PCT = 20;

export function emergencyReserve(available: number): number {
  return available > 0 ? Math.floor((available * EMERGENCY_RESERVE_PCT) / 100) : 0;
}

/**
 * D53: lấy `take` khỏi Tiết kiệm tự do (đang là `available`) có lấn vào quỹ khẩn cấp không. Phần
 * dùng tự do = available − 20 %; lấy quá phần đó là lấn vào quỹ (`intoReserve` tối đa bằng quỹ; phần
 * làm Tiết kiệm tự do âm thêm là chi lố, đã cho phép từ trước). Tiết kiệm tự do ≤ 0 thì không còn
 * quỹ để lấn.
 */
export function reserveTouch(
  available: number,
  take: number,
): { reserve: number; spendable: number; intoReserve: number } {
  const reserve = emergencyReserve(available);
  const spendable = Math.max(0, available - reserve);
  const intoReserve = take > 0 ? Math.min(reserve, Math.max(0, take - spendable)) : 0;
  return { reserve, spendable, intoReserve };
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
