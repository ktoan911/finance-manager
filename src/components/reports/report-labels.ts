import { formatMoney, type Currency } from "@/domain/money";

export const GROUP_LABELS: Record<string, string> = {
  fixed: "Cố định",
  essential: "Thiết yếu",
  flexible: "Linh hoạt",
  one_off: "Một lần",
  ungrouped: "Chưa phân nhóm",
  card_payment: "Trả thẻ",
};

export const MEASURE_LABELS = {
  wallet: "Biến động trong ví",
  my_cost: "Phần tôi thực sự chịu",
} as const;

export const MEASURE_HINTS = {
  wallet: "Tiền vào và ra của các tài khoản đang xem theo ngày thực tế.",
  my_cost: "Phần chi phí của bạn, tính theo ngày mua và phần hoàn tiền liên quan.",
} as const;

/** "Tăng ¥4.000 (12%)" · "Giảm …" · "Bằng kỳ trước"; tỷ lệ chỉ khi mẫu số khác 0. */
export function deltaText(
  current: number,
  comparison: number | null,
  /** Câu khi bằng nhau: "Bằng kỳ trước" (so cùng mốc) hoặc "Bằng trung bình {n} kỳ" (UI3-10). */
  equalText = "Bằng kỳ trước",
  currency: Currency = "JPY",
): string {
  if (comparison === null) return "—";
  const delta = current - comparison;
  if (delta === 0) return equalText;
  const verb = delta > 0 ? "Tăng" : "Giảm";
  const pct =
    comparison === 0
      ? ""
      : ` (${Math.round((Math.abs(delta) / Math.abs(comparison)) * 100).toLocaleString("vi-VN")}%)`;
  return `${verb} ${formatMoney(Math.abs(delta), currency)}${pct}`;
}
