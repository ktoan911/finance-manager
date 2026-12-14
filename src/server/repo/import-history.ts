import { and, desc, inArray, isNotNull, isNull } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Executor } from "./executor";

/**
 * UX #13: gợi ý danh mục khi nhập CSV theo LỊCH SỬ cửa hàng (tất định, sau quy tắc). Với mỗi tên
 * cửa hàng đã ghi trước đây, lấy danh mục dùng nhiều nhất (chi hoặc thu riêng). Dòng CSV khớp khi
 * tên chuẩn hóa trùng hẳn, hoặc nội dung sao kê chứa tên cửa hàng (≥ 3 ký tự, tên dài nhất thắng).
 */
const HISTORY_LIMIT = 3_000;
const MIN_CONTAINS = 3;

export const normMerchant = (v: string) =>
  v.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

export interface MerchantHistory {
  /** Danh mục gợi ý cho nội dung sao kê; null khi không khớp cửa hàng nào. */
  suggest(description: string, direction: "out" | "in"): string | null;
}

export async function loadMerchantHistory(
  ex: Executor,
  activeCategoryIds: ReadonlySet<string>,
): Promise<MerchantHistory> {
  const txs = await ex
    .select({ id: s.transactions.id, type: s.transactions.type, merchant: s.transactions.merchant })
    .from(s.transactions)
    .where(
      and(
        isNull(s.transactions.deletedAt),
        isNotNull(s.transactions.merchant),
        inArray(s.transactions.type, ["expense", "income"]),
      ),
    )
    .orderBy(desc(s.transactions.date))
    .limit(HISTORY_LIMIT);
  const ids = txs.map((t) => t.id);
  const splits =
    ids.length === 0
      ? []
      : await ex
          .select({
            transactionId: s.transactionSplits.transactionId,
            categoryId: s.transactionSplits.categoryId,
            amount: s.transactionSplits.amount,
          })
          .from(s.transactionSplits)
          .where(inArray(s.transactionSplits.transactionId, ids));
  // Danh mục chính của giao dịch = dòng tách lớn nhất.
  const main = new Map<string, { categoryId: string; amount: number }>();
  for (const sp of splits) {
    const cur = main.get(sp.transactionId);
    if (!cur || sp.amount > cur.amount) main.set(sp.transactionId, sp);
  }
  // merchant → hướng → danh mục → số lần
  const counts = new Map<string, Map<"out" | "in", Map<string, number>>>();
  for (const t of txs) {
    const cat = main.get(t.id)?.categoryId;
    if (!cat || !activeCategoryIds.has(cat) || !t.merchant) continue;
    const key = normMerchant(t.merchant);
    if (!key) continue;
    const dir = t.type === "income" ? "in" : "out";
    const byDir = counts.get(key) ?? new Map();
    const byCat = byDir.get(dir) ?? new Map<string, number>();
    byCat.set(cat, (byCat.get(cat) ?? 0) + 1);
    byDir.set(dir, byCat);
    counts.set(key, byDir);
  }
  const best = (key: string, dir: "out" | "in"): string | null => {
    const byCat = counts.get(key)?.get(dir);
    if (!byCat) return null;
    // Nhiều lần nhất; hòa thì theo id cho ổn định.
    return [...byCat.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
  };
  const keysByLength = [...counts.keys()]
    .filter((k) => k.length >= MIN_CONTAINS)
    .sort((a, b) => b.length - a.length || a.localeCompare(b));
  return {
    suggest(description, direction) {
      const d = normMerchant(description);
      if (!d) return null;
      const exact = best(d, direction);
      if (exact) return exact;
      for (const key of keysByLength) {
        if (d.includes(key)) {
          const hit = best(key, direction);
          if (hit) return hit;
        }
      }
      return null;
    },
  };
}
