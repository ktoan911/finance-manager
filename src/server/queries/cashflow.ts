import "server-only";
import type { CashflowVM } from "@/contracts";
import { requireOwner } from "@/server/auth/require-owner";
import { fixtureCashflowVM } from "@/fixtures";
import { getStubFixture } from "@/server/stubs";

/** Màn Dòng tiền: "Còn tiêu được", dòng cấu thành, dự báo cuối ngày, điểm thấp nhất, mốc (D7/D7a). */
export async function getCashflow(): Promise<CashflowVM> {
  await requireOwner();
  // TODO(backend): domain/cashflow trên dữ liệu DB.
  return fixtureCashflowVM(getStubFixture());
}
