"use server";

/**
 * Tư vấn phân bổ + đánh giá tháng (D25). Mọi action qua `requireOwnerForAction()` trước tiên (D8).
 * Đánh giá tạo lười (không cron): `ensureMonthlyReview` khi mở app ở kỳ mới, idempotent theo kỳ.
 * Nhà cung cấp AI chỉ được gọi tối đa một lần cho mỗi lần tạo/đánh giá lại; lỗi → văn bản theo luật.
 */
import { err, ok, type Result } from "@/contracts";
import {
  applyAllocationPlanInputSchema,
  dismissMonthlyReviewInputSchema,
  planAllocationInputSchema,
  regenerateMonthlyReviewInputSchema,
  type AdvisorNarrativeVM,
  type AdvisorPlanResult,
  type ApplyAllocationPlanInput,
  type ApplyAllocationPlanResult,
  type DismissMonthlyReviewInput,
  type EnsureMonthlyReviewResult,
  type MonthlyReviewVM,
  type PlanAllocationInput,
  type RegenerateMonthlyReviewInput,
} from "@/contracts/advisor";
import { getDb } from "@/db/client";
import { goalWhatIf } from "@/domain/advisor";
import { DomainError } from "@/domain/errors";
import { yen } from "@/domain/money";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { createNarrativeChat, narrateReview } from "@/server/ai/advisor-narrative";
import { resolveAiProvider } from "@/server/ai/provider";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { getServerEnv } from "@/server/env";
import {
  AdvisorApplyReplay,
  applicationByKey,
  applyPlan,
  assessmentOf,
  claimRegenerate,
  computeReview,
  findReview,
  insertReview,
  isStale,
  loadAdvisorData,
  planOf,
  planVM,
  reviewVM,
  rewriteReview,
  setReviewNarrative,
  setReviewStatus,
  type ReviewComputation,
} from "@/server/repo/advisor";
import { withWriteTransaction } from "@/server/repo/executor";
import { loadCore, resolvePeriod, resolvePreviousPeriod } from "@/server/repo/views";

async function narrate(comp: ReviewComputation): Promise<AdvisorNarrativeVM> {
  const provider = resolveAiProvider(getServerEnv());
  return narrateReview({
    chat: provider ? createNarrativeChat(provider) : null,
    model: provider?.model ?? null,
    source: {
      assessment: comp.result.assessment,
      plans: comp.result.plans,
      currency: comp.data.currency,
    },
    rules: comp.rulesNarrative,
  });
}

/**
 * Tạo lười đánh giá cho kỳ vừa đóng (kỳ ngay trước kỳ chứa hôm nay). Đã có → trả bản đã lưu
 * (đơn vị tiền đổi/khôi phục → tính lại). Chưa có kỳ nào đã đóng có dữ liệu → `review: null`.
 * Không làm mới trang (gọi được lúc hiển thị); dữ liệu trả thẳng trong kết quả.
 */
export async function ensureMonthlyReview(): Promise<Result<EnsureMonthlyReviewResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  try {
    const db = await getDb();
    const today = getToday();
    const core = await loadCore(db, today);
    const reviewed = resolvePreviousPeriod(core, resolvePeriod(core, today));
    const first = core.firstTransactionDate;
    if (!first || first >= reviewed.shape.endExclusive) return ok({ review: null, created: false });

    const existing = await findReview(db, reviewed.shape.start);
    if (existing && !isStale(existing, core))
      return ok({ review: reviewVM(existing, Date.now()), created: false });

    const comp = await computeReview(db, today, reviewed.shape.start);
    if (!comp) return ok({ review: null, created: false });
    if (existing) {
      const narrative = await narrate(comp);
      const row = await withWriteTransaction(db, (tx) =>
        rewriteReview(tx, existing.id, comp, narrative),
      );
      return ok({ review: reviewVM(row, Date.now()), created: false });
    }
    const inserted = await withWriteTransaction(db, (tx) => insertReview(tx, comp));
    if (!inserted.created)
      return ok({ review: reviewVM(inserted.row, Date.now()), created: false });
    // Chỉ tiến trình vừa chèn mới gọi AI (một request), rồi ghi lời diễn giải.
    const narrative = await narrate(comp);
    const row =
      (await withWriteTransaction(db, (tx) =>
        setReviewNarrative(tx, inserted.row.id, narrative),
      )) ?? inserted.row;
    return ok({ review: reviewVM(row, Date.now()), created: true });
  } catch (error) {
    return toErr(error);
  }
}

/**
 * "Đánh giá lại": tính lại theo dữ liệu hiện tại + một request AI. Cách nhau ≥ 10 phút
 * (`ADVISOR_REGENERATE_COOLDOWN_MS`), sớm hơn → CONFLICT kèm `details.retryAfterMs`.
 */
