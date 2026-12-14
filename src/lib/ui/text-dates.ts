import { formatDateVi, isLocalDate } from "@/domain/dates";

/**
 * UX #20 (D12): đổi ngày dạng ISO `2026-12-14` lẫn trong chữ (thẻ đề xuất, câu của trợ lý) sang
 * `14/12`, thêm năm khi khác năm tham chiếu. Chuỗi không phải ngày hợp lệ giữ nguyên.
 */
export function isoDatesToVi(text: string, referenceYear: number): string {
  return text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) =>
    isLocalDate(m) ? formatDateVi(m, { referenceYear }) : m,
  );
}
