/**
 * Phân tích theo cửa hàng / danh mục: số lần mua, chi trung bình, tổng chi, giao dịch gốc.
 * Số lần mua = số **giao dịch chi khác nhau** có ít nhất một dòng thuộc hàng (wave3-spec §1.5):
 * tách hai dòng cùng danh mục chỉ đếm một lần; tách sang hai danh mục xuất hiện ở cả hai hàng;
 * hoàn tiền giảm tổng chi nhưng không tăng số lần mua.
 */
import { rangeContains, type DateRange } from "../dates";
import { sumYen, yen, type Yen } from "../money";
import { roundDiv } from "./compare";
import type { SpendEntry } from "./spending";

export type BreakdownDimension = "merchant" | "category" | "group";

export interface BreakdownRow {
  /** Khóa hàng: cửa hàng đã chuẩn hóa, id danh mục hoặc nhóm. `null` = chưa ghi cửa hàng. */
  key: string | null;
  /** Số giao dịch chi khác nhau. */
  purchaseCount: number;
  /** Σ chi − Σ hoàn thuộc hàng. */
  total: Yen;
  /** total / purchaseCount làm tròn đến yên; `null` khi số lần mua = 0 (hiện "—"). */
  average: Yen | null;
  /** Id các giao dịch chi (không trùng) đóng góp. */
  transactionIds: string[];
  /** Id các giao dịch hoàn tiền đóng góp. */
  refundTransactionIds: string[];
  /** Giao dịch gốc của các khoản hoàn (đã liên kết, chưa nằm trong `transactionIds`) để mở về nguồn. */
  linkedOriginalIds: string[];
}

export interface Breakdown {
  rows: BreakdownRow[];
  /** Tính riêng trên giao dịch chi khác nhau, không bằng Σ purchaseCount của các hàng. */
  distinctPurchaseCount: number;
  total: Yen;
}

const keyOf = (e: SpendEntry, dim: BreakdownDimension): string | null =>
  dim === "merchant" ? e.merchant : dim === "category" ? e.categoryId : e.group;

export function breakdownBy(
  entries: readonly SpendEntry[],
  dimension: BreakdownDimension,
  range?: DateRange,
): Breakdown {
  const scoped = range ? entries.filter((e) => rangeContains(range, e.date)) : [...entries];
  const map = new Map<string | null, SpendEntry[]>();
  for (const e of scoped) {
    const k = keyOf(e, dimension);
    const list = map.get(k) ?? [];
    list.push(e);
    map.set(k, list);
  }
  const rows: BreakdownRow[] = [];
  for (const [key, list] of map) {
    const tx = [...new Set(list.filter((e) => e.type === "expense").map((e) => e.transactionId))];
    const refunds = [
      ...new Set(list.filter((e) => e.type === "refund").map((e) => e.transactionId)),
    ];
    const originals = [
      ...new Set(
        list.flatMap((e) =>
          e.type === "refund" && e.originalTransactionId && !tx.includes(e.originalTransactionId)
            ? [e.originalTransactionId]
            : [],
        ),
      ),
    ];
    const total = sumYen(list.map((e) => e.amount));
    rows.push({
      key,
      purchaseCount: tx.length,
      total,
      average: tx.length === 0 ? null : yen(roundDiv(total, tx.length)),
      transactionIds: tx,
      refundTransactionIds: refunds,
      linkedOriginalIds: originals,
    });
  }
  const distinct = new Set(scoped.filter((e) => e.type === "expense").map((e) => e.transactionId));
  return {
    rows: sortBreakdown(rows, "total", "desc"),
    distinctPurchaseCount: distinct.size,
    total: sumYen(scoped.map((e) => e.amount)),
  };
}

export type BreakdownSortKey = "name" | "purchaseCount" | "average" | "total";

/**
 * Sắp xếp ổn định; `null` (chưa ghi cửa hàng, chưa có trung bình) luôn xuống cuối. `name` so theo khóa.
 * Hòa thì theo khóa tăng dần để kết quả xác định.
 */
export function sortBreakdown(
  rows: readonly BreakdownRow[],
  by: BreakdownSortKey,
  direction: "asc" | "desc",
): BreakdownRow[] {
  const sign = direction === "asc" ? 1 : -1;
  const value = (r: BreakdownRow): number | string | null =>
    by === "name"
      ? r.key
      : by === "purchaseCount"
        ? r.purchaseCount
        : by === "average"
          ? r.average
          : r.total;
  return [...rows].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va === null || vb === null) {
      if (va === vb) return 0;
      return va === null ? 1 : -1;
    }
    const cmp =
      typeof va === "string" && typeof vb === "string"
        ? va.localeCompare(vb, "vi")
        : (va as number) - (vb as number);
    if (cmp !== 0) return cmp * sign;
    return (a.key ?? "").localeCompare(b.key ?? "", "vi");
  });
}
