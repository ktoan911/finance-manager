import "server-only";
/**
 * Đọc đánh giá tháng đã lưu (D25). Query không ghi DB: đánh giá được tạo lười bằng action
 * `ensureMonthlyReview` (src/server/actions/advisor.ts).
 */
import type { MonthlyReviewVM, SpendingAssessmentVM } from "@/contracts/advisor";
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
  reviewVM,
} from "@/server/repo/advisor";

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
 * D24a: đánh giá chi tiêu tính tươi từ dữ liệu hiện tại (kỳ đã qua gần nhất so với lịch sử), chỉ
 * đọc, không lưu và không gọi AI. Trợ lý dùng khi chưa có đánh giá tháng đã lưu.
 */
export async function getSpendingAssessment(): Promise<SpendingAssessmentVM | null> {
  await requireOwner();
  const data = await loadAdvisorData(await getDb(), getToday());
  const assessment = assessmentOf(data);
  return assessment ? assessmentVM(data, assessment) : null;
}
