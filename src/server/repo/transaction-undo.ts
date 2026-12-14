import { and, eq, or } from "drizzle-orm";
import * as s from "@/db/schema";
import { UNDO_DELETE_WINDOW_MS } from "@/contracts/transaction-undo";
import { DomainError } from "@/domain/errors";
import type { Executor } from "./executor";
import { toLocalDate } from "./mappers";
import { flagClosedPeriodsForDates } from "./review-flags";

/**
 * D30: hoàn tác một lần xóa giao dịch (UX #28). Chỉ bỏ dấu xóa của giao dịch và phí đi kèm bị xóa
 * CÙNG lúc (`deleted_at` trùng), trong `UNDO_DELETE_WINDOW_MS`. Đã khôi phục rồi → trả lại như cũ
 * (idempotent). Kỳ đã chốt chứa ngày giao dịch nhận cờ xem lại "Có giao dịch mới".
 *
 * Không khôi phục liên kết khớp kế hoạch (xóa đã đưa kế hoạch về "dự kiến", D20a); UI không mời
 * hoàn tác với giao dịch đã khớp kế hoạch nên trường hợp này không xảy ra từ app.
 */
export async function restoreDeletedTransaction(
  ex: Executor,
  input: { id: string; deletedAt: number },
  now: number = Date.now(),
): Promise<{
  id: string;
  alsoRestoredIds: string[];
  replayed: boolean;
  flaggedPeriodIds: string[];
}> {
  const row = await ex.select().from(s.transactions).where(eq(s.transactions.id, input.id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch");
  if (row.deletedAt === null) {
    return { id: row.id, alsoRestoredIds: [], replayed: true, flaggedPeriodIds: [] };
  }
  if (row.deletedAt !== input.deletedAt) {
    throw new DomainError(
      "CONFLICT",
      "Giao dịch này đã thay đổi sau lần xóa đó, không hoàn tác được.",
    );
  }
  if (now - row.deletedAt > UNDO_DELETE_WINDOW_MS) {
    throw new DomainError("CONFLICT", "Đã quá thời gian hoàn tác. Hãy ghi lại giao dịch nếu cần.");
  }
  const restored = await ex
    .update(s.transactions)
    .set({ deletedAt: null })
    .where(
      or(
        eq(s.transactions.id, row.id),
        and(
          eq(s.transactions.feeOfTransactionId, row.id),
          eq(s.transactions.deletedAt, row.deletedAt),
        ),
      ),
    )
    .returning({ id: s.transactions.id });
  const flags = await flagClosedPeriodsForDates(
    ex,
    [toLocalDate(row.date)],
    "transaction_created",
    row.id,
  );
  return {
    id: row.id,
    alsoRestoredIds: restored.map((r) => r.id).filter((id) => id !== row.id),
    replayed: false,
    flaggedPeriodIds: flags.map((f) => f.periodId),
  };
}
