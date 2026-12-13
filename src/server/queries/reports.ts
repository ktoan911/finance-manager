import "server-only";
/**
 * STUB (frontend Đợt 3): dựng VM từ fixture (`src/fixtures/ui-wave3.ts`). Backend thay bằng engine
 * báo cáo thật (`src/domain/reports` + repo), giữ nguyên chữ ký.
 */
import {
  reportQuerySchema,
  type ComparisonReportVM,
  type ReportQueryInput,
} from "@/contracts/wave3";
import { buildComparisonReportVM } from "@/fixtures/ui-wave3";
import { requireOwner } from "@/server/auth/require-owner";
import { wave3FixtureContext } from "@/server/wave3-stub-support";

/** Báo cáo so sánh (wave3-spec §1). Truy vấn sai → dùng mặc định. */
export async function getComparisonReport(
  input: ReportQueryInput = {},
): Promise<ComparisonReportVM> {
  await requireOwner();
  const parsed = reportQuerySchema.safeParse(input);
  const query = parsed.success ? parsed.data : reportQuerySchema.parse({});
  return buildComparisonReportVM(query, await wave3FixtureContext());
}
