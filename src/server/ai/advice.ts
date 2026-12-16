import "server-only";
import {
  ADVISOR_DEFAULT_VARIANT,
  ADVISOR_VARIANTS,
  type AdvisorPlanResult,
  type AdvisorVariant,
  type AllocationPlanVM,
  type GoalWhatIfVM,
  type PlanAllocationInput,
  type SpendingAssessmentVM,
} from "@/contracts/advisor";
import { planAllocation } from "@/server/actions/advisor";
import { getSpendingAssessment, getLatestMonthlyReview } from "@/server/queries/advisor";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getSavingsPool } from "@/server/queries/savings-pool";
import { addMonths } from "@/domain/dates";
import { defaultSavingsTaxProfile } from "@/domain/money";
import { formatRatePpm, parseRatePercentInput, type RatePpm } from "@/domain/savings";
import {
  SAVINGS_PLAN_MAX_MONTHS,
  minimumRate,
  requiredMonthly,
  roundUpTo,
  savingsPlanBooks,
  savingsPlanFinal,
  type SavingsPlanBase,
} from "@/domain/savings-pool/plan";
import { clean, rangeText } from "./compact";
import { findGoal } from "./refs";
import { ToolArgumentError, type AssistantContext } from "./tool-types";

/**
 * D24a (đợt 3): trợ lý trả lời câu hỏi phân bổ/tiết kiệm bằng số của bộ tính tất định D25
 * (`src/domain/advisor`), không để model tự ước lượng. Công cụ đọc `get_advice` gọi đúng
 * `planAllocation` / `getLatestMonthlyReview` (qua `requireOwner*`) rồi trả kết quả rút gọn;
 * đề xuất `propose_budget action=apply_plan` lập lại đúng phương án để lấy `planHash`.
 */

export interface PlanRequestArgs {
  variant: AdvisorVariant;
  desiredSavings?: number;
  priorityGoalIds: string[];
  targetPeriodStart?: string;
}

function intArg(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = typeof value === "string" ? Number(value.replace(/[^\d-]/g, "")) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0) {
    throw new ToolArgumentError(`${field} phải là số nguyên ≥ 0`);
  }
  return n;
}

/** Đối số chung của get_advice (mode plan) và apply_plan → tham số `planAllocation`. */
export async function planRequestFrom(
  args: Record<string, unknown>,
  ctx: AssistantContext,
): Promise<PlanRequestArgs> {
  const desiredSavings = intArg(args.savings, "savings");
  const rawGoals = Array.isArray(args.goalIds) ? args.goalIds : [];
  const priorityGoalIds = rawGoals.map((g) => {
    const goal = findGoal(ctx, g);
    if (!goal) throw new ToolArgumentError(`Không có quỹ ${String(g)} (dùng mã g…)`);
    return goal.id;
  });
  const explicit = ADVISOR_VARIANTS.find((v) => v === args.variant);
  const variant =
    explicit ??
    (desiredSavings !== undefined || priorityGoalIds.length > 0
      ? "target"
      : ADVISOR_DEFAULT_VARIANT);
  let targetPeriodStart: string | undefined;
  if (typeof args.anchor === "string" && args.anchor.trim() !== "") {
    targetPeriodStart = (await getBudgetPeriod({ anchor: args.anchor.trim() })).period.start;
  }
  return {
    variant,
    ...(desiredSavings !== undefined ? { desiredSavings } : {}),
    priorityGoalIds: [...new Set(priorityGoalIds)],
    ...(targetPeriodStart ? { targetPeriodStart } : {}),
  };
}

