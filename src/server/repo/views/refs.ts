/** Mảnh view-model dùng chung: tham chiếu, kỳ, so sánh. */
import type {
  AccountRef,
  BudgetPeriodRefVM,
  CategoryRef,
  GoalRef,
  MoneyComparison,
  PeriodRefVM,
  PlannedItemRef,
} from "@/contracts";
import { toDateRangeVM, yearOf } from "@/contracts";
import { diffDays, type LocalDate } from "@/domain/dates";
import { yen, type Yen } from "@/domain/money";
import type * as s from "@/db/schema";
import { transitionProration } from "@/domain/budget";
import type { CoreData, ResolvedPeriod } from "./dataset";

export const accountRef = (a: s.AccountRow): AccountRef => ({
  id: a.id,
  name: a.name,
  type: a.type,
  archived: a.archivedAt !== null,
});

export const categoryRef = (c: s.CategoryRow): CategoryRef => ({
  id: c.id,
  name: c.name,
  kind: c.kind,
  spendingGroup: c.spendingGroup,
  archived: c.archivedAt !== null,
});

export const goalRef = (g: s.GoalRow): GoalRef => ({ id: g.id, name: g.name });

export function mustAccount(ds: CoreData, id: string): s.AccountRow {
  const a = ds.accountById.get(id);
  if (!a) throw new Error(`Thiếu tài khoản ${id}`);
  return a;
}

export function mustCategory(ds: CoreData, id: string): s.CategoryRow {
  const c = ds.categoryById.get(id);
  if (!c) throw new Error(`Thiếu danh mục ${id}`);
  return c;
}

export function rangeVM(
  _ds: unknown,
  range: { start: LocalDate; endExclusive: LocalDate },
  today: LocalDate,
) {
  return toDateRangeVM(range, yearOf(today));
}

export function periodRefVM(ds: CoreData, p: ResolvedPeriod, today: LocalDate): PeriodRefVM {
  const proration = transitionProration(p.shape, ds.schedules);
  return {
    ...rangeVM(ds, p.shape, today),
    periodId: p.row?.id ?? null,
    mode: p.shape.mode,
    isTransition: p.shape.isTransition,
    transition: proration
      ? {
          days: proration.days,
          fullPeriodDays: proration.fullPeriodDays,
          prorated: proration.days < proration.fullPeriodDays,
          label: `Kỳ chuyển tiếp ${proration.days} ngày · hạn mức theo tỷ lệ`,
        }
      : null,
  };
}

export function budgetPeriodRefVM(
  ds: CoreData,
  p: ResolvedPeriod,
  today: LocalDate,
): BudgetPeriodRefVM {
  return { ...periodRefVM(ds, p, today), status: p.row?.status ?? "not_created" };
}

export function compare(current: Yen, previous: Yen): MoneyComparison {
  const delta = yen(current - previous);
  return {
    current,
    previous,
    delta,
    deltaPct: previous === 0 ? null : Math.round((delta / previous) * 1000) / 10,
  };
}

export function plannedRef(ds: CoreData, p: s.PlannedItemRow, today: LocalDate): PlannedItemRef {
  const category = p.categoryId ? ds.categoryById.get(p.categoryId) : undefined;
  return {
    id: p.id,
    date: p.date as LocalDate,
    label: p.label,
    direction: p.direction,
    amount: yen(p.amount),
    account: accountRef(mustAccount(ds, p.accountId)),
    category: category ? categoryRef(category) : null,
    confirmed: p.confirmed,
    overdue: p.status === "planned" && p.date < today,
    daysFromToday: diffDays(today, p.date as LocalDate),
  };
}
