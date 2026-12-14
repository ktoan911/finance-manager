import "server-only";
/**
 * Đọc dữ liệu tư vấn (D25, D25b). Query không ghi DB: đánh giá và việc tự động chạy lười qua action
 * `ensureMonthlyReview` / `runAdvisorAutomation` (src/server/actions/advisor.ts).
 */
import {
  ADVISOR_DEFAULT_VARIANT,
  listAdvisorActionsInputSchema,
  type AdvisorActionVM,
  type AdvisorHintVM,
  type AdvisorSettingsVM,
  type MonthlyReviewVM,
  type PeriodPlanVM,
  type SpendingAssessmentVM,
} from "@/contracts/advisor";
import { getDb } from "@/db/client";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import {
  assessmentOf,
  assessmentVM,
  findReview,
  latestReview,
  loadAdvisorData,
  planOf,
  planVM,
  reviewVM,
} from "@/server/repo/advisor";
import {
  actionVMs,
  listActions,
  loadAdvisorSettings,
  loadPeriodPlan,
  periodPlanVM,
  settingsVM,
} from "@/server/repo/advisor-store";
import { loadCore, resolvePeriod } from "@/server/repo/views";

/** Đánh giá của kỳ gần nhất đã có; null khi chưa có đánh giá nào. */
export async function getLatestMonthlyReview(): Promise<MonthlyReviewVM | null> {
  await requireOwner();
  const row = await latestReview(await getDb());
  return row ? reviewVM(row, Date.now()) : null;
}

/** Đánh giá của kỳ bắt đầu tại `periodStart`; null khi chưa có (hoặc ngày sai định dạng). */
export async function getMonthlyReview(params: {
  periodStart: LocalDate | string;
}): Promise<MonthlyReviewVM | null> {
  await requireOwner();
  if (!isLocalDate(params.periodStart)) return null;
  const row = await findReview(await getDb(), params.periodStart);
  return row ? reviewVM(row, Date.now()) : null;
}

/**
 * D25b (#4): thẻ gợi ý theo trang — phương án mặc định tính trực tiếp từ dữ liệu hiện tại (số quỹ
 * đang giữ, hạn mức hiện tại) cho kỳ chứa hôm nay, kèm lần áp dụng gần nhất của kỳ đó.
 */
export async function getAdvisorHint(): Promise<AdvisorHintVM> {
  await requireOwner();
  const db = await getDb();
  const today = getToday();
  const core = await loadCore(db, today);
  const current = resolvePeriod(core, today);
  const data = await loadAdvisorData(db, today, { targetStart: current.shape.start });
  const assessment = assessmentOf(data);
  if (!assessment && data.targetIncome.amount <= 0) return { plan: null, applied: null };
  const variant = data.lastApplication?.variant ?? ADVISOR_DEFAULT_VARIANT;
  const plan = planOf(data, assessment, { variant });
  return {
    plan: planVM(data, plan, assessment?.dataStatus ?? "insufficient_data", { withPreview: true }),
    applied: data.lastApplication
      ? { ...data.lastApplication, periodStart: data.target.shape.start }
      : null,
  };
}

/** D25b §3: kế hoạch tháng (câu hỏi đầu kỳ) của kỳ bắt đầu tại `periodStart` (mặc định kỳ hiện tại). */
export async function getPeriodPlan(
  params: { periodStart?: LocalDate | string } = {},
): Promise<PeriodPlanVM> {
  await requireOwner();
  const db = await getDb();
  const today = getToday();
  const core = await loadCore(db, today);
  const anchor = isLocalDate(params.periodStart) ? params.periodStart : today;
  const period = resolvePeriod(core, anchor);
  return periodPlanVM(core, period.shape, await loadPeriodPlan(db, period.shape.start), today);
}

/** D25b §4: cài đặt "AI tự phân bổ và tự bù" (mặc định bật). */
export async function getAdvisorSettings(): Promise<AdvisorSettingsVM> {
  await requireOwner();
  return settingsVM(await loadAdvisorSettings(await getDb()));
}

/** D25b §4: nhật ký "AI đã làm", mới nhất trước. */
export async function listAdvisorActions(
  params: { limit?: number } = {},
): Promise<AdvisorActionVM[]> {
  await requireOwner();
  const { limit } = listAdvisorActionsInputSchema.parse({ limit: params.limit ?? 20 });
  const db = await getDb();
  const today = getToday();
  const core = await loadCore(db, today);
  return actionVMs(db, await listActions(db, limit), today, core.settings.moneyEpoch);
}

/**
 * D24a: đánh giá chi tiêu tính tươi từ dữ liệu hiện tại (kỳ đã qua gần nhất so với lịch sử), chỉ
 * đọc, không lưu và không gọi AI. Trợ lý dùng khi chưa có đánh giá tháng đã lưu.
 */
export async function getSpendingAssessment(): Promise<SpendingAssessmentVM | null> {
  await requireOwner();
  const data = await loadAdvisorData(await getDb(), getToday());
  const assessment = assessmentOf(data);
  return assessment ? assessmentVM(data, assessment) : null;
}
