/**
 * Kỳ ngân sách đã lưu (D4, D6a).
 *
 * - Query đọc KHÔNG tạo kỳ: dùng `findPeriodContainingDate`/`previewPeriodFor`.
 * - Thao tác ghi cần kỳ (thiết lập ngân sách, ứng từ kỳ tương lai, chốt kỳ cần kỳ kế…) gọi
 *   `ensurePeriodContaining` trong transaction ghi. Mỗi kỳ mới được sinh `budget_allocations` từ
 *   `default_limit` của danh mục chi đang hoạt động, cùng transaction, idempotent.
 */
import { and, asc, desc, eq, gt, lte } from "drizzle-orm";
import * as s from "@/db/schema";
import { planPeriodsToCover, transitionProration, type PeriodShape } from "@/domain/budget";
import type { LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import type { Executor } from "./executor";
import { getSchedules } from "./settings";
import { seedDefaultAllocations } from "./allocations";

export type PeriodRow = s.BudgetPeriodRow;

export async function listPeriods(ex: Executor): Promise<PeriodRow[]> {
  return ex.select().from(s.budgetPeriods).orderBy(asc(s.budgetPeriods.start));
}

export async function getPeriod(ex: Executor, id: string): Promise<PeriodRow> {
  const row = await ex.select().from(s.budgetPeriods).where(eq(s.budgetPeriods.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy kỳ ngân sách");
  return row;
}

export async function findPeriodById(ex: Executor, id: string): Promise<PeriodRow | null> {
  return (await ex.select().from(s.budgetPeriods).where(eq(s.budgetPeriods.id, id)).get()) ?? null;
}

/** Kỳ đã lưu chứa `date` (không tạo mới). */
export async function findPeriodContainingDate(
  ex: Executor,
  date: LocalDate,
): Promise<PeriodRow | null> {
  return (
    (await ex
      .select()
      .from(s.budgetPeriods)
      .where(and(lte(s.budgetPeriods.start, date), gt(s.budgetPeriods.endExclusive, date)))
      .get()) ?? null
  );
}

export async function findPreviousPeriod(
  ex: Executor,
  period: Pick<PeriodRow, "start">,
): Promise<PeriodRow | null> {
  return (
    (await ex
      .select()
      .from(s.budgetPeriods)
      .where(eq(s.budgetPeriods.endExclusive, period.start))
      .orderBy(desc(s.budgetPeriods.start))
      .get()) ?? null
  );
}

export async function findNextPeriod(
  ex: Executor,
  period: Pick<PeriodRow, "endExclusive">,
): Promise<PeriodRow | null> {
  return (
    (await ex
      .select()
      .from(s.budgetPeriods)
      .where(eq(s.budgetPeriods.start, period.endExclusive))
      .get()) ?? null
  );
}

/**
 * Hình dạng kỳ sẽ được tạo cho `date` theo lịch hiện tại (không ghi). Trả kỳ đã lưu nếu có.
 * Dùng cho VM "chưa có ngân sách" và hộp thoại ứng vào kỳ chưa tạo.
 */
export async function previewPeriodFor(
  ex: Executor,
  date: LocalDate,
): Promise<{ stored: PeriodRow | null; shape: PeriodShape }> {
  const stored = await findPeriodContainingDate(ex, date);
  if (stored) {
    return {
      stored,
      shape: {
        start: stored.start as LocalDate,
        endExclusive: stored.endExclusive as LocalDate,
        mode: stored.mode,
        isTransition: stored.isTransition,
      },
    };
  }
  const existing = await listPeriods(ex);
  const planned = planPeriodsToCover(
    existing.map((p) => ({
      start: p.start as LocalDate,
      endExclusive: p.endExclusive as LocalDate,
    })),
    await getSchedules(ex),
    date,
  );
  const shape = planned.find((p) => p.start <= date && date < p.endExclusive);
  if (!shape) throw new Error("Không lập được kỳ cho ngày đã cho");
  return { stored: null, shape };
}

export interface EnsureResult {
  period: PeriodRow;
  /** Các kỳ vừa được tạo (kể cả kỳ trung gian). */
  created: PeriodRow[];
}

/** Bảo đảm có kỳ đã lưu chứa `date`; tạo các kỳ còn thiếu (liên tục) kèm hạn mức mặc định. */
export async function ensurePeriodContaining(ex: Executor, date: LocalDate): Promise<EnsureResult> {
  const found = await findPeriodContainingDate(ex, date);
  if (found) return { period: found, created: [] };
  const existing = await listPeriods(ex);
  const schedules = await getSchedules(ex);
  const plan = planPeriodsToCover(
    existing.map((p) => ({
      start: p.start as LocalDate,
      endExclusive: p.endExclusive as LocalDate,
    })),
    schedules,
    date,
  );
  const created: PeriodRow[] = [];
  for (const shape of plan) {
    const inserted = await ex
      .insert(s.budgetPeriods)
      .values({
        start: shape.start,
        endExclusive: shape.endExclusive,
        mode: shape.mode,
        isTransition: shape.isTransition,
      })
      .onConflictDoNothing({ target: s.budgetPeriods.start })
      .returning();
    const row =
      inserted[0] ??
      (await ex.select().from(s.budgetPeriods).where(eq(s.budgetPeriods.start, shape.start)).get());
    if (!row) throw new Error("Không tạo được kỳ ngân sách");
    if (inserted[0]) {
      await seedDefaultAllocations(ex, row.id, transitionProration(shape, schedules));
      created.push(row);
    }
  }
  const period = await findPeriodContainingDate(ex, date);
  if (!period) throw new Error("Không tạo được kỳ chứa ngày đã cho");
  return { period, created };
}

/** Kỳ kế của `period`, tạo nếu chưa có. */
export async function ensureNextPeriod(ex: Executor, period: PeriodRow): Promise<PeriodRow> {
  return (await ensurePeriodContaining(ex, period.endExclusive as LocalDate)).period;
}

/** Kỳ cách `period` `steps` kỳ về sau (≥ 1), tạo nếu chưa có. */
export async function ensurePeriodAfter(
  ex: Executor,
  period: PeriodRow,
  steps: number,
): Promise<PeriodRow> {
  if (!Number.isInteger(steps) || steps < 1) throw new DomainError("VALIDATION", "Số kỳ phải ≥ 1");
  let cur = period;
  for (let i = 0; i < steps; i++) cur = await ensureNextPeriod(ex, cur);
  return cur;
}

/** Các kỳ đã chốt chứa một trong các ngày. */
export async function closedPeriodsContaining(
  ex: Executor,
  dates: readonly LocalDate[],
): Promise<PeriodRow[]> {
  const out = new Map<string, PeriodRow>();
  for (const d of new Set(dates)) {
    const p = await findPeriodContainingDate(ex, d);
    if (p && p.status === "closed") out.set(p.id, p);
  }
  return [...out.values()];
}
