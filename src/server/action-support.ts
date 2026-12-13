import "server-only";
/**
 * Tiện ích dùng chung cho thân server action (backend). Không export action nào ở đây; file nằm
 * ngoài `src/server/actions` để test tĩnh D8 chỉ quét các điểm vào thật.
 */
import { revalidatePath } from "next/cache";
import type { Warning } from "@/contracts";
import type { BudgetWarning } from "@/domain/budget";
import { formatRangeVi, type LocalDate } from "@/domain/dates";
import { formatYen } from "@/domain/money";

/** Dữ liệu tài chính thay đổi ⇒ làm mới mọi trang (Tổng quan, Giao dịch, Ngân sách, Dòng tiền…). */
export function revalidateFinancialPages(): void {
  revalidatePath("/", "layout");
}

/** Ném để rollback transaction khi `dryRun`, mang theo kết quả đã tính. */
export class DryRunRollback<T> extends Error {
  constructor(readonly result: T) {
    super("dry-run rollback");
    this.name = "DryRunRollback";
  }
}

export async function runDry<T>(work: () => Promise<never>): Promise<T> {
  try {
    await work();
    throw new Error("dry-run phải ném DryRunRollback");
  } catch (error) {
    if (error instanceof DryRunRollback) return error.result as T;
    throw error;
  }
}

export function futureDateWarnings(date: LocalDate, today: LocalDate): Warning[] {
  return date > today ? [{ code: "FUTURE_DATE", message: "Ngày giao dịch ở tương lai" }] : [];
}

export function closedPeriodWarnings(
  flagged: readonly { start: string; endExclusive: string; id: string }[],
): Warning[] {
  return flagged.map((p) => ({
    code: "CLOSED_PERIOD_FLAGGED" as const,
    message: `Thay đổi chạm kỳ đã chốt ${formatRangeVi({
      start: p.start as LocalDate,
      endExclusive: p.endExclusive as LocalDate,
    })}: đã tạo cờ xem lại, số liệu đã chốt giữ nguyên.`,
    details: { periodId: p.id },
  }));
}

export function budgetWarnings(
  warnings: readonly BudgetWarning[],
  categoryName: (id: string | null) => string,
): Warning[] {
  return warnings.map((w) => ({
    code: w.code,
    message:
      w.code === "SOURCE_PERIOD_NEGATIVE"
        ? `Kỳ nguồn sẽ âm ở ${categoryName(w.categoryId)}: còn ${formatYen(w.remaining)}`
        : `Danh mục nguồn ${categoryName(w.categoryId)} sẽ âm: còn ${formatYen(w.remaining)}`,
    details: { periodId: w.periodId, categoryId: w.categoryId, remaining: w.remaining },
  }));
}
