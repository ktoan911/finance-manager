/**
 * UX #7: gợi ý hạn mức ban đầu theo lương thực nhận, theo quy tắc 50/30/20 của spec 2026-12-15:
 * 50 % cho nhóm cố định + thiết yếu, 30 % cho linh hoạt (gồm khoản một lần), 20 % để dành (không
 * chia vào danh mục). Trong mỗi nhóm, chia theo tỉ lệ hạn mức mẫu, làm tròn xuống theo bước để
 * tổng không vượt phần của nhóm. Chỉ là gợi ý: người dùng sửa được từng ô.
 */
import type { SpendingGroup } from "@/contracts";

export interface LimitRow {
  key: number;
  spendingGroup: SpendingGroup | null;
  /** Hạn mức mẫu làm trọng số; null/0 → trọng số 1. */
  weight: number | null;
}

export const NEEDS_SHARE = 0.5;
export const WANTS_SHARE = 0.3;

const isNeed = (g: SpendingGroup | null) => g === "fixed" || g === "essential";

export function suggestLimits(
  rows: readonly LimitRow[],
  salary: number,
  step: number,
): Map<number, number> {
  const out = new Map<number, number>();
  if (!(salary > 0)) return out;
  const groups = [
    { budget: Math.floor(salary * NEEDS_SHARE), rows: rows.filter((r) => isNeed(r.spendingGroup)) },
    {
      budget: Math.floor(salary * WANTS_SHARE),
      rows: rows.filter((r) => !isNeed(r.spendingGroup)),
    },
  ];
  for (const g of groups) {
    const weights = g.rows.map((r) => (r.weight && r.weight > 0 ? r.weight : 1));
    const total = weights.reduce((s, w) => s + w, 0);
    g.rows.forEach((r, i) => {
      const share = total > 0 ? (g.budget * weights[i]!) / total : 0;
      out.set(r.key, Math.floor(share / step) * step);
    });
  }
  return out;
}
