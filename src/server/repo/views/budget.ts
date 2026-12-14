/** View-model ngân sách (D6, D6a). Số liệu luôn từ `computeBudgetPeriod`. */
import type {
  BudgetLineDiff,
  BudgetLineSnapshot,
  ClosedSnapshotVM,
  AdvanceSummaryVM,
  BudgetLineAmounts,
  BudgetLineVM,
  BudgetMovementSideVM,
  BudgetMovementVM,
  BudgetPeriodVM,
  BudgetWarningVM,
  ReviewFlagVM,
  RolloverPreviewItemVM,
} from "@/contracts";
import { UNASSIGNED_LABEL } from "@/contracts";
import {
  planClose,
  type BudgetLine,
  type BudgetMovement,
  type BudgetPeriodComputation,
} from "@/domain/budget";
import { formatMoney, sumYen, yen, type Currency } from "@/domain/money";
import type { DateRange, LocalDate } from "@/domain/dates";
import type * as s from "@/db/schema";
import type { Executor } from "../executor";
import {
  budgetCategories,
  computeBudget,
  defaultAllocations,
  loadDataSet,
  resolveNextPeriod,
  resolvePeriod,
  resolvePreviousPeriod,
  type CoreData,
  type DataSet,
  type ResolvedPeriod,
} from "./dataset";
import { filterNav } from "./filter";
import { budgetPeriodRefVM, categoryRef, goalRef, periodRefVM, rangeVM } from "./refs";

export function amountsOf(line: BudgetLine): BudgetLineAmounts {
  const { categoryId: _c, ...amounts } = line;
  return amounts;
}

/** Ngưỡng "sắp hết": đã dùng ≥ 85% hạn mức sau điều chỉnh. */
export const NEAR_LIMIT_PCT = 85;

export function lineVM(ds: CoreData, line: BudgetLine): BudgetLineVM | null {
  if (!line.categoryId) return null;
  const c = ds.categoryById.get(line.categoryId);
  if (!c) return null;
  const usedPct =
    line.adjustedLimit > 0 ? Math.round((line.spent / line.adjustedLimit) * 100) : null;
  const status: BudgetLineVM["status"] =
    line.remaining < 0
      ? "over"
      : line.remaining === 0 && line.spent > 0
        ? "exact"
        : usedPct !== null && usedPct >= NEAR_LIMIT_PCT
          ? "near_limit"
          : "ok";
  const goal = c.rolloverGoalId ? ds.goalById.get(c.rolloverGoalId) : undefined;
  return {
    ...amountsOf(line),
    category: {
      ...categoryRef(c),
      rolloverPolicy: c.rolloverPolicy,
      rolloverGoal: goal ? goalRef(goal) : null,
    },
    status,
    usedPct,
  };
}

export function lineVMs(ds: CoreData, comp: BudgetPeriodComputation): BudgetLineVM[] {
  return comp.lines.map((l) => lineVM(ds, l)).filter((l): l is BudgetLineVM => l !== null);
}

// ---------------------------------------------------------------------------
// Movement
// ---------------------------------------------------------------------------

/** Tra cứu tối thiểu để dựng `BudgetMovementVM` (core, hoặc ngữ cảnh trong transaction ghi). */
export interface MovementLookup {
  periodById: ReadonlyMap<string, s.BudgetPeriodRow>;
  categoryById: ReadonlyMap<string, s.CategoryRow>;
  goalById: ReadonlyMap<string, s.GoalRow>;
  /** Id movement đã đảo `movementId` (nếu có). */
  reversedBy(movementId: string): string | null;
}

export function coreLookup(core: CoreData): MovementLookup {
  return {
    periodById: core.periodById,
    categoryById: core.categoryById,
    goalById: core.goalById,
    reversedBy: (id) => core.movements.find((x) => x.reversesMovementId === id)?.id ?? null,
  };
}

function sideVM(
  ds: MovementLookup,
  periodId: string | null,
  categoryId: string | null,
  goalId: string | null,
  today: LocalDate,
): BudgetMovementSideVM | null {
  if (!periodId && !goalId) return null;
  const p = periodId ? ds.periodById.get(periodId) : undefined;
  const c = categoryId ? ds.categoryById.get(categoryId) : undefined;
  const g = goalId ? ds.goalById.get(goalId) : undefined;
  return {
    period: p
      ? {
          ...rangeVM(
            ds,
            { start: p.start as LocalDate, endExclusive: p.endExclusive as LocalDate },
            today,
          ),
          periodId: p.id,
        }
      : null,
    category: c ? categoryRef(c) : null,
    goal: g ? goalRef(g) : null,
  };
}

