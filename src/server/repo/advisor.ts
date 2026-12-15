/**
 * Tư vấn phân bổ + đánh giá tháng (D25): gom dữ liệu, gọi bộ tính `src/domain/advisor/`, dựng
 * view-model, lưu đánh giá, áp dụng phương án.
 *
 * Đọc (BE-3): các bảng nhỏ qua `loadCore`; chi tiêu và thu nhập của các kỳ lịch sử bằng SUM … GROUP BY
 * ở SQL, chỉ trong `[kỳ cũ nhất, kỳ hiện tại)`; không nạp giao dịch thô.
 *
 * Không `server-only` để test dùng được; code ứng dụng gọi qua query/action có cổng chủ sở hữu.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import {
  ADVISOR_REGENERATE_COOLDOWN_MS,
  ADVISOR_VARIANT_LABELS,
  SPECIAL_CATEGORY_NAME,
  type AdvisorIncomeVM,
  type AdvisorNarrativeVM,
  type AdvisorReviewStatus,
  type AdvisorTargetPeriodVM,
  type AdvisorVariant,
  type AllocationPlanVM,
  type CategoryAssessmentVM,
  type MonthlyReviewVM,
  type SpendingAssessmentVM,
} from "@/contracts/advisor";
import * as a from "@/db/advisor-schema";
import * as s from "@/db/schema";
import {
  assessSpending,
  bucketOf,
  buildAllocationPlan,
  computeCarryover,
  rulesNarrative,
  type AdvisorCategory,
  type AllocationPlan,
  type HistoryPeriod,
  type PlanCategoryInput,
  type PlanGoalInput,
  type SpendingAssessment,
} from "@/domain/advisor";
import {
  computeBudgetPeriod,
  goalBalances,
  goalNetForPeriod,
  type BudgetPeriodComputation,
} from "@/domain/budget";
import { computeGoalReserve } from "@/domain/cashflow";
import { addDays, diffDays, minDate, type DateRange, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { yen, type Currency, type Yen } from "@/domain/money";
import {
  ADVISOR_KEY_PREFIX,
  advisorHeldByGoal,
  effectivePolicy,
  lastApplication,
  loadAdvisorSettings,
  loadGoalTargets,
  loadPeriodPlan,
  type AdvisorSettings,
  type PeriodPlanState,
} from "./advisor-store";
import { loadIncomeBasis } from "./budget-methods";
import { loadLoanRepaymentsDue } from "./loans";
import type { LoanDueVM } from "@/contracts/loans";
import type { Executor } from "./executor";
import { loadGoalSpendings } from "./goals";
import { sumEffectsBefore } from "./transactions";
import {
  budgetCategories,
  categoryRef,
  defaultAllocations,
  goalRef,
  loadCore,
  rangeVM,
  resolveNextPeriod,
  resolvePeriod,
  resolvePreviousPeriod,
  type CoreData,
  type ResolvedPeriod,
} from "./views";
import { loadCashflowPlanning } from "./views/planning-flows";

const MAX_HISTORY = 6;
const MAX_GOAL_PERIODS = 240;

// ---------------------------------------------------------------------------
// Gom dữ liệu
// ---------------------------------------------------------------------------

export interface AdvisorData {
  core: CoreData;
  today: LocalDate;
  currency: Currency;
  /** Kỳ được áp dụng phương án. */
  target: ResolvedPeriod;
  targetNext: ResolvedPeriod;
  /** Kỳ đã qua, cũ → mới (≤ 6), kỳ cuối = kỳ ngay trước kỳ neo. Rỗng = chưa có dữ liệu. */
  history: HistoryPeriod[];
  /** Kỳ ngay trước kỳ neo (kỳ được đánh giá); null nếu chưa có dữ liệu cho kỳ đó. */
  reviewed: ResolvedPeriod | null;
  categories: AdvisorCategory[];
  reviewedIncome: { amount: Yen; source: "actual" | "planned" | "mixed" | "none" };
  targetIncome: AdvisorIncomeVM;
  /** Hạn mức cơ bản hiện tại của kỳ đích (hoặc mặc định D6a). */
  targetLimits: Map<string, Yen>;
  commitments: Map<string, Yen>;
  otherCommitments: Yen;
  goals: PlanGoalInput[];
  liquidUnreserved: Yen;
  /** D25b (#11): đã chi theo danh mục trong kỳ đích tới hôm nay (rỗng nếu kỳ chưa bắt đầu). */
  spentSoFar: Map<string, Yen>;
  /** D25b §3: khoản đặc biệt của kỳ đích. */
  periodPlan: PeriodPlanState;
  /** D25b: tiền thừa kỳ trước (đứng ngoài 20 %). */
  carryover: { amount: Yen; projected: boolean };
  /** D25b: trả nợ đến hạn trong kỳ đích (D27, gồm quá hạn chưa trả khi kỳ đích đã bắt đầu). */
  debts: LoanDueVM[];
  /** D25b (#1): Chưa phân bổ còn lại của kỳ đích (≥ 0; kỳ chưa tạo = 0). */
  unassignedAvailable: Yen;
  /** D25b (#2): số tư vấn muốn nạp / đã nạp cho từng quỹ ở kỳ đích. */
  goalTargets: Map<string, Yen>;
  advisorHeld: Map<string, number>;
  lastApplication: { appliedAt: number; variant: AdvisorVariant } | null;
  settings: AdvisorSettings;
}

export interface AdvisorScope {
  /** Đánh giá kỳ này: lịch sử kết thúc ở kỳ này, kỳ đích = kỳ kế. */
  reviewedStart?: LocalDate;
  /** Lập phương án cho kỳ này (mặc định kỳ chứa hôm nay); lịch sử = các kỳ đã qua trước kỳ hiện tại. */
  targetStart?: LocalDate;
}

