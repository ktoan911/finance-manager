import "server-only";
import { AppError, type NetWorthVM } from "@/contracts";
import {
  reportQuerySchema,
  type ComparisonReportVM,
  type ReportQueryInput,
} from "@/contracts/wave3/reports";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildComparisonReport, loadReportData } from "@/server/repo/reports";
import { loadSharingState } from "@/server/repo/sharing";
import { buildNetWorthVM } from "@/server/repo/net-worth";

/**
 * Báo cáo so sánh: kỳ này với cùng mốc kỳ trước và trung bình các kỳ đã hoàn tất, theo nhóm chi tiêu,
 * cửa hàng/danh mục (kèm id giao dịch gốc). Thước đo `wallet` hoặc `my_cost`. Bỏ trống `time` = mặc định theo D4a.
 */
export async function getComparisonReport(
  input: ReportQueryInput = {},
): Promise<ComparisonReportVM> {
  await requireOwner();
  const parsed = reportQuerySchema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION", "Bộ lọc báo cáo không hợp lệ");
  const db = await getDb();
  const today = getToday();
  const sharing = await loadSharingState(db);
  const ds = await loadReportData(db, today, parsed.data, sharing);
  return buildComparisonReport(ds, sharing, parsed.data, today);
}

/** D55: tài sản ròng theo tháng (12 tháng). */
export async function getNetWorth(): Promise<NetWorthVM> {
  await requireOwner();
  return buildNetWorthVM(await getDb(), getToday());
}