export function movementVM(
  ds: MovementLookup,
  m: BudgetMovement,
  today: LocalDate,
): BudgetMovementVM {
  const reversedById = ds.reversedBy(m.id);
  const touchesClosed = [m.fromPeriodId, m.toPeriodId].some(
    (id) => id !== null && ds.periodById.get(id)?.status === "closed",
  );
  return {
    id: m.id,
    kind: m.kind,
    amount: m.amount,
    reason: m.reason,
    from: sideVM(ds, m.fromPeriodId, m.fromCategoryId, m.fromGoalId ?? null, today),
    to: sideVM(ds, m.toPeriodId, m.toCategoryId, m.toGoalId, today),
    createdAt: m.createdAt,
    reversesMovementId: m.reversesMovementId,
    reversedByMovementId: reversedById,
    canReverse: m.kind !== "reversal" && reversedById === null,
    touchesClosedPeriod: touchesClosed,
  };
}

// ---------------------------------------------------------------------------
// "Bù kỳ sau ¥X · Kỳ sau còn ¥Y"
// ---------------------------------------------------------------------------

/** Các advance (chưa bị đảo) mà kỳ `period` đã ứng từ kỳ kế tiếp. */
export function advanceSummary(
  ds: DataSet,
  period: ResolvedPeriod,
  today: LocalDate,
): AdvanceSummaryVM | null {
  if (!period.row) return null;
  const next = resolveNextPeriod(ds, period);
  if (!next.row) return null;
  const reversed = new Set(
    ds.movements.filter((m) => m.kind === "reversal").map((m) => m.reversesMovementId),
  );
  const advances = ds.movements.filter(
    (m) =>
      m.kind === "advance" &&
      m.toPeriodId === period.row!.id &&
      m.fromPeriodId === next.row!.id &&
      !reversed.has(m.id),
  );
  if (advances.length === 0) return null;
  const nextComp = computeBudget(ds, next);
  const perCategory = new Map<string | null, number>();
  for (const m of advances)
    perCategory.set(m.fromCategoryId, (perCategory.get(m.fromCategoryId) ?? 0) + m.amount);
  const items = [...perCategory].map(([categoryId, amount]) => {
    const line =
      categoryId === null
        ? nextComp.unassigned
        : nextComp.lines.find((l) => l.categoryId === categoryId);
    const c = categoryId ? ds.categoryById.get(categoryId) : undefined;
    return {
      category: c ? categoryRef(c) : null,
      amount: yen(amount),
      nextPeriodBase: line?.base ?? yen(0),
      nextPeriodRemaining: line?.remaining ?? yen(0),
    };
  });
  return {
    nextPeriod: { ...rangeVM(ds, next.shape, today), periodId: next.row.id },
    owedToNextPeriod: sumYen(items.map((i) => i.amount)),
    nextPeriodRemaining: sumYen(items.map((i) => i.nextPeriodRemaining)),
    items,
  };
}

/** Câu hiển thị "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000". */
export function advanceSummaryText(
  summary: AdvanceSummaryVM | null,
  currency: Currency,
): string | null {
  if (!summary) return null;
  const m = (v: number) => formatMoney(v, currency);
  return `Bù kỳ sau ${m(summary.owedToNextPeriod)} · Kỳ sau còn ${m(summary.nextPeriodRemaining)}`;
}

// ---------------------------------------------------------------------------
// Trang Ngân sách
// ---------------------------------------------------------------------------

function destinationLabel(
  ds: CoreData,
  policy: string,
  categoryName: string,
  nextLabel: string,
  goalId: string | null,
) {
  if (policy === "carry") return `${categoryName} · ${nextLabel}`;
  if (policy === "return_unassigned" || policy === "unassigned_carry")
    return `${UNASSIGNED_LABEL} · ${nextLabel}`;
  return (goalId ? ds.goalById.get(goalId)?.name : undefined) ?? "Quỹ mục tiêu";
}