const INCOME_LABELS: Record<AdvisorIncomeVM["source"], string> = {
  actual: "Theo lương đã nhận",
  planned: "Dự kiến từ lương chưa nhận",
  mixed: "Một phần dự kiến từ lương chưa nhận",
  history: "Theo trung vị thu nhập các kỳ trước",
  none: "Chưa có thu nhập cho kỳ này",
};

function exactPeriod(core: CoreData, start: LocalDate, field: string): ResolvedPeriod {
  const p = resolvePeriod(core, start);
  if (p.shape.start !== start)
    throw new DomainError("VALIDATION", "Ngày không phải ngày bắt đầu kỳ", {
      [field]: [`Kỳ chứa ngày này bắt đầu từ ${p.shape.start}`],
    });
  return p;
}

/** Chi tiêu ròng theo (ngày, danh mục) và thu nhập theo ngày trong `[start, end)`, gom ở SQL. */
async function loadAggregates(ex: Executor, range: DateRange) {
  const t = s.transactions;
  const sp = s.transactionSplits;
  const inRange = and(
    isNull(t.deletedAt),
    gte(t.date, range.start),
    lt(t.date, range.endExclusive),
  );
  const [spend, income] = await Promise.all([
    ex
      .select({
        date: t.date,
        categoryId: sp.categoryId,
        total: sql<number>`sum(case when ${t.type} = 'expense' then ${sp.amount} else -${sp.amount} end)`,
      })
      .from(sp)
      .innerJoin(t, eq(t.id, sp.transactionId))
      .where(and(inRange, inArray(t.type, ["expense", "refund"])))
      .groupBy(t.date, sp.categoryId),
    ex
      .select({ date: t.date, total: sql<number>`sum(${t.amount})` })
      .from(t)
      .where(and(inRange, eq(t.type, "income")))
      .groupBy(t.date),
  ]);
  return { spend, income };
}

/**
 * Kỳ đích mặc định của phương án (#11, D25b): kỳ chứa hôm nay, hoặc kỳ kế khi kỳ đó đã qua quá
 * nửa. Dùng chung cho `planAllocation` không chỉ định kỳ, kế hoạch tháng và thẻ gợi ý, để khoản
 * đặc biệt người dùng nhập luôn nằm trong bảng phân bổ đang xem.
 */
export function defaultTargetPeriod(core: CoreData, today: LocalDate): ResolvedPeriod {
  const current = resolvePeriod(core, today);
  return pastHalf(current, today) ? resolveNextPeriod(core, current) : current;
}

/** Kỳ đã qua quá nửa (tính cả hôm nay). */
export function pastHalf(p: ResolvedPeriod, today: LocalDate): boolean {
  if (today < p.shape.start || today >= p.shape.endExclusive) return false;
  const total = diffDays(p.shape.start, p.shape.endExclusive);
  const elapsed = diffDays(p.shape.start, today) + 1;
  return elapsed * 2 > total;
}

/** Khóa movement điều chỉnh "thu nhập chưa phân bổ → tiết kiệm" khi chốt kỳ `periodId`. */
export const carryoverKey = (periodId: string) => `${ADVISOR_KEY_PREFIX}carryover:${periodId}`;

/** Tiền thừa của một kỳ theo chính sách hiệu lực (D25b). */
export function carryoverFromComputation(
  core: Pick<CoreData, "categoryById">,
  comp: BudgetPeriodComputation,
  income: number,
  settings: AdvisorSettings,
) {
  return computeCarryover({
    lines: comp.lines.flatMap((l) => {
      const cat = l.categoryId ? core.categoryById.get(l.categoryId) : undefined;
      return cat
        ? [
            {
              categoryId: cat.id,
              remaining: l.remaining,
              policy: effectivePolicy(cat, settings),
            },
          ]
        : [];
    }),
    unassignedRemaining: comp.unassigned.remaining,
    income,
    baseTotal: comp.lines.reduce((a, l) => a + l.base, 0),
  });
}

function periodsLeftUntil(core: CoreData, from: ResolvedPeriod, due: LocalDate): number {
  if (due < from.shape.endExclusive) return 1;
  let cur = from;
  for (let n = 1; n <= MAX_GOAL_PERIODS; n++) {
    if (cur.shape.start <= due && due < cur.shape.endExclusive) return n;
    cur = resolveNextPeriod(core, cur);
  }
  return MAX_GOAL_PERIODS;
}

