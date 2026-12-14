"use server";

/**
 * Tư vấn phân bổ + đánh giá tháng (D25). Mọi action qua `requireOwnerForAction()` trước tiên (D8).
 * Đánh giá tạo lười (không cron): `ensureMonthlyReview` khi mở app ở kỳ mới, idempotent theo kỳ.
 * Nhà cung cấp AI chỉ được gọi tối đa một lần cho mỗi lần tạo/đánh giá lại; lỗi → văn bản theo luật.
 */
import { err, ok, type Result } from "@/contracts";
import {
  ADVISOR_DEFAULT_VARIANT,
  applyAllocationPlanInputSchema,
  dismissMonthlyReviewInputSchema,
  planAllocationInputSchema,
  regenerateMonthlyReviewInputSchema,
  savePeriodPlanInputSchema,
  undoAdvisorActionInputSchema,
  updateAdvisorSettingsInputSchema,
  type AdvisorActionVM,
  type AdvisorAutoRunResult,
  type AdvisorSettingsVM,
  type SavePeriodPlanInput,
  type SavePeriodPlanResult,
  type UndoAdvisorActionInput,
  type UpdateAdvisorSettingsInput,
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
import { AdvisorApplyReplay, applicationByKey, applyPlan } from "@/server/repo/advisor-apply";
import { runAutoAllocate, runAutomation, undoAction } from "@/server/repo/advisor-auto";
import {
  actionsByIds,
  actionVMs,
  loadPeriodPlan,
  periodPlanVM,
  saveAdvisorSettings,
  settingsVM,
  writePeriodPlan,
} from "@/server/repo/advisor-store";
import type { Executor } from "@/server/repo/executor";
import {
  defaultTargetPeriod,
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
import type { LocalDate } from "@/domain/dates";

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
    // D25b §4: tự phân bổ/nạp khi có tiền (lười, không cron) trước khi đọc.
    const autoActions = await runAutomationVMs(db, today);
    const core = await loadCore(db, today);
    const current = resolvePeriod(core, today);
    // Kế hoạch tháng gắn với kỳ đích của phương án (kỳ kế khi kỳ hiện tại đã qua quá nửa).
    const planTarget = defaultTargetPeriod(core, today);
    const periodPlan = periodPlanVM(
      core,
      planTarget.shape,
      await loadPeriodPlan(db, planTarget.shape.start),
      today,
    );
    const extra = { autoActions, periodPlan };
    const reviewed = resolvePreviousPeriod(core, current);
    const first = core.firstTransactionDate;
    if (!first || first >= reviewed.shape.endExclusive)
      return ok({ review: null, created: false, ...extra });

    const existing = await findReview(db, reviewed.shape.start);
    if (existing && !isStale(existing, core))
      return ok({ review: reviewVM(existing, Date.now()), created: false, ...extra });

    const comp = await computeReview(db, today, reviewed.shape.start);
    if (!comp) return ok({ review: null, created: false, ...extra });
    if (existing) {
      const narrative = await narrate(comp);
      const row = await withWriteTransaction(db, (tx) =>
        rewriteReview(tx, existing.id, comp, narrative),
      );
      return ok({ review: reviewVM(row, Date.now()), created: false, ...extra });
    }
    const inserted = await withWriteTransaction(db, (tx) => insertReview(tx, comp));
    if (!inserted.created)
      return ok({ review: reviewVM(inserted.row, Date.now()), created: false, ...extra });
    // Chỉ tiến trình vừa chèn mới gọi AI (một request), rồi ghi lời diễn giải.
    const narrative = await narrate(comp);
    const row =
      (await withWriteTransaction(db, (tx) =>
        setReviewNarrative(tx, inserted.row.id, narrative),
      )) ?? inserted.row;
    return ok({ review: reviewVM(row, Date.now()), created: true, ...extra });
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
    const vm = planVM(data, plan, assessment?.dataStatus ?? "insufficient_data", {
      withPreview: true,
    });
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

// ---------------------------------------------------------------------------
// D25b: kế hoạch tháng, cài đặt tự động, nhật ký "AI đã làm"
// ---------------------------------------------------------------------------

type Db = Awaited<ReturnType<typeof getDb>>;

async function actionVMsOf(db: Db | Executor, ids: readonly string[], today: LocalDate) {
  if (ids.length === 0) return [];
  const rows = await actionsByIds(db, ids);
  const order = new Map(ids.map((id, i) => [id, i]));
  rows.sort((x, y) => (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0));
  const epoch = (await loadCore(db, today)).settings.moneyEpoch;
  return actionVMs(db, rows, today, epoch);
}

async function runAutomationVMs(db: Db, today: LocalDate): Promise<AdvisorActionVM[]> {
  const ids = await withWriteTransaction(db, (tx) => runAutomation(tx, today));
  return actionVMsOf(db, ids, today);
}

/**
 * Lưu câu trả lời "Tháng này có khoản nào cần dùng tiền không?" (ghi đè danh sách). Tự động bật và
 * kỳ là kỳ hiện tại ⇒ tự áp dụng lại phương án mặc định (chỉ ghi phần chênh), trả `autoActions`.
 */
export async function savePeriodPlan(
  input: SavePeriodPlanInput,
): Promise<Result<SavePeriodPlanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(savePeriodPlanInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const db = await getDb();
    const today = getToday();
    const ids = await withMoneyWriteTransaction(db, d, async (tx) => {
      const core = await loadCore(tx, today);
      const current = resolvePeriod(core, today);
      const planTarget = defaultTargetPeriod(core, today);
      const start = d.periodStart ?? planTarget.shape.start;
      const period = resolvePeriod(core, start);
      if (period.shape.start !== start)
        throw new DomainError("VALIDATION", "Ngày không phải ngày bắt đầu kỳ", {
          periodStart: [`Kỳ chứa ngày này bắt đầu từ ${period.shape.start}`],
        });
      if (period.row?.status === "closed")
        throw new DomainError("PERIOD_CLOSED", "Kỳ này đã chốt, không sửa kế hoạch tháng được.");
      const existing = await loadPeriodPlan(tx, start);
      const known = new Set(existing.items.map((x) => x.id));
      const fieldErrors: Record<string, string[]> = {};
      d.items.forEach((x, i) => {
        if (x.id && !known.has(x.id)) fieldErrors[`items.${i}.id`] = ["Khoản không thuộc kỳ này"];
        if (x.categoryId) {
          const c = core.categoryById.get(x.categoryId);
          if (!c || c.kind !== "expense" || c.archivedAt !== null)
            fieldErrors[`items.${i}.categoryId`] = ["Chọn danh mục chi đang dùng"];
        }
      });
      if (Object.keys(fieldErrors).length > 0)
        throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", fieldErrors);
      const items = d.noSpecial ? [] : d.items;
      await writePeriodPlan(
        tx,
        start,
        items.length === 0 ? "none" : "answered",
        items.map((x) => ({
          id: x.id,
          name: x.name,
          maxAmount: x.maxAmount,
          categoryId: x.categoryId ?? null,
        })),
      );
      // Tự áp dụng cho kỳ hiện tại hoặc kỳ đích mặc định; kỳ khác chỉ lưu.
      if (start !== current.shape.start && start !== planTarget.shape.start)
        return { start, ids: [] as string[] };
      const id = await runAutoAllocate(tx, today, { force: true, targetStart: start });
      return { start, ids: id ? [id] : [] };
    });
    const data = await loadAdvisorData(db, today, { targetStart: ids.start });
    const assessment = assessmentOf(data);
    const plan = planOf(data, assessment, {
      variant: data.lastApplication?.variant ?? ADVISOR_DEFAULT_VARIANT,
    });
    const allocation = planVM(data, plan, assessment?.dataStatus ?? "insufficient_data", {
      withPreview: true,
    });
    const periodPlan = periodPlanVM(data.core, data.target.shape, data.periodPlan, today);
    revalidateFinancialPages();
    return ok({
      plan: periodPlan,
      allocation,
      autoActions: await actionVMsOf(db, ids.ids, today),
      warnings: plan.notes.filter((n) => n.includes("từ tiết kiệm") || n.includes("không đủ")),
    });
  } catch (error) {
    return toErr(error);
  }
}

/** Bật/tắt "AI tự phân bổ và tự bù" và danh sách danh mục giữ chuyển dư `carry`. */
export async function updateAdvisorSettings(
  input: UpdateAdvisorSettingsInput,
): Promise<Result<AdvisorSettingsVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateAdvisorSettingsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const vm = await withWriteTransaction(db, async (tx) => {
      const ids = parsed.data.keepCarryCategoryIds;
      if (ids && ids.length > 0) {
        const core = await loadCore(tx, getToday());
        const bad = ids.filter((id) => core.categoryById.get(id)?.kind !== "expense");
        if (bad.length > 0)
          throw new DomainError("VALIDATION", "Danh mục không hợp lệ", {
            keepCarryCategoryIds: ["Chỉ chọn danh mục chi"],
          });
      }
      return settingsVM(await saveAdvisorSettings(tx, parsed.data));
    });
    revalidateFinancialPages();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

/** Hoàn tác một chạm một việc "AI đã làm" (đảo movement, khôi phục hạn mức cũ). */
export async function undoAdvisorAction(
  input: UndoAdvisorActionInput,
): Promise<Result<AdvisorActionVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(undoAdvisorActionInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const today = getToday();
    const row = await withWriteTransaction(db, (tx) => undoAction(tx, parsed.data.id));
    revalidateFinancialPages();
    const [vm] = await actionVMsOf(db, [row.id], today);
    return ok(vm!);
  } catch (error) {
    return toErr(error);
  }
}

/** Chạy việc tự động tới hạn (tự phân bổ sau 3 ngày, nạp quỹ khi có tiền). Tắt tự động ⇒ rỗng. */
export async function runAdvisorAutomation(): Promise<Result<AdvisorAutoRunResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  try {
    const db = await getDb();
    const autoActions = await runAutomationVMs(db, getToday());
    if (autoActions.length > 0) revalidateFinancialPages();
    return ok({ autoActions });
  } catch (error) {
    return toErr(error);
  }
}
