/**
 * D25/D25b: áp dụng phương án phân bổ (thủ công có xác nhận, hoặc tự động §4) và "nạp khi có tiền".
 *
 * - Quỹ chỉ được nạp từ "Chưa phân bổ" còn lại của kỳ đích (D6/D14: Chưa phân bổ chỉ có tiền khi sổ
 *   cái chuyển vào — chuyển dư khi chốt kỳ, tiền thừa kỳ trước, nhả quỹ, điều chỉnh). Không bao giờ
 *   làm Chưa phân bổ âm (UX #1). Phần thiếu ghi vào `advisor_goal_targets` và nạp sau.
 * - Áp dụng lại chỉ ghi phần chênh với số tư vấn đã nạp cho (kỳ, quỹ) (UX #2).
 * - Một transaction (do action mở), `moneyEpoch` kiểm ở action.
 *
 * Không `server-only` để test dùng được.
 */
import { eq } from "drizzle-orm";
import {
  SPECIAL_CATEGORY_NAME,
  type AdvisorVariant,
  type ApplyAllocationPlanResult,
} from "@/contracts/advisor";
import * as a from "@/db/advisor-schema";
import * as s from "@/db/schema";
import type { AllocationPlan } from "@/domain/advisor";
import type { LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { formatMoney, yen } from "@/domain/money";
import {
  assessmentOf,
  findReview,
  loadAdvisorData,
  planHashOf,
  planOf,
  previewApply,
  setReviewStatus,
  specialCategoryOf,
  type AdvisorData,
  type PlanRequest,
} from "./advisor";
import {
  ADVISOR_KEY_PREFIX,
  advisorHeldByGoal,
  emptyUndo,
  insertAction,
  loadGoalTargets,
  saveGoalTarget,
  type ActionUndoData,
} from "./advisor-store";
import { setAllocation } from "./allocations";
import { createCategory, setCategoryArchived } from "./categories";
import type { Executor } from "./executor";
import { insertGoalMovement } from "./goals";
import { ensurePeriodContaining } from "./periods";
import { computeBudgetPeriod } from "@/domain/budget";
import { budgetCategories, loadCore } from "./views";

/** Khóa cố định khi tạo danh mục "Khoản đặc biệt tháng này" (gửi lại không tạo trùng). */
export const SPECIAL_CATEGORY_KEY = "00000000-0000-4000-8000-0000000d25b1";

type ApplyCore = Omit<
  ApplyAllocationPlanResult,
  "href" | "applicationId" | "appliedAt" | "variant"
>;

export interface ApplyCoreOutcome extends ApplyCore {
  undo: ActionUndoData;
  /** Tổng tiền đã chuyển (hạn mức đổi + nạp/nhả) để ghi nhật ký. */
  touched: number;
}

async function ensureSpecialCategory(ex: Executor, data: AdvisorData): Promise<string> {
  const found = specialCategoryOf(data.core);
  if (found) return found.id;
  const row = await createCategory(ex, {
    name: SPECIAL_CATEGORY_NAME,
    kind: "expense",
    spendingGroup: "one_off",
    rolloverPolicy: "return_unassigned",
    idempotencyKey: SPECIAL_CATEGORY_KEY,
  });
  if (row.archivedAt !== null) await setCategoryArchived(ex, row.id, false);
  return row.id;
}

/**
 * Ghi phương án đã tính vào kỳ đích (đã kiểm hash/biến thể ở ngoài). `opKey` làm khóa movement
 * (`advisor:<opKey>:<goalId>`).
 */
export async function applyPlanCore(
  ex: Executor,
  data: AdvisorData,
  plan: AllocationPlan,
  opKey: string,
): Promise<ApplyCoreOutcome> {
  if (data.target.row?.status === "closed")
    throw new DomainError(
      "PERIOD_CLOSED",
      "Kỳ này đã chốt. Mở Ngân sách để tạo điều chỉnh có lý do.",
    );
  if (!plan.applicable)
    throw new DomainError(
      "VALIDATION",
      "Chưa có thu nhập dự kiến cho kỳ này nên chưa áp dụng được.",
    );

  let periodCreated = false;
  let period = data.target.row;
  if (!period) {
    const ensured = await ensurePeriodContaining(ex, data.target.shape.start);
    period = ensured.period;
    periodCreated = ensured.created.some((p) => p.id === ensured.period.id);
    if (period.start !== data.target.shape.start)
      throw new DomainError("CONFLICT", "Lịch kỳ vừa thay đổi, vui lòng thử lại");
  }
  const undo = emptyUndo();
  let touched = 0;

  // Hạn mức cơ bản (ghi đè; giữ hạn mức cũ để hoàn tác).
  const current = new Map(
    (
      await ex.select().from(s.budgetAllocations).where(eq(s.budgetAllocations.periodId, period.id))
    ).map((r) => [r.categoryId, r.amount]),
  );
  const wanted: { categoryId: string; amount: number }[] = plan.categories.map((l) => ({
    categoryId: l.categoryId,
    amount: l.proposed,
  }));
  const specialExisting = specialCategoryOf(data.core);
  if (plan.uncategorizedSpecial > 0 || (specialExisting && current.has(specialExisting.id))) {
    const id =
      plan.uncategorizedSpecial > 0 ? await ensureSpecialCategory(ex, data) : specialExisting!.id;
    wanted.push({ categoryId: id, amount: plan.uncategorizedSpecial });
  }
  let allocationsChanged = 0;
  for (const [i, w] of wanted.entries()) {
    const before = current.get(w.categoryId);
    if (before === w.amount) continue;
    await setAllocation(
      ex,
      { periodId: period.id, categoryId: w.categoryId, amount: w.amount },
      `categories.${i}.categoryId`,
    );
    undo.allocations.push({
      periodId: period.id,
      categoryId: w.categoryId,
      before: before ?? null,
      after: w.amount,
    });
    touched += Math.abs(w.amount - (before ?? 0));
    allocationsChanged += 1;
  }

  // Quỹ: chỉ phần chênh, chỉ trong phạm vi Chưa phân bổ hiện có (xem `previewApply`).
  // Kỳ vừa tạo: Chưa phân bổ = 0 (data.unassignedAvailable đã là 0 khi kỳ chưa có).
  const preview = previewApply(data, plan);
  const targetsBefore = await loadGoalTargets(ex, period.id);
  const goalHolds: ApplyAllocationPlanResult["goalHolds"] = [];
  const goalReleases: NonNullable<ApplyAllocationPlanResult["goalReleases"]> = [];
  const goalPending: NonNullable<ApplyAllocationPlanResult["goalPending"]> = [];
  for (const g of preview.goals) {
    if (g.holdNow < 0) {
      const res = await insertGoalMovement(ex, {
        kind: "goal_release",
        goalId: g.goalId,
        periodId: period.id,
        amount: -g.holdNow,
        reason: "Áp dụng lại phương án tư vấn: nhả phần nạp thừa",
        idempotencyKey: `${ADVISOR_KEY_PREFIX}${opKey}:${g.goalId}:release`,
      });
      goalReleases.push({ goalId: g.goalId, amount: yen(-g.holdNow), movementId: res.movementId });
      undo.movementIds.push(res.movementId);
      touched += -g.holdNow;
    }
  }
  for (const g of preview.goals) {
    if (g.holdNow > 0) {
      const res = await insertGoalMovement(ex, {
        kind: "goal_hold",
        goalId: g.goalId,
        periodId: period.id,
        fromCategoryId: null,
        amount: g.holdNow,
        reason: "Áp dụng phương án tư vấn",
        idempotencyKey: `${ADVISOR_KEY_PREFIX}${opKey}:${g.goalId}`,
      });
      goalHolds.push({ goalId: g.goalId, amount: yen(g.holdNow), movementId: res.movementId });
      undo.movementIds.push(res.movementId);
      touched += g.holdNow;
    }
    if (g.pendingAfter > 0) goalPending.push({ goalId: g.goalId, amount: yen(g.pendingAfter) });
    const before = targetsBefore.get(g.goalId);
    if (before !== g.target) {
      await saveGoalTarget(ex, period.id, g.goalId, g.target);
      undo.goalTargets.push({
        periodId: period.id,
        goalId: g.goalId,
        before: before ?? null,
        after: g.target,
      });
    }
  }
  return {
    periodStart: period.start as LocalDate,
    periodId: period.id,
    periodCreated,
    allocationsChanged,
    goalHolds,
    goalReleases,
    goalPending,
    undo,
    touched,
  };
}

// ---------------------------------------------------------------------------
// Áp dụng thủ công (đã xác nhận)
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

/** Ghi bản ghi áp dụng (giành khóa idempotency; trùng ⇒ `AdvisorApplyReplay`). */
async function recordApplication(
  ex: Executor,
  w: {
    idempotencyKey: string;
    periodId: string;
    reviewId: string | null;
    variant: AdvisorVariant;
    planHash: string;
    appliedAt: number;
  },
): Promise<string> {
  const claimed = await ex
    .insert(a.advisorApplications)
    .values({ ...w, result: "{}" })
    .onConflictDoNothing({ target: a.advisorApplications.idempotencyKey })
    .returning({ id: a.advisorApplications.id });
  const id = claimed[0]?.id;
  if (!id) throw new AdvisorApplyReplay();
  return id;
}

/**
 * Áp dụng trong transaction ghi đang mở: tính lại phương án, so `planHash`, ghi qua `applyPlanCore`,
 * lưu lịch sử, đánh dấu đánh giá `applied`.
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
  let reviewId: string | null = null;
  if (req.reviewPeriodStart) {
    const review = await findReview(ex, req.reviewPeriodStart);
    if (!review)
      throw new DomainError("NOT_FOUND", "Không tìm thấy đánh giá", {
        reviewPeriodStart: ["Không tìm thấy đánh giá của kỳ này"],
      });
    reviewId = review.id;
  }
  const out = await applyPlanCore(ex, data, plan, req.idempotencyKey);
  const appliedAt = Date.now();
  const applicationId = await recordApplication(ex, {
    idempotencyKey: req.idempotencyKey,
    periodId: out.periodId,
    reviewId,
    variant: req.variant,
    planHash: req.planHash,
    appliedAt,
  });
  const result: Omit<ApplyAllocationPlanResult, "href"> = {
    applicationId,
    periodStart: out.periodStart,
    periodId: out.periodId,
    periodCreated: out.periodCreated,
    variant: req.variant,
    allocationsChanged: out.allocationsChanged,
    goalHolds: out.goalHolds,
    goalReleases: out.goalReleases,
    goalPending: out.goalPending,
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

/** Ghi bản ghi áp dụng cho lần tự động (khóa sinh ngẫu nhiên). */
export async function recordAutoApplication(
  ex: Executor,
  w: { periodId: string; variant: AdvisorVariant; planHash: string; result: unknown },
): Promise<void> {
  const appliedAt = Date.now();
  const id = await recordApplication(ex, {
    idempotencyKey: crypto.randomUUID(),
    periodId: w.periodId,
    reviewId: null,
    variant: w.variant,
    planHash: w.planHash,
    appliedAt,
  });
  await ex
    .update(a.advisorApplications)
    .set({ result: JSON.stringify({ applicationId: id, appliedAt, ...(w.result as object) }) })
    .where(eq(a.advisorApplications.id, id));
}

// ---------------------------------------------------------------------------
// "Nạp khi có tiền"
// ---------------------------------------------------------------------------

/**
 * Nạp phần còn chờ của kỳ `periodId` (số muốn nạp − đã nạp) trong phạm vi Chưa phân bổ hiện có.
 * Trả việc đã ghi vào nhật ký (null nếu không có gì để nạp).
 */
export async function settlePendingGoals(
  ex: Executor,
  today: LocalDate,
  periodId: string,
): Promise<string | null> {
  const targets = await loadGoalTargets(ex, periodId);
  if (targets.size === 0) return null;
  const core = await loadCore(ex, today);
  const period = core.periodById.get(periodId);
  if (!period || period.status === "closed") return null;
  const held = advisorHeldByGoal(core, periodId);
  const comp = computeBudgetPeriod(
    {
      id: periodId,
      start: period.start as LocalDate,
      endExclusive: period.endExclusive as LocalDate,
    },
    {
      categories: budgetCategories(core),
      allocations: core.allocations
        .filter((x) => x.periodId === periodId)
        .map((x) => ({ categoryId: x.categoryId, amount: yen(x.amount) })),
      movements: core.movements.filter(
        (m) => m.fromPeriodId === periodId || m.toPeriodId === periodId,
      ),
      spending: new Map(),
    },
  );
  let available = Math.max(0, comp.unassigned.remaining);
  if (available <= 0) return null;
  const undo = emptyUndo();
  const parts: string[] = [];
  let total = 0;
  const opKey = `settle:${crypto.randomUUID()}`;
  for (const [goalId, target] of [...targets].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
    const goal = core.goalById.get(goalId);
    if (!goal || goal.archivedAt !== null) continue;
    const pending = target - (held.get(goalId) ?? 0);
    if (pending <= 0 || available <= 0) continue;
    const amount = Math.min(pending, available);
    const res = await insertGoalMovement(ex, {
      kind: "goal_hold",
      goalId,
      periodId,
      fromCategoryId: null,
      amount,
      reason: "Nạp quỹ khi có tiền (tư vấn)",
      idempotencyKey: `${ADVISOR_KEY_PREFIX}${opKey}:${goalId}`,
    });
    undo.movementIds.push(res.movementId);
    available -= amount;
    total += amount;
    parts.push(`${formatMoney(amount, core.settings.currency)} vào "${goal.name}"`);
  }
  if (total === 0) return null;
  const row = await insertAction(ex, {
    kind: "goal_settle",
    periodId,
    title: `AI đã nạp ${parts.join(", ")}`,
    reason: "Chưa phân bổ vừa có tiền nên nạp phần quỹ còn chờ ('nạp khi có tiền').",
    amount: total,
    data: undo,
    moneyEpoch: core.settings.moneyEpoch,
  });
  return row.id;
}