export async function loadAdvisorData(
  ex: Executor,
  today: LocalDate,
  scope: AdvisorScope = {},
): Promise<AdvisorData> {
  const core = await loadCore(ex, today);
  const current = resolvePeriod(core, today);
  let anchor: ResolvedPeriod;
  let target: ResolvedPeriod;
  if (scope.reviewedStart) {
    const reviewed = exactPeriod(core, scope.reviewedStart, "periodStart");
    anchor = resolveNextPeriod(core, reviewed);
    // #11: kỳ đích đã qua quá nửa ⇒ phương án cho kỳ kế.
    target = pastHalf(anchor, today) ? resolveNextPeriod(core, anchor) : anchor;
  } else {
    anchor = current;
    target = scope.targetStart
      ? exactPeriod(core, scope.targetStart, "targetPeriodStart")
      : defaultTargetPeriod(core, today);
  }
  const targetNext = resolveNextPeriod(core, target);

  // Lịch sử: tối đa 6 kỳ ngay trước kỳ neo, chỉ kỳ có dữ liệu (kết thúc sau giao dịch đầu tiên).
  const first = core.firstTransactionDate;
  const resolvedHistory: ResolvedPeriod[] = [];
  if (first) {
    let p = resolvePreviousPeriod(core, anchor);
    while (resolvedHistory.length < MAX_HISTORY && p.shape.endExclusive > first) {
      resolvedHistory.unshift(p);
      if (p.shape.start <= first) break;
      p = resolvePreviousPeriod(core, p);
    }
  }
  const reviewed = resolvedHistory.at(-1) ?? null;

  const histRange: DateRange | null =
    resolvedHistory.length > 0
      ? { start: resolvedHistory[0]!.shape.start, endExclusive: anchor.shape.start }
      : null;
  const targetRange = { start: target.shape.start, endExclusive: target.shape.endExclusive };
  const liquidAsOf = minDate(today, addDays(target.shape.start, -1));

  const prev = resolvePreviousPeriod(core, target);
  const prevRange = { start: prev.shape.start, endExclusive: prev.shape.endExclusive };
  const prevEnded = prev.shape.endExclusive <= today;
  const spentEnd = minDate(addDays(today, 1), target.shape.endExclusive);
  const [
    aggregates,
    targetIncomeBasis,
    reviewedIncomeBasis,
    spendings,
    effects,
    planning,
    spentAgg,
    prevAgg,
    prevIncome,
    periodPlan,
    settings,
    goalTargets,
    lastApp,
    loanDues,
  ] = await Promise.all([
    histRange ? loadAggregates(ex, histRange) : Promise.resolve({ spend: [], income: [] }),
    loadIncomeBasis(ex, targetRange),
    reviewed
      ? loadIncomeBasis(ex, {
          start: reviewed.shape.start,
          endExclusive: reviewed.shape.endExclusive,
        })
      : Promise.resolve(null),
    loadGoalSpendings(ex),
    sumEffectsBefore(ex, addDays(liquidAsOf, 1)),
    loadCashflowPlanning(ex, core, today, target.shape.endExclusive),
    target.shape.start < spentEnd
      ? loadAggregates(ex, { start: target.shape.start, endExclusive: spentEnd })
      : Promise.resolve({ spend: [], income: [] }),
    prev.row && prevEnded && prev.row.status !== "closed"
      ? loadAggregates(ex, prevRange)
      : Promise.resolve({ spend: [], income: [] }),
    prev.row && prevEnded && prev.row.status !== "closed"
      ? loadIncomeBasis(ex, prevRange)
      : Promise.resolve(null),
    loadPeriodPlan(ex, target.shape.start),
    loadAdvisorSettings(ex),
    target.row ? loadGoalTargets(ex, target.row.id) : Promise.resolve(new Map<string, Yen>()),
    target.row ? lastApplication(ex, target.row.id) : Promise.resolve(null),
    loadLoanRepaymentsDue(ex, targetRange, today),
  ]);

  // Chi/thu theo kỳ lịch sử.
  const history: HistoryPeriod[] = resolvedHistory.map((p) => {
    const range = { start: p.shape.start, endExclusive: p.shape.endExclusive };
    const spending = new Map<string, Yen>();
    for (const r of aggregates.spend) {
      if (r.date < range.start || r.date >= range.endExclusive) continue;
      spending.set(r.categoryId, yen((spending.get(r.categoryId) ?? 0) + Number(r.total)));
    }
    let income = 0;
    for (const r of aggregates.income) {
      if (r.date >= range.start && r.date < range.endExclusive) income += Number(r.total);
    }
    let limits: Map<string, Yen> | null = null;
    if (p.row) {
      const id = p.row.id;
      const comp = computeBudgetPeriod(
        { id, ...range },
        {
          categories: budgetCategories(core),
          allocations: core.allocations
            .filter((x) => x.periodId === id)
            .map((x) => ({ categoryId: x.categoryId, amount: yen(x.amount) })),
          movements: core.movements.filter((m) => m.fromPeriodId === id || m.toPeriodId === id),
          spending,
        },
      );
      limits = new Map();
      for (const line of comp.lines) {
        if (line.categoryId && line.adjustedLimit > 0)
          limits.set(line.categoryId, line.adjustedLimit);
      }
    }
    return {
      ...range,
      coverage: first && range.start >= first ? "full" : "partial",
      spending,
      limits,
      income: yen(income),
    };
  });

  const categories: AdvisorCategory[] = core.categories
    .filter((c) => c.kind === "expense")
    .map((c) => ({
      id: c.id,
      name: c.name,
      group: c.spendingGroup,
      archived: c.archivedAt !== null,
    }));

  // Thu nhập kỳ đích (D13.2), thiếu thì trung vị thu nhập các kỳ đầy đủ.
  let targetIncome: AdvisorIncomeVM;
  if (targetIncomeBasis.amount > 0 && targetIncomeBasis.source !== "none") {
    targetIncome = {
      amount: targetIncomeBasis.amount,
      source: targetIncomeBasis.source,
      label: INCOME_LABELS[targetIncomeBasis.source],
    };
  } else {
    const incomes = history
      .filter((h) => h.coverage === "full" && h.income > 0)
      .map((h) => h.income)
      .sort((x, y) => x - y);
    const mid = Math.floor(incomes.length / 2);
    const median =
      incomes.length === 0
        ? 0
        : incomes.length % 2 === 1
          ? incomes[mid]!
          : Math.floor((incomes[mid - 1]! + incomes[mid]!) / 2);
    targetIncome =
      median > 0
        ? { amount: yen(median), source: "history", label: INCOME_LABELS.history }
        : { amount: yen(0), source: "none", label: INCOME_LABELS.none };
  }

  // Hạn mức hiện tại của kỳ đích.
  const targetLimits = new Map<string, Yen>();
  if (target.row) {
    const id = target.row.id;
    for (const x of core.allocations)
      if (x.periodId === id) targetLimits.set(x.categoryId, yen(x.amount));
  } else {
    for (const x of defaultAllocations(core, target.shape))
      targetLimits.set(x.categoryId, x.amount);
  }

  // Khoản chi kế hoạch/định kỳ đã biết trong kỳ đích, theo danh mục (làm sàn cho danh mục đó).
  // Khoản không gắn danh mục (trả thẻ, chuyển khoản…) KHÔNG trừ khỏi thu nhập: chi thật luôn có
  // danh mục và đã nằm trong lịch sử chi (trả thẻ = chi trên thẻ), trừ thêm sẽ tính trùng.
  const commitments = new Map<string, Yen>();
  const add = (categoryId: string | null, amount: number) => {
    if (categoryId !== null)
      commitments.set(categoryId, yen((commitments.get(categoryId) ?? 0) + amount));
  };
  for (const pi of core.plannedRows) {
    if (pi.direction !== "out" || pi.status === "cancelled") continue;
    if (pi.date < targetRange.start || pi.date >= targetRange.endExclusive) continue;
    add(pi.categoryId, pi.amount);
  }
  for (const v of planning.virtualOccurrences) {
    if (v.direction !== "out" || v.date < targetRange.start || v.date >= targetRange.endExclusive)
      continue;
    add(v.categoryId, v.amount);
  }
  const other = 0;

  // Quỹ mục tiêu đang dùng.
  const balances = goalBalances(core.movements, spendings);
  const netThisPeriod = target.row
    ? goalNetForPeriod(target.row.id, core.movements)
    : new Map<string, Yen>();
  const goals: PlanGoalInput[] = core.goals
    .filter((g) => g.archivedAt === null)
    .map((g) => ({
      id: g.id,
      name: g.name,
      targetAmount: g.targetAmount === null ? null : yen(g.targetAmount),
      targetDate: (g.targetDate as LocalDate | null) ?? null,
      held: balances.get(g.id)?.held ?? yen(0),
      periodsLeft: g.targetDate ? periodsLeftUntil(core, target, g.targetDate as LocalDate) : null,
      heldThisPeriod: yen(Math.max(0, netThisPeriod.get(g.id) ?? 0)),
    }));

  // Tiền thanh khoản chưa giữ cho quỹ, tính tới hết ngày trước kỳ đích (ổn định trong kỳ).
  let liquid = 0;
  for (const acc of core.accounts) {
    if (!acc.includeInCashflow || acc.archivedAt !== null) continue;
    liquid += acc.openingBalance + (effects.get(acc.id) ?? 0);
  }
  const reserve = computeGoalReserve(core.movements, spendings).total;

  // #11: đã chi trong kỳ đích tới hôm nay.
  const spentSoFar = new Map<string, Yen>();
  for (const r of spentAgg.spend) {
    spentSoFar.set(r.categoryId, yen((spentSoFar.get(r.categoryId) ?? 0) + Number(r.total)));
  }

  // Tiền thừa kỳ trước: đã chốt ⇒ đọc sổ cái; đã hết nhưng chưa chốt ⇒ dự kiến.
  let carryover = { amount: yen(0), projected: true };
  if (prev.row && prev.row.status === "closed" && target.row) {
    const prevId = prev.row.id;
    const targetId = target.row.id;
    let sum = 0;
    for (const m of core.movementRows) {
      const intoSavings =
        m.toPeriodId === targetId && m.toCategoryId === null && m.toGoalId === null;
      if (!intoSavings) continue;
      if (m.kind === "rollover" && m.fromPeriodId === prevId) sum += m.amount;
      if (m.kind === "adjustment" && m.idempotencyKey === carryoverKey(prevId)) sum += m.amount;
    }
    carryover = { amount: yen(sum), projected: false };
  } else if (prev.row && prevEnded && prevIncome) {
    const spending = new Map<string, Yen>();
    for (const r of prevAgg.spend)
      spending.set(r.categoryId, yen((spending.get(r.categoryId) ?? 0) + Number(r.total)));
    const id = prev.row.id;
    const comp = computeBudgetPeriod(
      { id, ...prevRange },
      {
        categories: budgetCategories(core),
        allocations: core.allocations
          .filter((x) => x.periodId === id)
          .map((x) => ({ categoryId: x.categoryId, amount: yen(x.amount) })),
        movements: core.movements.filter((m) => m.fromPeriodId === id || m.toPeriodId === id),
        spending,
      },
    );
    const co = carryoverFromComputation(core, comp, prevIncome.amount, settings);
    carryover = { amount: co.total, projected: true };
  }

  // #1: Chưa phân bổ còn lại của kỳ đích (nguồn duy nhất để nạp quỹ).
  let unassignedAvailable = yen(0);
  if (target.row) {
    const id = target.row.id;
    const comp = computeBudgetPeriod(
      { id, ...targetRange },
      {
        categories: budgetCategories(core),
        allocations: core.allocations
          .filter((x) => x.periodId === id)
          .map((x) => ({ categoryId: x.categoryId, amount: yen(x.amount) })),
        movements: core.movements.filter((m) => m.fromPeriodId === id || m.toPeriodId === id),
        spending: new Map(),
      },
    );
    unassignedAvailable = yen(Math.max(0, comp.unassigned.remaining));
  }

  return {
    core,
    today,
    currency: core.settings.currency,
    target,
    targetNext,
    spentSoFar,
    periodPlan,
    carryover,
    debts: loanDues.items,
    unassignedAvailable,
    goalTargets,
    advisorHeld: target.row ? advisorHeldByGoal(core, target.row.id) : new Map(),
    lastApplication: lastApp ? { appliedAt: lastApp.appliedAt, variant: lastApp.variant } : null,
    settings,
    history,
    reviewed,
    categories,
    reviewedIncome: reviewedIncomeBasis
      ? { amount: reviewedIncomeBasis.amount, source: reviewedIncomeBasis.source }
      : { amount: yen(0), source: "none" },
    targetIncome,
    targetLimits,
    commitments,
    otherCommitments: yen(other),
    goals,
    liquidUnreserved: yen(Math.max(0, liquid - reserve)),
  };
}

