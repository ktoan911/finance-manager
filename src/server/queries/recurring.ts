import "server-only";
import {
  previewSeriesChangeInputSchema,
  type PreviewSeriesChangeInput,
  type RecurringListVM,
  type SeriesChangePreviewVM,
} from "@/contracts/wave2";
import { AppError, zodFieldErrors, type TimeFilter } from "@/contracts";
import type { LocalDate } from "@/domain/dates";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { isOccurrenceDate } from "@/domain/planning";
import { loadRule } from "@/server/repo/recurring";
import { previewSeries } from "@/server/repo/recurring-ops";
import { buildRecurringListVM } from "@/server/repo/recurring-views";

export interface GetRecurringListParams {
  /** Dành cho tab Định kỳ giữ bộ lọc trên URL; danh sách luôn gồm mọi lịch chưa lưu trữ. */
  time?: TimeFilter;
}

/** Tab "Định kỳ": mọi lịch kèm ≥ 3 lần sắp tới và trạng thái từng lần. */
export async function getRecurringList(
  _params: GetRecurringListParams = {},
): Promise<RecurringListVM> {
  await requireOwner();
  return buildRecurringListVM(await getDb(), getToday());
}

/** `date` có đúng là ngày gốc của một lần trong lịch không (kể cả lần xa hơn danh sách sắp tới). */
export async function isRuleOccurrence(ruleId: string, date: LocalDate): Promise<boolean> {
  await requireOwner();
  return isOccurrenceDate((await loadRule(await getDb(), ruleId)).rule, date);
}

export type { PreviewSeriesChangeInput } from "@/contracts/wave2";

/** Xem trước "Sửa cả chuỗi" (không ghi). Trả `previewToken` để gửi kèm `updateRecurringSeries`. */
export async function previewSeriesChange(
  input: PreviewSeriesChangeInput,
): Promise<SeriesChangePreviewVM> {
  await requireOwner();
  const parsed = previewSeriesChangeInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new AppError("VALIDATION", "Dữ liệu chưa hợp lệ", zodFieldErrors(parsed.error));
  }
  return previewSeries(await getDb(), parsed.data, getToday());
}
