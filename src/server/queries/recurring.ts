import "server-only";
import {
  updateRecurringSeriesInputSchema,
  type RecurringListVM,
  type SeriesChangePreviewVM,
  type UpdateRecurringSeriesInput,
} from "@/contracts/wave2";
import { AppError, zodFieldErrors, type TimeFilter } from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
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

export type PreviewSeriesChangeInput = Omit<
  UpdateRecurringSeriesInput,
  "idempotencyKey" | "previewToken"
>;

/** Xem trước "Sửa cả chuỗi" (không ghi). Trả `previewToken` để gửi kèm `updateRecurringSeries`. */
export async function previewSeriesChange(
  input: PreviewSeriesChangeInput,
): Promise<SeriesChangePreviewVM> {
  await requireOwner();
  const parsed = updateRecurringSeriesInputSchema.safeParse({
    ...input,
    idempotencyKey: "00000000-0000-4000-8000-000000000000",
    previewToken: "preview",
  });
  if (!parsed.success) {
    throw new AppError("VALIDATION", "Dữ liệu chưa hợp lệ", zodFieldErrors(parsed.error));
  }
  return previewSeries(await getDb(), parsed.data, getToday());
}