// ---------------------------------------------------------------------------
// Tính
// ---------------------------------------------------------------------------

export interface PlanRequest {
  variant: AdvisorVariant;
  desiredSavings?: Yen;
  priorityGoalIds?: readonly string[];
}

export function assessmentOf(data: AdvisorData): SpendingAssessment | null {
  if (data.history.length === 0) return null;
  return assessSpending({
    currency: data.currency,
    categories: data.categories,
    history: data.history,
    income: data.reviewedIncome,
  });
}

/**
 * D39 (Nhận lương): thay số đầu vào của phương án mà không đổi bộ tính — thu nhập người dùng nhập,
 * khoản lớn tháng này (thay khoản đặc biệt đã lưu) và hệ số siết/nới điểm khởi đầu từng danh mục.
 */
export interface PlanOverrides {
  income?: Yen;
  specialItems?: { id: string; name: string; amount: Yen; categoryId: string | null }[];
  /** Nhân trung vị (hoặc hạn mức hiện tại khi chưa có lịch sử) của danh mục. */
  baselineFactor?: ReadonlyMap<string, number>;
}

export function planOf(
  data: AdvisorData,
  assessment: SpendingAssessment | null,
  req: PlanRequest,
  overrides: PlanOverrides = {},
): AllocationPlan {
  const stats = new Map(assessment?.categories.map((c) => [c.categoryId, c]) ?? []);
  const specialItems =
    overrides.specialItems ??
    data.periodPlan.items.map((x) => ({
      id: x.id,
      name: x.name,
      amount: yen(x.maxAmount),
      categoryId: x.categoryId,
    }));
  const factorOf = (id: string) => overrides.baselineFactor?.get(id) ?? 1;
  const scale = (v: Yen, f: number): Yen => (f === 1 ? v : yen(Math.max(0, Math.round(v * f))));
  const known = new Set(data.goals.map((g) => g.id));
  for (const id of req.priorityGoalIds ?? []) {
    if (!known.has(id))
      throw new DomainError("VALIDATION", "Quỹ không tồn tại hoặc đã lưu trữ", {
        priorityGoalIds: ["Quỹ không tồn tại hoặc đã lưu trữ"],
      });
  }
  const specialCats = new Set(specialItems.flatMap((x) => (x.categoryId ? [x.categoryId] : [])));
  const categories: PlanCategoryInput[] = data.core.categories
    .filter((c) => c.kind === "expense" && c.archivedAt === null)
    .map((c) => {
      const st = stats.get(c.id);
      const f = factorOf(c.id);
      const periods = st?.periods ?? 0;
      const limit = data.targetLimits.get(c.id) ?? null;
      return {
        id: c.id,
        name: c.name,
        bucket: bucketOf(c.spendingGroup),
        median: scale(st?.median ?? yen(0), f),
        periods,
        volatilityPct: st?.volatilityPct ?? null,
        last: st?.last ?? yen(0),
        currentLimit: limit !== null && periods === 0 ? scale(limit, f) : limit,
        commitment: data.commitments.get(c.id) ?? yen(0),
        spentSoFar: yen(Math.max(0, data.spentSoFar.get(c.id) ?? 0)),
      };
    })
    // Bỏ danh mục không có lịch sử, hạn mức, khoản định kỳ, chi kỳ này hay khoản đặc biệt.
    .filter(
      (c) =>
        (c.periods > 0 && c.median > 0) ||
        c.currentLimit !== null ||
        c.commitment > 0 ||
        (c.spentSoFar ?? 0) > 0 ||
        specialCats.has(c.id),
    );
  return buildAllocationPlan({
    variant: req.variant,
    currency: data.currency,
    income: overrides.income ?? data.targetIncome.amount,
    fullPeriods: assessment?.fullPeriods ?? 0,
    otherCommitments: data.otherCommitments,
    categories,
    goals: data.goals,
    liquidUnreserved: data.liquidUnreserved,
    desiredSavings: req.desiredSavings,
    priorityGoalIds: req.priorityGoalIds,
    specialItems,
    carryoverSavings: data.carryover.amount,
    debtRepayments: data.debts.map((x) => ({
      id: `debt:${x.loanId}:${x.date}`,
      loanId: x.loanId,
      label: x.label,
      counterpartyName: x.counterpartyName,
      date: x.date,
      amount: x.amount,
      overdue: x.overdue,
    })),
  });
}

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

