import "server-only";
import { timeFilterSchema, type CashflowVM, type PeriodFlowVM, type TimeFilter } from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildPeriodFlowVM } from "@/server/repo/period-flow";
import { buildCashflowVM } from "@/server/repo/views";

export interface GetCashflowParams {
  /** Chỉ áp vào phần lịch sử (`historyRange`). Bỏ trống hoặc sai → mặc định theo budgetMode (D4a). */
  time?: TimeFilter;
  /** UI2-3: lọc số dư/biểu đồ theo tài khoản thanh khoản (bỏ trống = tất cả). */
  accountIds?: string[];
}

/** Màn Dòng tiền: "Còn tiêu được", dòng cấu thành, dự báo cuối ngày, điểm thấp nhất, mốc (D7/D7a). */
export async function getCashflow(params: GetCashflowParams = {}): Promise<CashflowVM> {
  await requireOwner();
  const time = params.time ? timeFilterSchema.safeParse(params.time) : undefined;
  const accountIds = (params.accountIds ?? []).filter(
    (id) => typeof id === "string" && id.length <= 64,
  );
  return buildCashflowVM(
    await getDb(),
    getToday(),
    time?.success ? time.data : undefined,
    accountIds.length ? accountIds : undefined,
  );
}

/** D65: màn Dòng tiền của kỳ đang dùng: tiền vào từ mọi nguồn, đã chi, còn lại, định kỳ sắp tới. */
export async function getPeriodFlow(): Promise<PeriodFlowVM> {
  await requireOwner();
  return buildPeriodFlowVM(await getDb(), getToday());
}
