/**
 * "Hôm nay còn tiêu được ≈ ¥X/ngày" (UX #5, đề xuất 1 của báo cáo UX 2026-12-14).
 *
 * Quỹ chia ngày = tổng phần CÒN LẠI (dương) của các danh mục ngân sách không cố định (thiết yếu,
 * linh hoạt, một lần, chưa gán nhóm), kẹp không vượt tiền khả dụng đến kỳ lương: ngân sách nói
 * "được phép tiêu", tiền khả dụng nói "thật sự có". Chia đều cho số ngày còn lại của kỳ, tính cả
 * hôm nay, rồi làm tròn xuống theo bước hiển thị. Khoản cố định (tiền nhà…) trả một lần nên không
 * chia theo ngày. Chưa có ngân sách thì chia tiền khả dụng cho số ngày tới kỳ lương.
 */
import { diffDays, type LocalDate } from "@/domain/dates";
import type { Currency } from "@/domain/money";

export interface AllowanceLine {
  category: { spendingGroup: string | null };
  remaining: number;
}

export interface DailyAllowance {
  perDay: number;
  /** Số ngày chia (≥ 1, tính cả hôm nay). */
  days: number;
  /** Quỹ đem chia (sau khi kẹp theo tiền khả dụng). */
  pool: number;
  /** "budget": từ ngân sách; "cash": chưa có ngân sách, tính theo tiền khả dụng. */
  basis: "budget" | "cash";
  /** Quỹ ngân sách lớn hơn tiền khả dụng nên bị kẹp. */
  limitedByCash: boolean;
}

/** Bước làm tròn xuống của con số mỗi ngày. */
export const ALLOWANCE_STEP: Record<Currency, number> = { JPY: 10, VND: 1_000 };

export function dailyAllowance(input: {
  /** null khi kỳ chưa có ngân sách. */
  lines: readonly AllowanceLine[] | null;
  available: number;
  today: LocalDate;
  /** Hết kỳ (nửa mở): kỳ ngân sách, hoặc ngày lương kế khi chưa có ngân sách. */
  endExclusive: LocalDate;
  currency: Currency;
}): DailyAllowance {
  const days = Math.max(1, diffDays(input.today, input.endExclusive));
  const cash = Math.max(0, input.available);
  const budgetPool =
    input.lines === null
      ? null
      : input.lines
          .filter((l) => l.category.spendingGroup !== "fixed")
          .reduce((s, l) => s + Math.max(0, l.remaining), 0);
  const pool = budgetPool === null ? cash : Math.min(budgetPool, cash);
  const step = ALLOWANCE_STEP[input.currency];
  return {
    perDay: Math.floor(pool / days / step) * step,
    days,
    pool,
    basis: budgetPool === null ? "cash" : "budget",
    limitedByCash: budgetPool !== null && budgetPool > cash,
  };
}