const BUCKET_LABELS = {
  fixed: "Cố định",
  essential: "Thiết yếu",
  flexible: "Linh hoạt",
  savings: "Tiết kiệm & dự phòng",
  goals: "Quỹ mục tiêu",
} as const;

export function assessmentVM(data: AdvisorData, x: SpendingAssessment): SpendingAssessmentVM {
  const { core, today } = data;
  const categories: CategoryAssessmentVM[] = x.categories.map((c) => ({
    id: c.id,
    category: categoryRef(core.categoryById.get(c.categoryId)!),
    bucket: c.bucket,
    periods: c.periods,
    series: c.series,
    median: c.median,
    mean: c.mean,
    last: c.last,
    deltaVsMedian: c.deltaVsMedian,
    deltaPct: c.deltaPct,
    trend: c.trend,
    overLimitCount: c.overLimitCount,
    volatilityPct: c.volatilityPct,
    lastLimit: c.lastLimit,
    flags: c.flags,
  }));
  return {
    period: rangeVM(core, x.period, today),
    historyPeriods: x.usedPeriods.map((r) => rangeVM(core, r, today)),
    dataStatus: x.dataStatus,
    dataNote: x.dataNote,
    income: { ...x.income, label: INCOME_LABELS[x.income.source] },
    totalSpent: x.totalSpent,
    medianTotalSpent: x.medianTotalSpent,
    saved: x.saved,
    savingsRatePct: x.savingsRatePct,
    categories,
    flags: x.flags,
  };
}

