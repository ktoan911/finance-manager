import "server-only";
import { timeFilterSchema, type OverviewVM, type TimeFilter } from "@/contracts";
import { requireOwner } from "@/server/auth/require-owner";
import { fixtureOverviewVM } from "@/fixtures";
import { getStubFixture } from "@/server/stubs";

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
  // TODO(backend): đọc DB + domain/budget + domain/cashflow.
  return fixtureOverviewVM(getStubFixture(), time?.success ? time.data : undefined);
}
