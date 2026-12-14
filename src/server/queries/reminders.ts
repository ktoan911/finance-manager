import "server-only";
import { and, asc, eq, lte } from "drizzle-orm";
import { getDb } from "@/db/client";
import * as s from "@/db/schema";
import { formatRangeVi, type LocalDate } from "@/domain/dates";
import { pageHref } from "@/lib/ui/drilldown";
import type { ReminderInput } from "@/lib/ui/reminders";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { getCashflow } from "./cashflow";
import { getGoalsList } from "./goals";

/**
 * D30 · dữ liệu cho dải nhắc ở Trang chủ: trả thẻ, kế hoạch/hóa đơn định kỳ (từ dòng tiền), kỳ
 * ngân sách đã hết mà chưa chốt, quỹ có hạn. Chỉ đọc. Vay & nợ đến từ `getLoanReminders` (D27)
 * do trang chủ truyền vào khi có.
 */
export async function getHomeReminderInput(): Promise<ReminderInput> {
  await requireOwner();
  const today = getToday();
  const db = await getDb();
  const [cashflow, goals, periods] = await Promise.all([
    getCashflow(),
    getGoalsList({ filter: "active" }),
    db
      .select()
      .from(s.budgetPeriods)
      .where(and(eq(s.budgetPeriods.status, "open"), lte(s.budgetPeriods.endExclusive, today)))
      .orderBy(asc(s.budgetPeriods.start)),
  ]);
  return {
    today,
    cardPayments: cashflow.cardPayments ?? [],
    plannedItems: cashflow.plannedItems,
    virtualOccurrences: cashflow.virtualOccurrences ?? [],
    unclosedPeriods: periods.map((p) => ({
      start: p.start as LocalDate,
      endExclusive: p.endExclusive as LocalDate,
      label: formatRangeVi({
        start: p.start as LocalDate,
        endExclusive: p.endExclusive as LocalDate,
      }),
    })),
    goals: goals.goals,
    budgetHref: (start) =>
      pageHref("/ngan-sach", {
        kind:
          periods.find((p) => p.start === start)?.mode === "calendar_month" ? "month" : "payPeriod",
        anchor: start,
      }),
  };
}
