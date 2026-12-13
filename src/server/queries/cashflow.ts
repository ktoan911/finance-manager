import "server-only";
import { timeFilterSchema, type CashflowVM, type TimeFilter } from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildCashflowVM, loadDataSet } from "@/server/repo/views";

export interface GetCashflowParams {
  /** Chỉ áp vào phần lịch sử (`historyRange`). Bỏ trống hoặc sai → mặc định theo budgetMode (D4a). */
  time?: TimeFilter;
}

/** Màn Dòng tiền: "Còn tiêu được", dòng cấu thành, dự báo cuối ngày, điểm thấp nhất, mốc (D7/D7a). */
export async function getCashflow(params: GetCashflowParams = {}): Promise<CashflowVM> {
  await requireOwner();
  const time = params.time ? timeFilterSchema.safeParse(params.time) : undefined;
  const ds = await loadDataSet(await getDb());
  return buildCashflowVM(ds, getToday(), time?.success ? time.data : undefined);
}