/** Gọi `planAllocation` (action có `requireOwnerForAction`); lỗi → trả lại cho model sửa. */
export async function runPlan(
  request: PlanRequestArgs,
  goalWhatIf?: PlanAllocationInput["goalWhatIf"],
): Promise<AdvisorPlanResult> {
  const result = await planAllocation({
    variant: request.variant,
    priorityGoalIds: request.priorityGoalIds,
    ...(request.desiredSavings !== undefined ? { desiredSavings: request.desiredSavings } : {}),
    ...(request.targetPeriodStart ? { targetPeriodStart: request.targetPeriodStart } : {}),
    ...(goalWhatIf ? { goalWhatIf } : {}),
  });
  if (!result.ok) throw new ToolArgumentError(result.error.message);
  return result.data;
}

const TOP_LINES = 8;

/**
 * D24b (sau kiểm thật): nguồn của số tiết kiệm đạt được, tính thuần từ số của bộ tính, để model
 * nói rõ tiền tiết kiệm đến từ đâu thay vì "cân đối tổng ngân sách". Đẳng thức (luôn đúng):
 *   achieved = unallocatedIncome + Σcuts − raisedLimits − leftover − otherCommitments
 * trong đó unallocatedIncome = thu nhập dự kiến − tổng hạn mức hiện tại (tiền đã nằm ngoài ngân
 * sách, tức tiết kiệm của hiện trạng nếu chi đúng hạn mức); cuts/raisedLimits so với hạn mức hiện tại.
 * `incomeVsLastPeriod` = thu nhập dự kiến − thu nhập kỳ đã qua (phần "thu nhập cao hơn", đã nằm
 * trong unallocatedIncome).
 */
export function savingsSources(plan: AllocationPlanVM, lastPeriodIncome: number | null) {
  if (plan.income.amount <= 0) return undefined;
  const currentTotal = plan.categories.reduce((n, c) => n + (c.currentLimit ?? 0), 0);
  const proposedTotal = plan.categories.reduce((n, c) => n + c.proposed, 0);
  const unallocatedIncome = plan.income.amount - currentTotal;
  const cutLines = plan.categories
    .filter((c) => c.deltaVsCurrent < 0)
    .sort((a, b) => a.deltaVsCurrent - b.deltaVsCurrent);
  const fromCuts = cutLines.reduce((n, c) => n - c.deltaVsCurrent, 0);
  const raisedLimits = plan.categories
    .filter((c) => c.deltaVsCurrent > 0)
    .reduce((n, c) => n + c.deltaVsCurrent, 0);
  // Phần còn lại (do làm tròn/hạn mức chưa đặt) để đẳng thức khớp đúng achieved.
  const other = plan.income.amount - proposedTotal - plan.leftover - plan.achievedSavings;
  return clean({
    achieved: plan.achievedSavings,
    unallocatedIncome,
    fromCuts,
    cutsByCategory: cutLines.slice(0, 6).map((c) => ({
      category: c.category.name,
      amount: -c.deltaVsCurrent,
    })),
    raisedLimits: raisedLimits || undefined,
    keptAsLeftover: plan.leftover || undefined,
    otherCommitments: other || undefined,
    extraVsCurrentBudget: plan.achievedSavings - unallocatedIncome,
    incomeVsLastPeriod:
      lastPeriodIncome !== null && lastPeriodIncome > 0
        ? plan.income.amount - lastPeriodIncome
        : undefined,
  });
}