export function planHashOf(target: LocalDate, currency: Currency, plan: AllocationPlan): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        v: 1,
        target,
        currency,
        variant: plan.variant,
        income: plan.income,
        categories: plan.categories.map((c) => [c.categoryId, c.proposed]),
        goals: plan.goals.map((g) => [g.goalId, g.proposed]),
        special: plan.uncategorizedSpecial,
      }),
    )
    .digest("hex");
}

export function targetPeriodVM(data: AdvisorData): AdvisorTargetPeriodVM {
  const { core, today, target } = data;
  return {
    ...rangeVM(core, target.shape, today),
    exists: target.row !== null,
    closed: target.row?.status === "closed",
    nextPeriodStart: data.targetNext.shape.start,
  };
}

// ---------------------------------------------------------------------------
// D25b (#1 #2): xem trước áp dụng — dùng chung cho VM và lúc ghi thật
// ---------------------------------------------------------------------------

export interface GoalApplyStep {
  goalId: string;
  target: number;
  alreadyHeld: number;
  /** > 0 nạp ngay, < 0 nhả về Chưa phân bổ. */
  holdNow: number;
  pendingAfter: number;
}

/** Danh mục "Khoản đặc biệt tháng này" đang dùng (nếu có). */
export function specialCategoryOf(core: CoreData) {
  return core.categories.find(
    (c) => c.kind === "expense" && c.archivedAt === null && c.name === SPECIAL_CATEGORY_NAME,
  );
}

/**
 * Nạp quỹ chỉ trong phạm vi Chưa phân bổ hiện có của kỳ đích (không bao giờ làm âm); áp dụng lại
 * chỉ ghi phần chênh so với số tư vấn đã nạp cho (kỳ, quỹ): nhả trước (thêm tiền vào Chưa phân
 * bổ), rồi nạp theo thứ tự quỹ của phương án; phần thiếu là "nạp khi có tiền".
 */
export function previewApply(data: AdvisorData, plan: AllocationPlan) {
  let available = data.unassignedAvailable as number;
  const targets = new Map<string, number>();
  // Quỹ từng có số muốn nạp nhưng không còn trong phương án ⇒ mục tiêu mới = 0 (nhả phần đã nạp).
  for (const goalId of data.goalTargets.keys()) targets.set(goalId, 0);
  for (const g of plan.goals) targets.set(g.goalId, g.proposed);
  const order = [
    ...plan.goals.map((g) => g.goalId),
    ...[...targets.keys()].filter((id) => !plan.goals.some((g) => g.goalId === id)).sort(),
  ];
  const steps = new Map<string, GoalApplyStep>();
  for (const goalId of order) {
    const target = targets.get(goalId) ?? 0;
    const held = data.advisorHeld.get(goalId) ?? 0;
    steps.set(goalId, { goalId, target, alreadyHeld: held, holdNow: 0, pendingAfter: 0 });
    if (held > target) {
      steps.get(goalId)!.holdNow = -(held - target);
      available += held - target;
    }
  }
  for (const goalId of order) {
    const st = steps.get(goalId)!;
    const diff = st.target - st.alreadyHeld;
    if (diff <= 0) continue;
    const now = Math.min(diff, available);
    available -= now;
    st.holdNow = now;
    st.pendingAfter = diff - now;
  }
  const special = specialCategoryOf(data.core);
  let allocationsToChange = plan.categories.filter(
    (l) => data.targetLimits.get(l.categoryId) !== l.proposed,
  ).length;
  if (plan.uncategorizedSpecial > 0 || special) {
    const cur = special ? data.targetLimits.get(special.id) : undefined;
    if ((cur ?? 0) !== plan.uncategorizedSpecial && (special || plan.uncategorizedSpecial > 0))
      allocationsToChange += 1;
  }
  const goals = [...steps.values()].filter((g) => g.target > 0 || g.alreadyHeld > 0);
  return {
    unassignedAvailable: data.unassignedAvailable,
    goals,
    holdNowTotal: goals.reduce((acc, g) => acc + Math.max(0, g.holdNow), 0),
    pendingTotal: goals.reduce((acc, g) => acc + g.pendingAfter, 0),
    allocationsToChange,
  };
}

