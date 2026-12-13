/** Nhãn trạng thái theo người (copy-vi-wave3 "Nhận lại"). */
export function personStatus(owed: number, received: number, outstanding: number): string {
  if (owed === 0 && received === 0) return "Chưa có khoản";
  if (outstanding <= 0) return "Đã nhận đủ";
  if (received > 0) return "Đã nhận một phần";
  return "Còn cần nhận";
}
