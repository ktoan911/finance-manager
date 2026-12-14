import "server-only";
import type { MonthlyReviewVM } from "@/contracts/advisor";
import { sampleReview } from "@/lib/advisor/sample-review";

/**
 * Cầu nối query tư vấn (D25 ↔ D26). Giao diện chỉ import từ đây để nhánh giao diện build được
 * trước khi phần server D25 merge.
 *
 * KHI MERGE SERVER D25: thay toàn bộ thân file này bằng
 *
 *   import "server-only";
 *   export { getLatestMonthlyReview, getMonthlyReview } from "@/server/queries/advisor";
 *
 * Trước đó: trả `null` (giao diện hiện "Chưa có đánh giá"). Riêng môi trường không phải production
 * có `ADVISOR_PREVIEW=1` (hoặc `rules` để xem trạng thái Groq lỗi) thì trả dữ liệu MẪU để dựng giao
 * diện/ảnh chụp; production không bao giờ dùng dữ liệu mẫu.
 */
export function advisorPreviewMode(): "ai" | "rules" | null {
  if (process.env.NODE_ENV === "production") return null;
  const v = process.env.ADVISOR_PREVIEW;
  return v === "rules" ? "rules" : v === "1" ? "ai" : null;
}

export async function getLatestMonthlyReview(): Promise<MonthlyReviewVM | null> {
  const mode = advisorPreviewMode();
  return mode ? sampleReview({ narrative: mode }) : null;
}

export async function getMonthlyReview({
  periodStart,
}: {
  periodStart: string;
}): Promise<MonthlyReviewVM | null> {
  const review = await getLatestMonthlyReview();
  return review && review.period.start === periodStart ? review : null;
}
