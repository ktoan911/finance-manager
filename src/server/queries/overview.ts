import "server-only";
import { timeFilterSchema, type OverviewVM, type TimeFilter } from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildOverviewVM, loadDataSet } from "@/server/repo/views";

export interface GetOverviewParams {
  /** Bỏ trống hoặc sai → mặc định theo budgetMode (D4a). Phạm vi tác động: xem `OverviewVM`. */
  time?: TimeFilter;
}

/**
 * Trang Tổng quan. Bộ lọc quyết định chi tiêu/so sánh/chuỗi thực tế; khối ngân sách và
 * advanceSummary dùng kỳ đã lưu chứa ngày neo; số dư, "Còn tiêu được" và dự báo luôn từ hôm nay.
 */
export async function getOverview(params: GetOverviewParams = {}): Promise<OverviewVM> {
  await requireOwner();
  const time = params.time ? timeFilterSchema.safeParse(params.time) : undefined;
  const ds = await loadDataSet(await getDb());
  return buildOverviewVM(ds, getToday(), time?.success ? time.data : undefined);
}