export function reviewFlagVM(f: s.PeriodReviewFlagRow): ReviewFlagVM {
  return {
    id: f.id,
    reason: f.reason,
    message: f.message,
    transactionId: f.transactionId,
    movementId: f.movementId,
    createdAt: f.createdAt,
    resolvedAt: f.resolvedAt,
  };
}

/** Khoảng giao dịch trang Ngân sách cần: kỳ đang xem + kỳ kế (cho "Bù kỳ sau"). */
export function budgetSpan(core: CoreData, anchor: LocalDate): DateRange {
  const period = resolvePeriod(core, anchor);
  const next = resolveNextPeriod(core, period);
  return { start: period.shape.start, endExclusive: next.shape.endExclusive };
}

export async function buildBudgetPeriodVM(
  ex: Executor,
  anchor: LocalDate,
  today: LocalDate,
): Promise<BudgetPeriodVM> {
  const ds = await loadDataSet(ex, today, (c) => budgetSpan(c, anchor), { planning: false });
  const period = resolvePeriod(ds, anchor);
  const previous = resolvePreviousPeriod(ds, period);
  const next = resolveNextPeriod(ds, period);
  const comp = computeBudget(ds, period);
  const closedSnapshot = closedSnapshotVM(ds, period);
  const lines = closedSnapshot
    ? withSnapshotDiff(lineVMs(ds, comp), closedSnapshot)
    : lineVMs(ds, comp);
  const status = period.row?.status ?? "not_created";
  const nextLabel = rangeVM(ds, next.shape, today).label;

  const activeExpense = ds.categories.filter((c) => c.kind === "expense" && c.archivedAt === null);
  const setup = period.row
    ? null
    : {
        // D6b: kỳ chuyển tiếp dự kiến cũng xem trước theo tỷ lệ.
        previewAllocations: defaultAllocations(ds, period.shape).map((a) => ({
          category: categoryRef(ds.categoryById.get(a.categoryId)!),
          amount: a.amount,
        })),
        previewTotal: sumYen(defaultAllocations(ds, period.shape).map((a) => a.amount)),
        categoriesWithoutDefault: activeExpense
          .filter((c) => c.defaultLimit === null)
          .map(categoryRef),
      };

  // #3 (D28): câu cảnh báo theo đơn vị sổ, không viết cứng ¥.
  const money = (v: number) => formatMoney(v, ds.settings.currency);
  const warnings: BudgetWarningVM[] = [];
  for (const l of lines) {
    if (l.remaining >= 0) continue;
    warnings.push({
      code: "CATEGORY_OVERSPENT",
      message: `${l.category.name} vượt ${money(-l.remaining)}`,
      categoryId: l.category.id,
      amount: yen(-l.remaining),
    });
    // Âm do bị kỳ trước ứng: nếu không có phần ứng thì đã không âm.
    if (l.advanceOut > 0 && l.remaining + l.advanceOut >= 0) {
      warnings.push({
        code: "PERIOD_NEGATIVE_FROM_ADVANCE",
        message: `${l.category.name} âm vì đã bị kỳ trước ứng ${money(l.advanceOut)}`,
        categoryId: l.category.id,
        amount: yen(-l.remaining),
      });
    }
  }
  if (comp.unassigned.remaining < 0) {
    warnings.push({
      code: "UNASSIGNED_NEGATIVE",
      message: `Quỹ ${UNASSIGNED_LABEL} đang âm ${money(-comp.unassigned.remaining)}`,
      categoryId: null,
      amount: yen(-comp.unassigned.remaining),
    });
  }

  const blockers: string[] = [];
  if (status === "not_created") blockers.push("Kỳ chưa được thiết lập ngân sách");
  if (status === "closed") blockers.push("Kỳ đã chốt");
  if (today < period.shape.endExclusive) blockers.push("Kỳ chưa kết thúc");

  let rolloverPreview: RolloverPreviewItemVM[] = [];
  if (status === "open") {
    const plan = planClose(comp, budgetCategories(ds), next.row?.id ?? "next");
    rolloverPreview = plan.rollovers
      .filter((r) => r.fromCategoryId !== null)
      .map((r) => {
        const c = ds.categoryById.get(r.fromCategoryId!)!;
        return {
          category: categoryRef(c),
          policy: c.rolloverPolicy,
          amount: r.amount,
          destinationLabel: destinationLabel(ds, r.policy, c.name, nextLabel, r.toGoalId),
        };
      });
  }

  const periodId = period.row?.id;
  return {
    today,
    period: budgetPeriodRefVM(ds, period, today),
    isPreview: !period.row,
    setup,
    previousPeriod: periodRefVM(ds, previous, today),
    nextPeriod: periodRefVM(ds, next, today),
    lines,
    unassigned: amountsOf(comp.unassigned),
    totals: comp.totals,
    movements: periodId
      ? ds.movements
          .filter((m) => m.fromPeriodId === periodId || m.toPeriodId === periodId)
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((m) => movementVM(coreLookup(ds), m, today))
      : [],
    advanceSummary: advanceSummary(ds, period, today),
    warnings,
    reviewFlags: periodId
      ? ds.reviewFlags.filter((f) => f.periodId === periodId).map(reviewFlagVM)
      : [],
    closing: {
      status,
      closedAt: period.row?.closedAt ?? null,
      canClose: blockers.length === 0,
      blockers,
      rolloverPreview,
      overspent: lines
        .filter((l) => l.remaining < 0)
        .map((l) => ({ category: l.category, remaining: l.remaining })),
    },
    closedSnapshot,
    nav: filterNav(ds, {
      range: rangeOfShape(period),
      previous: rangeOfShape(previous),
      next: rangeOfShape(next),
    }),
  };
}

