import "server-only";
import { AppError } from "@/contracts";
import type { CardOverviewVM, CardStatementVM } from "@/contracts/wave2";
import { getDb } from "@/db/client";
import { isLocalDate } from "@/domain/dates";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildCardOverviewVM, buildCardStatementVM } from "@/server/repo/cards-views";

/** Trang thẻ: dư nợ hiện tại, lịch thẻ (+ lịch sử), kỳ sao kê và nghĩa vụ (tính khi đọc, không ghi). */
export async function getCardOverview(params: { accountId: string }): Promise<CardOverviewVM> {
  await requireOwner();
  return buildCardOverviewVM(await getDb(), params.accountId, getToday());
}

/** Một kỳ sao kê theo ngày chốt (mốc thanh toán ở Dòng tiền mở đúng kỳ này). */
export async function getCardStatement(params: {
  accountId: string;
  closeDate: string;
}): Promise<CardStatementVM> {
  await requireOwner();
  if (!isLocalDate(params.closeDate)) throw new AppError("VALIDATION", "Ngày chốt không hợp lệ");
  const vm = await buildCardStatementVM(
    await getDb(),
    params.accountId,
    params.closeDate,
    getToday(),
  );
  if (!vm) throw new AppError("NOT_FOUND", "Không tìm thấy kỳ sao kê");
  return vm;
}
