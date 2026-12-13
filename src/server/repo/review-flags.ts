/** Cờ xem lại cho kỳ đã chốt (D6): không sửa snapshot im lặng, chỉ ghi cờ. */
import { and, asc, eq, isNull } from "drizzle-orm";
import * as s from "@/db/schema";
import type { ReviewFlagReason } from "@/contracts/enums";
import { formatRangeVi, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import type { Executor } from "./executor";
import { closedPeriodsContaining, type PeriodRow } from "./periods";

const REASON_TEXT: Record<ReviewFlagReason, string> = {
  transaction_created: "Có giao dịch mới",
  transaction_updated: "Có giao dịch bị sửa",
  transaction_deleted: "Có giao dịch bị xóa",
  movement_created: "Có điều chỉnh ngân sách mới",
  movement_reversed: "Có điều chỉnh ngân sách bị đảo",
  allocation_changed: "Hạn mức cơ bản thay đổi",
};

function message(reason: ReviewFlagReason, period: PeriodRow): string {
  const range = formatRangeVi({
    start: period.start as LocalDate,
    endExclusive: period.endExclusive as LocalDate,
  });
  return `${REASON_TEXT[reason]} trong kỳ đã chốt ${range}. Số liệu đã chốt được giữ nguyên.`;
}

export async function flagPeriods(
  ex: Executor,
  periods: readonly PeriodRow[],
  reason: ReviewFlagReason,
  ref: { transactionId?: string | null; movementId?: string | null },
): Promise<s.PeriodReviewFlagRow[]> {
  const out: s.PeriodReviewFlagRow[] = [];
  for (const p of periods) {
    if (p.status !== "closed") continue;
    const [row] = await ex
      .insert(s.periodReviewFlags)
      .values({
        periodId: p.id,
        reason,
        message: message(reason, p),
        transactionId: ref.transactionId ?? null,
        movementId: ref.movementId ?? null,
      })
      .returning();
    if (row) out.push(row);
  }
  return out;
}

/** Ghi cờ cho mọi kỳ đã chốt chứa một trong các ngày giao dịch (cũ và mới). */
export async function flagClosedPeriodsForDates(
  ex: Executor,
  dates: readonly LocalDate[],
  reason: ReviewFlagReason,
  transactionId: string,
): Promise<s.PeriodReviewFlagRow[]> {
  const periods = await closedPeriodsContaining(ex, dates);
  return flagPeriods(ex, periods, reason, { transactionId });
}

export async function listReviewFlags(
  ex: Executor,
  filter: { periodId?: string; unresolvedOnly?: boolean } = {},
): Promise<s.PeriodReviewFlagRow[]> {
  const conds = [];
  if (filter.periodId) conds.push(eq(s.periodReviewFlags.periodId, filter.periodId));
  if (filter.unresolvedOnly) conds.push(isNull(s.periodReviewFlags.resolvedAt));
  return ex
    .select()
    .from(s.periodReviewFlags)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(s.periodReviewFlags.createdAt));
}

export async function resolveReviewFlag(
  ex: Executor,
  id: string,
  note: string | null,
): Promise<s.PeriodReviewFlagRow> {
  const row = await ex
    .select()
    .from(s.periodReviewFlags)
    .where(eq(s.periodReviewFlags.id, id))
    .get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy cờ xem lại");
  if (row.resolvedAt !== null) return row;
  const [updated] = await ex
    .update(s.periodReviewFlags)
    .set({ resolvedAt: Date.now(), resolutionNote: note })
    .where(and(eq(s.periodReviewFlags.id, id), isNull(s.periodReviewFlags.resolvedAt)))
    .returning();
  return updated ?? row;
}