export function planVM(
  data: AdvisorData,
  plan: AllocationPlan,
  dataStatus: "ok" | "insufficient_data",
  opts: { withPreview?: boolean } = {},
): AllocationPlanVM {
  const { core } = data;
  const targetPeriod = targetPeriodVM(data);
  const preview = opts.withPreview ? previewApply(data, plan) : null;
  return {
    id: `plan:${plan.variant}`,
    variant: plan.variant,
    label: ADVISOR_VARIANT_LABELS[plan.variant],
    currency: data.currency,
    targetPeriod,
    income: data.targetIncome,
    dataStatus,
    roundingStep: plan.roundingStep,
    buckets: plan.buckets.map((b) => ({ ...b, label: BUCKET_LABELS[b.bucket] })),
    categories: plan.categories.map((c) => ({
      id: c.id,
      category: categoryRef(core.categoryById.get(c.categoryId)!),
      bucket: c.bucket,
      baseline: c.baseline,
      currentLimit: c.currentLimit,
      proposed: c.proposed,
      deltaVsCurrent: c.deltaVsCurrent,
      cut: c.cut,
      floor: c.floor,
      reason: c.reason,
      spentSoFar: c.spentSoFar,
      special: c.special,
      unchanged: c.unchanged,
    })),
    goals: plan.goals.map((g) => ({
      id: g.id,
      goal: goalRef(core.goalById.get(g.goalId)!),
      targetAmount: g.targetAmount,
      targetDate: g.targetDate,
      held: g.held,
      remaining: g.remaining,
      periodsLeft: g.periodsLeft,
      neededPerPeriod: g.neededPerPeriod,
      proposed: g.proposed,
      onTrack: g.onTrack,
      prioritized: g.prioritized,
    })),
    emergency: { id: "emergency", ...plan.emergency },
    otherCommitments: plan.otherCommitments,
    savings: plan.savings,
    leftover: plan.leftover,
    totalAllocated: plan.totalAllocated,
    desiredSavings: plan.desiredSavings,
    achievedSavings: plan.achievedSavings,
    feasible: plan.feasible,
    maxFeasibleSavings: plan.maxFeasibleSavings,
    cuts: plan.cuts,
    notes: plan.notes,
    canApply: plan.applicable && !targetPeriod.closed,
    planHash: planHashOf(data.target.shape.start, data.currency, plan),
    ratios: plan.ratios,
    specialItems: plan.specialItems.map((x) => {
      const cat = x.categoryId ? core.categoryById.get(x.categoryId) : undefined;
      return {
        id: x.id,
        itemId: x.itemId,
        name: x.name,
        amount: x.amount,
        category: cat ? categoryRef(cat) : null,
        fromWants: x.fromWants,
        fromSavings: x.fromSavings,
      };
    }),
    carryoverSavings: plan.carryoverSavings,
    carryoverProjected: data.carryover.projected,
    debtRepayments: plan.debtRepayments,
    debtTotal: plan.debtTotal,
    ...(preview
      ? {
          applyPreview: {
            unassignedAvailable: yen(preview.unassignedAvailable),
            goals: preview.goals.map((g) => ({
              goalId: g.goalId,
              target: yen(g.target),
              alreadyHeld: yen(g.alreadyHeld),
              holdNow: yen(g.holdNow),
              pendingAfter: yen(g.pendingAfter),
            })),
            holdNowTotal: yen(preview.holdNowTotal),
            pendingTotal: yen(preview.pendingTotal),
            previouslyApplied: data.lastApplication,
            allocationsToChange: preview.allocationsToChange,
          },
        }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Đánh giá tháng (persist)
// ---------------------------------------------------------------------------

/** Nội dung cột `result`. */
export interface StoredReviewResult {
  version: 1;
  assessment: SpendingAssessmentVM;
  plans: AllocationPlanVM[];
}

export interface ReviewComputation {
  data: AdvisorData;
  reviewed: ResolvedPeriod;
  assessment: SpendingAssessment;
  plans: AllocationPlan[];
  result: StoredReviewResult;
  rulesNarrative: AdvisorNarrativeVM;
}

export const REVIEW_VARIANTS: readonly AdvisorVariant[] = [
  "rule_50_30_20",
  "balanced",
  "aggressive",
];

/** Tính đánh giá cho kỳ `reviewedStart` (mặc định: kỳ vừa đóng). null khi kỳ đó chưa có dữ liệu. */
export async function computeReview(
  ex: Executor,
  today: LocalDate,
  reviewedStart?: LocalDate,
): Promise<ReviewComputation | null> {
  const data = await loadAdvisorData(ex, today, reviewedStart ? { reviewedStart } : {});
  const reviewed = data.reviewed;
  if (!reviewed) return null;
  if (reviewedStart && reviewed.shape.start !== reviewedStart) return null;
  const assessment = assessmentOf(data)!;
  const plans = REVIEW_VARIANTS.map((variant) => planOf(data, assessment, { variant }));
  const result: StoredReviewResult = {
    version: 1,
    assessment: assessmentVM(data, assessment),
    plans: plans.map((p) => planVM(data, p, assessment.dataStatus)),
  };
  const rules = rulesNarrative(assessment, plans, data.currency);
  return {
    data,
    reviewed,
    assessment,
    plans,
    result,
    rulesNarrative: {
      source: "rules",
      model: null,
      ...rules,
      fallbackReason: null,
    },
  };
}

export async function findReview(
  ex: Executor,
  periodStart: LocalDate,
): Promise<a.AdvisorReviewRow | null> {
  return (
    (await ex
      .select()
      .from(a.advisorReviews)
      .where(eq(a.advisorReviews.periodStart, periodStart))
      .get()) ?? null
  );
}

export async function latestReview(ex: Executor): Promise<a.AdvisorReviewRow | null> {
  return (
    (await ex
      .select()
      .from(a.advisorReviews)
      .orderBy(desc(a.advisorReviews.periodStart))
      .limit(1)
      .get()) ?? null
  );
}

/** Chèn đánh giá (idempotent theo kỳ). Trả `created = false` khi kỳ đã có đánh giá. */
export async function insertReview(
  ex: Executor,
  comp: ReviewComputation,
): Promise<{ row: a.AdvisorReviewRow; created: boolean }> {
  const now = Date.now();
  const inserted = await ex
    .insert(a.advisorReviews)
    .values({
      periodStart: comp.reviewed.shape.start,
      periodEndExclusive: comp.reviewed.shape.endExclusive,
      generatedOn: comp.data.today,
      currency: comp.data.currency,
      moneyEpoch: comp.data.core.settings.moneyEpoch,
      result: JSON.stringify(comp.result),
      narrative: JSON.stringify(comp.rulesNarrative),
      model: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: a.advisorReviews.periodStart })
    .returning();
  if (inserted[0]) return { row: inserted[0], created: true };
  const row = await findReview(ex, comp.reviewed.shape.start);
  if (!row) throw new DomainError("CONFLICT", "Không lưu được đánh giá, vui lòng thử lại");
  return { row, created: false };
}

/** Ghi lại kết quả bộ tính (đánh giá lại / đơn vị tiền đổi). `dismissed` → `pending`. */
export async function rewriteReview(
  ex: Executor,
  id: string,
  comp: ReviewComputation,
  narrative: AdvisorNarrativeVM,
  extra: { regeneratedAt?: number } = {},
): Promise<a.AdvisorReviewRow> {
  const [row] = await ex
    .update(a.advisorReviews)
    .set({
      generatedOn: comp.data.today,
      currency: comp.data.currency,
      moneyEpoch: comp.data.core.settings.moneyEpoch,
      result: JSON.stringify(comp.result),
      narrative: JSON.stringify(narrative),
      model: narrative.model,
      status: sql`case when ${a.advisorReviews.status} = 'dismissed' then 'pending' else ${a.advisorReviews.status} end`,
      ...(extra.regeneratedAt !== undefined ? { regeneratedAt: extra.regeneratedAt } : {}),
      updatedAt: Date.now(),
    })
    .where(eq(a.advisorReviews.id, id))
    .returning();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy đánh giá");
  return row;
}

export async function setReviewNarrative(
  ex: Executor,
  id: string,
  narrative: AdvisorNarrativeVM,
): Promise<a.AdvisorReviewRow | null> {
  const [row] = await ex
    .update(a.advisorReviews)
    .set({ narrative: JSON.stringify(narrative), model: narrative.model, updatedAt: Date.now() })
    .where(eq(a.advisorReviews.id, id))
    .returning();
  return row ?? null;
}

/**
 * Giành lượt "Đánh giá lại" bằng một câu UPDATE có điều kiện (an toàn khi gửi song song).
 * Trả thời điểm được phép tiếp theo nếu chưa tới lượt.
 */
export async function claimRegenerate(
  ex: Executor,
  id: string,
  now: number,
): Promise<{ ok: true } | { ok: false; retryAfterMs: number }> {
  const cutoff = now - ADVISOR_REGENERATE_COOLDOWN_MS;
  const res = await ex
    .update(a.advisorReviews)
    .set({ regeneratedAt: now })
    .where(
      and(
        eq(a.advisorReviews.id, id),
        sql`coalesce(${a.advisorReviews.regeneratedAt}, ${a.advisorReviews.createdAt}) <= ${cutoff}`,
      ),
    )
    .returning({ id: a.advisorReviews.id });
  if (res.length > 0) return { ok: true };
  const row = await ex.select().from(a.advisorReviews).where(eq(a.advisorReviews.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy đánh giá");
  const last = row.regeneratedAt ?? row.createdAt;
  return { ok: false, retryAfterMs: Math.max(0, last + ADVISOR_REGENERATE_COOLDOWN_MS - now) };
}

export async function setReviewStatus(
  ex: Executor,
  periodStart: LocalDate,
  status: AdvisorReviewStatus,
  applied?: { variant: AdvisorVariant; at: number },
): Promise<a.AdvisorReviewRow | null> {
  const [row] = await ex
    .update(a.advisorReviews)
    .set({
      status,
      ...(applied ? { appliedVariant: applied.variant, appliedAt: applied.at } : {}),
      updatedAt: Date.now(),
    })
    .where(eq(a.advisorReviews.periodStart, periodStart))
    .returning();
  return row ?? null;
}

export function reviewVM(row: a.AdvisorReviewRow, now: number): MonthlyReviewVM {
  const result = JSON.parse(row.result) as StoredReviewResult;
  const narrative = JSON.parse(row.narrative) as AdvisorNarrativeVM;
  const availableAt = (row.regeneratedAt ?? row.createdAt) + ADVISOR_REGENERATE_COOLDOWN_MS;
  return {
    id: row.id,
    period: result.assessment.period,
    status: row.status,
    generatedOn: row.generatedOn,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    assessment: result.assessment,
    plans: result.plans,
    narrative,
    appliedVariant: row.appliedVariant ?? null,
    appliedAt: row.appliedAt ?? null,
    canRegenerate: now >= availableAt,
    regenerateAvailableAt: now >= availableAt ? null : availableAt,
  };
}

/** Đánh giá đã lưu theo đơn vị/phiên bản tiền cũ (đổi đơn vị, khôi phục) ⇒ cần tính lại. */
export function isStale(row: a.AdvisorReviewRow, core: Pick<CoreData, "settings">): boolean {
  return row.moneyEpoch !== core.settings.moneyEpoch || row.currency !== core.settings.currency;
}
