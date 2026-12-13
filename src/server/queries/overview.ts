import "server-only";
import type { OverviewVM } from "@/contracts";
import { requireOwner } from "@/server/auth/require-owner";
import { fixtureOverviewVM } from "@/fixtures";
import { getStubFixture } from "@/server/stubs";

/** Trang Tổng quan: luôn tính cho kỳ ngân sách đã lưu chứa hôm nay (D4a). */
export async function getOverview(): Promise<OverviewVM> {
  await requireOwner();
  // TODO(backend): đọc DB + domain/budget + domain/cashflow.
  return fixtureOverviewVM(getStubFixture());
}