/** Phương án rút gọn: tổng xô, dòng đổi nhiều nhất, quỹ, khả thi, nguồn tiết kiệm, danh sách cắt. */
export function compactPlan(plan: AllocationPlanVM, lastPeriodIncome: number | null = null) {
  const changes = plan.categories
    .filter((c) => c.deltaVsCurrent !== 0)
    .sort((a, b) => Math.abs(b.deltaVsCurrent) - Math.abs(a.deltaVsCurrent))
    .slice(0, TOP_LINES)
    .map((c) => ({
      category: c.category.name,
      current: c.currentLimit,
      proposed: c.proposed,
      median: c.baseline,
    }));
  return clean({
    plan: plan.label,
    period: rangeText(plan.targetPeriod),
    income: plan.income.amount,
    incomeBasis: plan.income.label,
    insufficientData: plan.dataStatus === "insufficient_data",
    buckets: Object.fromEntries(plan.buckets.map((b) => [b.bucket, b.amount])),
    changes,
    unchanged: plan.categories.length - changes.length || undefined,
    goals: plan.goals.map((g) =>
      clean({
        goal: g.goal.name,
        proposed: g.proposed,
        neededPerPeriod: g.neededPerPeriod,
        onTrack: g.onTrack,
      }),
    ),
    emergency: {
      target: plan.emergency.targetAmount,
      current: plan.emergency.currentAmount,
      proposed: plan.emergency.proposed,
    },
    desiredSavings: plan.desiredSavings,
    achievedSavings: plan.achievedSavings,
    feasible: plan.feasible,
    maxFeasibleSavings: plan.maxFeasibleSavings,
    freeSavings: plan.savings,
    leftover: plan.leftover,
    savingsSources: savingsSources(plan, lastPeriodIncome),
    cuts: plan.cuts.slice(0, 6).map((c) => ({
      category: c.categoryName,
      cut: c.amount,
      maxCut: c.maxCut,
    })),
    notes: plan.notes.slice(0, 3),
    canApply: plan.canApply,
  });
}

export function compactWhatIf(w: GoalWhatIfVM) {
  return {
    target: w.targetAmount,
    periods: w.periods,
    alreadyHeld: w.alreadyHeld,
    perPeriod: w.perPeriod,
    feasible: w.feasible,
    maxFeasibleSavings: w.maxFeasibleSavings,
    calculator: w.calculatorHref,
  };
}

export function compactAssessment(a: SpendingAssessmentVM) {
  return clean({
    period: rangeText(a.period),
    periods: a.historyPeriods.length,
    dataNote: a.dataNote,
    income: a.income.amount,
    totalSpent: a.totalSpent,
    medianTotalSpent: a.medianTotalSpent,
    saved: a.saved,
    savingsRatePct: a.savingsRatePct,
    categories: a.categories.slice(0, TOP_LINES).map((c) =>
      clean({
        category: c.category.name,
        last: c.last,
        median: c.median,
        deltaPct: c.deltaPct,
        trend: c.trend === "unknown" ? undefined : c.trend,
        overLimit: c.overLimitCount || undefined,
      }),
    ),
    flags: a.flags.slice(0, 5).map((f) => f.message),
  });
}

export const ADVICE_MODES = ["review", "plan", "goal", "saving"] as const;

/** Công cụ đọc `get_advice`. */
export async function runAdvice(args: Record<string, unknown>, ctx: AssistantContext) {
  const mode = ADVICE_MODES.find((m) => m === args.mode) ?? "plan";
  if (mode === "review") {
    const review = await getLatestMonthlyReview();
    const assessment = review?.assessment ?? (await getSpendingAssessment());
    if (!assessment) return { none: true, note: "Chưa có kỳ đã qua nào có dữ liệu để đánh giá." };
    return compactAssessment(assessment);
  }
  if (mode === "saving") return runSavingPlan(args, ctx);
  if (mode === "goal") {
    const target = intArg(args.target, "target");
    const periods = intArg(args.periods, "periods");
    if (!target || !periods) throw new ToolArgumentError("mode goal cần target và periods > 0");
    const goal = args.goalId ? findGoal(ctx, args.goalId) : undefined;
    if (args.goalId && !goal) throw new ToolArgumentError("goalId không có (dùng mã g…)");
    const request = await planRequestFrom(
      { ...args, variant: ADVISOR_DEFAULT_VARIANT, savings: undefined },
      ctx,
    );
    const res = await runPlan(request, {
      targetAmount: target,
      periods,
      ...(goal ? { goalId: goal.id } : {}),
    });
    return res.goalWhatIf ? compactWhatIf(res.goalWhatIf) : { error: "Không tính được" };
  }
  const res = await runPlan(await planRequestFrom(args, ctx));
  const review = await getLatestMonthlyReview();
  const assessment = review?.assessment ?? (await getSpendingAssessment());
  return compactPlan(res.plan, assessment?.income.amount ?? null);
}

