import "server-only";
import type { BudgetPeriodVM, LocalDate } from "@/contracts";
import { getDb } from "@/db/client";
import { isLocalDate } from "@/domain/dates";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildBudgetPeriodVM, loadDataSet } from "@/server/repo/views";

export interface GetBudgetPeriodParams {
  /** Ngày bất kỳ trong kỳ cần xem; bỏ trống = hôm nay. Sai định dạng → hôm nay. */
  anchor?: LocalDate | string;
}

/**
 * Trang Ngân sách theo kỳ. Dùng kỳ đã lưu chứa `anchor`; KHÔNG tự tạo kỳ (D6a) — kỳ chưa có trả
 * `period.status = 'not_created'`, `isPreview = true` và `setup` (xem trước từ default_limit).
 */
export async function getBudgetPeriod(params: GetBudgetPeriodParams = {}): Promise<BudgetPeriodVM> {
  await requireOwner();
  const today = getToday();
  const anchor = isLocalDate(params.anchor) ? params.anchor : today;
  const ds = await loadDataSet(await getDb());
  return buildBudgetPeriodVM(ds, anchor, today);
}
