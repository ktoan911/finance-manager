import "server-only";
import type { BudgetPeriodVM, LocalDate } from "@/contracts";
import { isLocalDate } from "@/domain/dates";
import { requireOwner } from "@/server/auth/require-owner";
import { fixtureBudgetPeriodVM } from "@/fixtures";
import { getStubFixture } from "@/server/stubs";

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
  const fx = getStubFixture();
  const anchor = isLocalDate(params.anchor) ? params.anchor : fx.today;
  // TODO(backend): đọc budget_periods/allocations/movements + computeBudgetPeriod.
  return fixtureBudgetPeriodVM(fx, anchor);
}
