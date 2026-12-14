"use server";

import { err, ok, type Result } from "@/contracts";
import type {
  AdvisorPlanResult,
  ApplyAllocationPlanInput,
  ApplyAllocationPlanResult,
  DismissMonthlyReviewInput,
  EnsureMonthlyReviewResult,
  MonthlyReviewVM,
  PlanAllocationInput,
  RegenerateMonthlyReviewInput,
} from "@/contracts/advisor";
import {
  ADVISOR_REGENERATE_COOLDOWN_MS,
  applyAllocationPlanInputSchema,
  planAllocationInputSchema,
} from "@/contracts/advisor";
import { sampleGoalWhatIf, samplePlan, sampleReview } from "@/lib/advisor/sample-review";
import { advisorPreviewMode } from "@/server/advisor-bridge";
import { requireOwnerForAction } from "@/server/auth/require-owner";

/*
 * Cầu nối action tư vấn (D25 ↔ D26), module "use server" để client component gọi được.
 *
 * KHI MERGE SERVER D25: thay toàn bộ thân file này bằng
 *
 *   "use server";
 *   export {
 *     ensureMonthlyReview,
 *     regenerateMonthlyReview,
 *     dismissMonthlyReview,
 *     planAllocation,
 *     applyAllocationPlan,
 *   } from "@/server/actions/advisor";
 *
 * (hoặc đổi import ở `src/app/(app)/page.tsx` và các trang Ngân sách/Quỹ/Tiết kiệm sang thẳng
 * `@/server/actions/advisor`). Trước đó mọi action trả NOT_IMPLEMENTED; chỉ khi xem trước
 * (`ADVISOR_PREVIEW`, không phải production) mới trả dữ liệu MẪU, không ghi gì.
 */

const NOT_READY = "Phần tư vấn đang được hoàn thiện. Thử lại sau.";

export async function ensureMonthlyReview(): Promise<Result<EnsureMonthlyReviewResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const mode = advisorPreviewMode();
  if (!mode) return err("NOT_IMPLEMENTED", NOT_READY);
  return ok({ review: sampleReview({ narrative: mode }), created: false });
}

export async function regenerateMonthlyReview(
  input: RegenerateMonthlyReviewInput,
): Promise<Result<MonthlyReviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  if (!advisorPreviewMode()) return err("NOT_IMPLEMENTED", NOT_READY);
  void input;
  return {
    ok: false,
    error: {
      code: "CONFLICT",
      message: "Vừa đánh giá lại. Đợi ít phút rồi thử lại.",
      details: { retryAfterMs: ADVISOR_REGENERATE_COOLDOWN_MS / 2 },
    },
  };
}

export async function dismissMonthlyReview(
  input: DismissMonthlyReviewInput,
): Promise<Result<MonthlyReviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const mode = advisorPreviewMode();
  if (!mode) return err("NOT_IMPLEMENTED", NOT_READY);
  void input;
  return ok({ ...sampleReview({ narrative: mode }), status: "dismissed" });
}

export async function planAllocation(
  input: PlanAllocationInput,
): Promise<Result<AdvisorPlanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  if (!advisorPreviewMode()) return err("NOT_IMPLEMENTED", NOT_READY);
  const parsed = planAllocationInputSchema.safeParse(input);
  if (!parsed.success) return err("VALIDATION", "Dữ liệu không hợp lệ.");
  const v = parsed.data;
  const plan = samplePlan(v.variant, v.desiredSavings);
  const goalWhatIf = v.goalWhatIf
    ? sampleGoalWhatIf(v.goalWhatIf.targetAmount, v.goalWhatIf.periods)
    : null;
  return ok({ plan, goalWhatIf });
}

export async function applyAllocationPlan(
  input: ApplyAllocationPlanInput,
): Promise<Result<ApplyAllocationPlanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  if (!advisorPreviewMode()) return err("NOT_IMPLEMENTED", NOT_READY);
  // Xem trước: không ghi gì, chỉ trả kết quả giả lập để thử luồng xác nhận.
  const parsed = applyAllocationPlanInputSchema.safeParse(input);
  if (!parsed.success) return err("VALIDATION", "Dữ liệu không hợp lệ.");
  const plan = samplePlan(parsed.data.variant, parsed.data.desiredSavings);
  return ok({
    applicationId: "sample-application",
    periodStart: plan.targetPeriod.start,
    periodId: "sample-period",
    periodCreated: false,
    variant: plan.variant,
    allocationsChanged: plan.categories.filter((l) => l.deltaVsCurrent !== 0).length,
    goalHolds: plan.goals
      .filter((g) => g.proposed > 0)
      .map((g) => ({ goalId: g.goal.id, amount: g.proposed, movementId: "sample-movement" })),
    appliedAt: Date.now(),
    href: `/ngan-sach?range=payPeriod&anchor=${plan.targetPeriod.start}`,
  });
}
