import "server-only";
/** D36: nhận xét định kỳ của AI (trang Thông báo, chấm đỏ trên menu). */
import { getInsightsQuerySchema, type InsightKindKey, type InsightsVM } from "@/contracts/insights";
import { getDb } from "@/db/client";
import { latestDueInsights, tokyoHourOf } from "@/domain/insights/periods";
import { requireOwner } from "@/server/auth/require-owner";
import { getClock, getToday } from "@/server/clock";
import { listReports, missingPeriods, reportVM, unreadCount } from "@/server/repo/insights";

export async function getInsights(query: { kind?: InsightKindKey } = {}): Promise<InsightsVM> {
  await requireOwner();
  const { kind } = getInsightsQuerySchema.parse(query);
  const db = await getDb();
  const due = latestDueInsights(getToday(), tokyoHourOf(getClock().now()));
  const [rows, unread, missing] = await Promise.all([
    listReports(db, kind, 40),
    unreadCount(db),
    missingPeriods(db, due),
  ]);
  return { reports: rows.map(reportVM), unread, missing: missing.map((p) => p.kind) };
}

export async function getUnreadInsightCount(): Promise<number> {
  await requireOwner();
  try {
    return await unreadCount(await getDb());
  } catch (error) {
    // Bảng chưa được migrate (prod chạy migration tay) → không làm hỏng mọi trang.
    console.error("[insights] unread count failed", error instanceof Error ? error.message : error);
    return 0;
  }
}
