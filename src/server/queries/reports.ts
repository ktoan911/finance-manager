import "server-only";
import { AppError } from "@/contracts";
import {
  reportQuerySchema,
  type ComparisonReportVM,
  type ReportQueryInput,
} from "@/contracts/wave3/reports";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildComparisonReport } from "@/server/repo/reports";
import { loadSharingState } from "@/server/repo/sharing";
import { loadDataSet } from "@/server/repo/views/dataset";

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
  const [ds, sharing] = await Promise.all([loadDataSet(db), loadSharingState(db)]);
  return buildComparisonReport(ds, sharing, parsed.data, getToday());
}