const rangeOfShape = (p: ResolvedPeriod): DateRange => ({
  start: p.shape.start,
  endExclusive: p.shape.endExclusive,
});

// ---------------------------------------------------------------------------
// Kỳ đã chốt: "Số liệu khi chốt" và chênh với "Hiện tại" (D6)
// ---------------------------------------------------------------------------

const AMOUNT_KEYS = [
  "base",
  "adjustments",
  "transferIn",
  "transferOut",
  "advanceIn",
  "advanceOut",
  "rolloverIn",
  "rolloverOut",
  "adjustedLimit",
  "spent",
  "remaining",
] as const satisfies readonly (keyof BudgetLineAmounts)[];

/** Snapshot bất biến của kỳ đã chốt; `null` nếu kỳ chưa chốt/chưa tạo. */
export function closedSnapshotVM(ds: CoreData, period: ResolvedPeriod): ClosedSnapshotVM | null {
  const row = period.row;
  if (!row || row.status !== "closed" || row.closedAt === null) return null;
  const order = new Map(ds.categories.map((c, i) => [c.id, i]));
  // Theo thứ tự danh mục; danh mục lạ rồi tới Chưa phân bổ ở cuối.
  const rank = (id: string | null) =>
    id === null ? Number.MAX_SAFE_INTEGER : (order.get(id) ?? 1e9);
  const lines: BudgetLineSnapshot[] = ds.snapshots
    .filter((x) => x.periodId === row.id)
    .sort((a, b) => rank(a.categoryId) - rank(b.categoryId))
    .map((x) => {
      const c = x.categoryId ? ds.categoryById.get(x.categoryId) : undefined;
      const amounts = Object.fromEntries(
        AMOUNT_KEYS.map((k) => [k, yen(x[k])]),
      ) as unknown as BudgetLineAmounts;
      return { ...amounts, categoryId: x.categoryId, category: c ? categoryRef(c) : null };
    });
  return { closedAt: new Date(row.closedAt).toISOString(), lines };
}

/** Chênh "hiện tại − khi chốt" từng cột; `null` nếu không lệch. Danh mục không có trong snapshot so với 0. */
export function snapshotDiff(
  live: BudgetLineAmounts,
  snap: BudgetLineAmounts | undefined,
): BudgetLineDiff | null {
  const diff: BudgetLineDiff = {};
  for (const k of AMOUNT_KEYS) {
    const d = live[k] - (snap?.[k] ?? 0);
    if (d !== 0) diff[k] = yen(d);
  }
  return Object.keys(diff).length > 0 ? diff : null;
}

function withSnapshotDiff(lines: BudgetLineVM[], snapshot: ClosedSnapshotVM): BudgetLineVM[] {
  const byCategory = new Map(snapshot.lines.map((l) => [l.categoryId, l]));
  return lines.map((l) => ({ ...l, snapshotDiff: snapshotDiff(l, byCategory.get(l.category.id)) }));
}
