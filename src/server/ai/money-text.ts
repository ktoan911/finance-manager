import "server-only";

/**
 * D24a (đợt 2): model đôi khi viết tiền kiểu Anh ("¥36,000"). App dùng dấu chấm ngăn nghìn cho cả
 * JPY và VND (D18: `¥36.000`, `36.000 ₫`). Hậu xử lý câu trả lời: đổi dấu phẩy ngăn nghìn trong số
 * có nhóm 3 chữ số ("36,000", "1,234,567") thành dấu chấm. Không đụng code block (```…``` và
 * `…`), số không có nhóm nghìn ("1,5 triệu", "2,3%"), ngày tháng ("12/12", "2026-12-12").
 */
const CODE = /(```[\s\S]*?```|`[^`\n]*`)/g;
/** Số có nhóm nghìn bằng dấu phẩy; không dính chữ số/dấu phẩy/dấu chấm thập phân ở hai đầu. */
const GROUPED = /(?<![\d.,])(\d{1,3}(?:,\d{3})+)(?![\d]|[.,]\d)/g;

export function normalizeMoneyText(text: string): string {
  return text
    .split(CODE)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(GROUPED, (m) => m.replace(/,/g, "."))))
    .join("");
}
