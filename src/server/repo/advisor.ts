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
  type AdvisorIncomeVM,
  type AdvisorNarrativeVM,
  type AdvisorReviewStatus,
  type AdvisorTargetPeriodVM,
  type AdvisorVariant,
  type AllocationPlanVM,
  type ApplyAllocationPlanResult,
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
  rulesNarrative,
  type AdvisorCategory,
  type AllocationPlan,
  type HistoryPeriod,
  type PlanCategoryInput,
  type PlanGoalInput,
  type SpendingAssessment,
} from "@/domain/advisor";
import { computeBudgetPeriod, goalBalances } from "@/domain/budget";
import { computeGoalReserve } from "@/domain/cashflow";
import { addDays, minDate, type DateRange, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { yen, type Currency, type Yen } from "@/domain/money";
import { loadIncomeBasis } from "./budget-methods";
import type { Executor } from "./executor";
import { insertGoalMovement, loadGoalSpendings } from "./goals";
import { setAllocation } from "./allocations";
import { ensurePeriodContaining } from "./periods";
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
    target = anchor;
  } else {
    anchor = current;
    target = scope.targetStart
      ? exactPeriod(core, scope.targetStart, "targetPeriodStart")
      : current;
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

  const [aggregates, targetIncomeBasis, reviewedIncomeBasis, spendings, effects, planning] =
    await Promise.all([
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
  const goals: PlanGoalInput[] = core.goals
    .filter((g) => g.archivedAt === null)
    .map((g) => ({
      id: g.id,
      name: g.name,
      targetAmount: g.targetAmount === null ? null : yen(g.targetAmount),
      targetDate: (g.targetDate as LocalDate | null) ?? null,
      held: balances.get(g.id)?.held ?? yen(0),
      periodsLeft: g.targetDate ? periodsLeftUntil(core, target, g.targetDate as LocalDate) : null,
    }));

  // Tiền thanh khoản chưa giữ cho quỹ, tính tới hết ngày trước kỳ đích (ổn định trong kỳ).
  let liquid = 0;
  for (const acc of core.accounts) {
    if (!acc.includeInCashflow || acc.archivedAt !== null) continue;
    liquid += acc.openingBalance + (effects.get(acc.id) ?? 0);
  }
  const reserve = computeGoalReserve(core.movements, spendings).total;

  return {
    core,
    today,
    currency: core.settings.currency,
    target,
    targetNext,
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

export function planOf(
  data: AdvisorData,
  assessment: SpendingAssessment | null,
  req: PlanRequest,
): AllocationPlan {
  const stats = new Map(assessment?.categories.map((c) => [c.categoryId, c]) ?? []);
  const known = new Set(data.goals.map((g) => g.id));
  for (const id of req.priorityGoalIds ?? []) {
    if (!known.has(id))
      throw new DomainError("VALIDATION", "Quỹ không tồn tại hoặc đã lưu trữ", {
        priorityGoalIds: ["Quỹ không tồn tại hoặc đã lưu trữ"],
      });
  }
  const categories: PlanCategoryInput[] = data.core.categories
    .filter((c) => c.kind === "expense" && c.archivedAt === null)
    .map((c) => {
      const st = stats.get(c.id);
      return {
        id: c.id,
        name: c.name,
        bucket: bucketOf(c.spendingGroup),
        median: st?.median ?? yen(0),
        periods: st?.periods ?? 0,
        volatilityPct: st?.volatilityPct ?? null,
        last: st?.last ?? yen(0),
        currentLimit: data.targetLimits.get(c.id) ?? null,
        commitment: data.commitments.get(c.id) ?? yen(0),
      };
    })
    // Bỏ danh mục không có lịch sử, hạn mức hay khoản định kỳ: không có gì để đề xuất.
    .filter((c) => (c.periods > 0 && c.median > 0) || c.currentLimit !== null || c.commitment > 0);
  return buildAllocationPlan({
    variant: req.variant,
    currency: data.currency,
    income: data.targetIncome.amount,
    fullPeriods: assessment?.fullPeriods ?? 0,
    otherCommitments: data.otherCommitments,
    categories,
    goals: data.goals,
    liquidUnreserved: data.liquidUnreserved,
    desiredSavings: req.desiredSavings,
    priorityGoalIds: req.priorityGoalIds,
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

export function planVM(
  data: AdvisorData,
  plan: AllocationPlan,
  dataStatus: "ok" | "insufficient_data",
): AllocationPlanVM {
  const { core } = data;
  const targetPeriod = targetPeriodVM(data);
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

export const REVIEW_VARIANTS: readonly AdvisorVariant[] = ["balanced", "aggressive"];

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

// ---------------------------------------------------------------------------
// Áp dụng phương án
// ---------------------------------------------------------------------------

export interface ApplyRequest extends PlanRequest {
  idempotencyKey: string;
  planHash: string;
  targetPeriodStart?: LocalDate;
  reviewPeriodStart?: LocalDate;
}

/** Ném khi tiến trình khác vừa chèn cùng khóa: rollback rồi đọc lại bản gốc. */
export class AdvisorApplyReplay extends Error {
  constructor() {
    super("advisor apply replay");
    this.name = "AdvisorApplyReplay";
  }
}

export async function applicationByKey(
  ex: Executor,
  idempotencyKey: string,
): Promise<Omit<ApplyAllocationPlanResult, "href"> | null> {
  const row = await ex
    .select()
    .from(a.advisorApplications)
    .where(eq(a.advisorApplications.idempotencyKey, idempotencyKey))
    .get();
  return row ? (JSON.parse(row.result) as Omit<ApplyAllocationPlanResult, "href">) : null;
}

/**
 * Áp dụng trong transaction ghi đang mở: tính lại phương án, so `planHash`, tạo kỳ đích nếu
 * chưa có (D6a), ghi hạn mức cơ bản + nạp quỹ, lưu lịch sử, đánh dấu đánh giá `applied`.
 */
export async function applyPlan(
  ex: Executor,
  today: LocalDate,
  req: ApplyRequest,
): Promise<{ result: Omit<ApplyAllocationPlanResult, "href">; replayed: boolean }> {
  const existing = await applicationByKey(ex, req.idempotencyKey);
  if (existing) return { result: existing, replayed: true };

  const data = await loadAdvisorData(
    ex,
    today,
    req.targetPeriodStart ? { targetStart: req.targetPeriodStart } : {},
  );
  const plan = planOf(data, assessmentOf(data), req);
  if (data.target.row?.status === "closed")
    throw new DomainError(
      "PERIOD_CLOSED",
      "Kỳ này đã chốt. Mở Ngân sách để tạo điều chỉnh có lý do.",
    );
  if (planHashOf(data.target.shape.start, data.currency, plan) !== req.planHash)
    throw new DomainError(
      "CONFLICT",
      "Dữ liệu vừa thay đổi nên phương án đã khác. Xem lại phương án mới trước khi áp dụng.",
      undefined,
      { reason: "plan_changed" },
    );
  if (!plan.applicable)
    throw new DomainError(
      "VALIDATION",
      "Chưa có thu nhập dự kiến cho kỳ này nên chưa áp dụng được.",
    );

  let reviewId: string | null = null;
  if (req.reviewPeriodStart) {
    const review = await findReview(ex, req.reviewPeriodStart);
    if (!review)
      throw new DomainError("NOT_FOUND", "Không tìm thấy đánh giá", {
        reviewPeriodStart: ["Không tìm thấy đánh giá của kỳ này"],
      });
    reviewId = review.id;
  }

  let periodCreated = false;
  let period = data.target.row;
  if (!period) {
    const ensured = await ensurePeriodContaining(ex, data.target.shape.start);
    period = ensured.period;
    periodCreated = ensured.created.some((p) => p.id === ensured.period.id);
    if (period.start !== data.target.shape.start)
      throw new DomainError("CONFLICT", "Lịch kỳ vừa thay đổi, vui lòng thử lại");
  }

  const appliedAt = Date.now();
  // Giành khóa idempotency trước khi ghi (chèn tạm kết quả, cập nhật ở cuối).
  const claimed = await ex
    .insert(a.advisorApplications)
    .values({
      idempotencyKey: req.idempotencyKey,
      periodId: period.id,
      reviewId,
      variant: req.variant,
      planHash: req.planHash,
      result: "{}",
      appliedAt,
    })
    .onConflictDoNothing({ target: a.advisorApplications.idempotencyKey })
    .returning({ id: a.advisorApplications.id });
  const applicationId = claimed[0]?.id;
  if (!applicationId) throw new AdvisorApplyReplay();

  const current = new Map(
    (
      await ex.select().from(s.budgetAllocations).where(eq(s.budgetAllocations.periodId, period.id))
    ).map((r) => [r.categoryId, r.amount]),
  );
  let allocationsChanged = 0;
  for (const [i, line] of plan.categories.entries()) {
    if (current.get(line.categoryId) === line.proposed) continue;
    await setAllocation(
      ex,
      { periodId: period.id, categoryId: line.categoryId, amount: line.proposed },
      `categories.${i}.categoryId`,
    );
    allocationsChanged += 1;
  }
  const goalHolds: ApplyAllocationPlanResult["goalHolds"] = [];
  for (const g of plan.goals) {
    if (g.proposed <= 0) continue;
    const res = await insertGoalMovement(ex, {
      kind: "goal_hold",
      goalId: g.goalId,
      periodId: period.id,
      fromCategoryId: null,
      amount: g.proposed,
      reason: `Áp dụng phương án tư vấn: ${ADVISOR_VARIANT_LABELS[req.variant]}`,
      idempotencyKey: `advisor:${req.idempotencyKey}:${g.goalId}`,
    });
    goalHolds.push({ goalId: g.goalId, amount: g.proposed, movementId: res.movementId });
  }

  const result: Omit<ApplyAllocationPlanResult, "href"> = {
    applicationId,
    periodStart: period.start as LocalDate,
    periodId: period.id,
    periodCreated,
    variant: req.variant,
    allocationsChanged,
    goalHolds,
    appliedAt,
  };
  await ex
    .update(a.advisorApplications)
    .set({ result: JSON.stringify(result) })
    .where(eq(a.advisorApplications.id, applicationId));
  if (req.reviewPeriodStart) {
    await setReviewStatus(ex, req.reviewPeriodStart, "applied", {
      variant: req.variant,
      at: appliedAt,
    });
  }
  return { result, replayed: false };
}