export async function regenerateMonthlyReview(
  input: RegenerateMonthlyReviewInput,
): Promise<Result<MonthlyReviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(regenerateMonthlyReviewInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const today = getToday();
    const existing = await findReview(db, parsed.data.periodStart);
    if (!existing) return err("NOT_FOUND", "Chưa có đánh giá cho kỳ này");
    const now = Date.now();
    const claim = await withWriteTransaction(db, (tx) => claimRegenerate(tx, existing.id, now));
    if (!claim.ok) {
      const minutes = Math.max(1, Math.ceil(claim.retryAfterMs / 60_000));
      return toErr(
        new DomainError(
          "CONFLICT",
          `Vừa đánh giá xong. Thử lại sau khoảng ${minutes} phút.`,
          undefined,
          { reason: "rate_limited", retryAfterMs: claim.retryAfterMs },
        ),
      );
    }
    const comp = await computeReview(db, today, parsed.data.periodStart);
    if (!comp) return err("NOT_FOUND", "Kỳ này chưa có dữ liệu để đánh giá");
    const narrative = await narrate(comp);
    const row = await withWriteTransaction(db, (tx) =>
      rewriteReview(tx, existing.id, comp, narrative, { regeneratedAt: now }),
    );
    revalidateFinancialPages();
    return ok(reviewVM(row, Date.now()));
  } catch (error) {
    return toErr(error);
  }
}

/** Bỏ qua đánh giá (status → dismissed). */
export async function dismissMonthlyReview(
  input: DismissMonthlyReviewInput,
): Promise<Result<MonthlyReviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(dismissMonthlyReviewInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const row = await withWriteTransaction(db, (tx) =>
      setReviewStatus(tx, parsed.data.periodStart, "dismissed"),
    );
    if (!row) return err("NOT_FOUND", "Chưa có đánh giá cho kỳ này");
    revalidateFinancialPages();
    return ok(reviewVM(row, Date.now()));
  } catch (error) {
    return toErr(error);
  }
}

/** Lập phương án theo yêu cầu (chỉ đọc). Kèm "muốn có T sau H kỳ" nếu có `goalWhatIf`. */
export async function planAllocation(
  input: PlanAllocationInput,
): Promise<Result<AdvisorPlanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(planAllocationInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const data = await loadAdvisorData(await getDb(), getToday(), {
      targetStart: d.targetPeriodStart,
    });
    const assessment = assessmentOf(data);
    const plan = planOf(data, assessment, d);
    const vm = planVM(data, plan, assessment?.dataStatus ?? "insufficient_data");
    let whatIf: AdvisorPlanResult["goalWhatIf"] = null;
    if (d.goalWhatIf) {
      const goal = d.goalWhatIf.goalId
        ? data.goals.find((g) => g.id === d.goalWhatIf!.goalId)
        : undefined;
      if (d.goalWhatIf.goalId && !goal)
        throw new DomainError("VALIDATION", "Quỹ không tồn tại hoặc đã lưu trữ", {
          "goalWhatIf.goalId": ["Quỹ không tồn tại hoặc đã lưu trữ"],
        });
      const alreadyHeld = goal?.held ?? yen(0);
      const res = goalWhatIf({
        targetAmount: d.goalWhatIf.targetAmount,
        periods: d.goalWhatIf.periods,
        alreadyHeld,
        maxFeasibleSavings: plan.maxFeasibleSavings,
      });
      whatIf = {
        targetAmount: d.goalWhatIf.targetAmount,
        periods: d.goalWhatIf.periods,
        alreadyHeld,
        perPeriod: res.perPeriod,
        feasible: res.feasible,
        maxFeasibleSavings: plan.maxFeasibleSavings,
        calculatorHref: "/tiet-kiem/tinh-nguoc",
      };
    }
    return ok({ plan: vm, goalWhatIf: whatIf });
  } catch (error) {
    return toErr(error);
  }
}

/**
 * Áp dụng phương án (người dùng đã xác nhận): một transaction, `moneyEpoch` (D23), idempotent theo
 * `idempotencyKey`. `planHash` lệch → CONFLICT (`details.reason = "plan_changed"`): gọi lại
 * `planAllocation` để lấy phương án mới. Kỳ đích đã chốt → PERIOD_CLOSED.
 */
export async function applyAllocationPlan(
  input: ApplyAllocationPlanInput,
): Promise<Result<ApplyAllocationPlanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(applyAllocationPlanInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const today = getToday();
    const href = (start: string) => `/ngan-sach?range=payPeriod&anchor=${start}`;
    try {
      const out = await withMoneyWriteTransaction(db, parsed.data, (tx) =>
        applyPlan(tx, today, parsed.data),
      );
      if (!out.replayed) revalidateFinancialPages();
      return ok({ ...out.result, href: href(out.result.periodStart) }, { replayed: out.replayed });
    } catch (error) {
      if (!(error instanceof AdvisorApplyReplay)) throw error;
      const existing = await applicationByKey(db, parsed.data.idempotencyKey);
      if (!existing) throw new DomainError("CONFLICT", "Không áp dụng được, vui lòng thử lại");
      return ok({ ...existing, href: href(existing.periodStart) }, { replayed: true });
    }
  } catch (error) {
    return toErr(error);
  }
}