/**
 * D35: `get_advice mode=saving`: muốn có `target` sau `periods` tháng (gửi sổ, lãi `rate` %/năm,
 * nhập gốc hằng tháng, thuế theo đơn vị sổ). Trả: cần gửi bao nhiêu mỗi tháng (có lãi và không lãi),
 * mấy sổ, lãi tối thiểu với số gửi `monthly` (bỏ trống = phần dư kỳ này), so với Tiết kiệm tự do.
 * Mọi số do bộ tính `src/domain/savings-pool/plan.ts`; model chỉ diễn giải.
 */
async function runSavingPlan(args: Record<string, unknown>, ctx: AssistantContext) {
  const target = intArg(args.target, "target");
  const months = intArg(args.periods, "periods");
  if (!target || !months)
    throw new ToolArgumentError("mode saving cần target và periods (tháng) > 0");
  if (months > SAVINGS_PLAN_MAX_MONTHS)
    throw new ToolArgumentError(`periods tối đa ${SAVINGS_PLAN_MAX_MONTHS} tháng`);
  let ratePpm: RatePpm = 0;
  if (args.rate !== undefined && args.rate !== null && args.rate !== "") {
    const parsed = parseRatePercentInput(String(args.rate));
    if (!parsed.ok) throw new ToolArgumentError('rate là %/năm, ví dụ "0,3"');
    ratePpm = parsed.value;
  }
  const pool = await getSavingsPool();
  const free = Math.max(0, pool.available);
  const startArg = intArg(args.start, "start");
  const start = startArg ?? free;
  // Phần lương kỳ này chưa dành cho hạn mức nào (đã thành Tiết kiệm tự do).
  const cur = pool.breakdown.currentPeriod;
  const surplus = cur && cur.income > 0 ? Math.max(0, cur.income - cur.limits) : null;
  const monthlyArg = intArg(args.monthly, "monthly");
  const base: SavingsPlanBase = {
    today: pool.today,
    months,
    start,
    compounding: "monthly",
    taxProfile: defaultSavingsTaxProfile(ctx.currency),
  };
  const need = requiredMonthly(base, target, ratePpm);
  const needNoInterest = ratePpm === 0 ? need : requiredMonthly(base, target, 0);
  const tryMonthly = monthlyArg ?? (surplus !== null && surplus > 0 ? surplus : need);
  const minRate = minimumRate(base, target, tryMonthly);
  const finalAtRate = savingsPlanFinal(base, need, ratePpm);
  return clean({
    target,
    months,
    endDate: addMonths(pool.today, months),
    rate: formatRatePpm(ratePpm),
    start,
    startNote: startArg === undefined ? "start = Tiết kiệm tự do hiện có" : undefined,
    freeSavings: pool.available,
    thisPeriodSurplus: surplus,
    needMonthly: need,
    needMonthlyRounded: roundUpTo(need, 1_000),
    needMonthlyNoInterest: needNoInterest,
    totalDeposits: start + need * months,
    finalValue: finalAtRate,
    interestAfterTax: finalAtRate - start - need * months,
    books: {
      timeDeposits: savingsPlanBooks(start, need, months),
      note: "Gửi có kỳ hạn: mỗi lần gửi mở một sổ (sổ đầu là số ban đầu). Sổ góp hằng tháng: 1 sổ.",
    },
    withMonthly: {
      monthly: tryMonthly,
      source:
        monthlyArg !== undefined
          ? "người dùng"
          : surplus !== null && surplus > 0
            ? "phần dư kỳ này"
            : "needMonthly",
      finalAtRate: savingsPlanFinal(base, tryMonthly, ratePpm),
      minRate: minRate === null ? "không đạt được dù lãi 100 %" : formatRatePpm(minRate),
    },
    enoughFromSurplus: surplus !== null ? surplus >= need : undefined,
  });
}
