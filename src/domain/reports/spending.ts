/**
 * Chi tiêu theo dòng tách (D5, D13.4): chỉ `expense` (+) và `refund` (−, tính theo **ngày hoàn**).
 * `transfer`, `income`, `adjustment` không bao giờ vào đây. Giao dịch đã xóa mềm bị bỏ.
 */
import { SPENDING_GROUPS, type SpendingGroup, type TransactionType } from "@/contracts/enums";
import { rangeContains, type DateRange, type LocalDate } from "../dates";
import { allocateByWeights, sumYen, yen, type Yen } from "../money";

/** Thêm `unassigned` = "Chưa phân nhóm" để tổng các nhóm luôn bằng tổng chi. */
export type SpendingGroupKey = SpendingGroup | "unassigned";
export const SPENDING_GROUP_KEYS: readonly SpendingGroupKey[] = [...SPENDING_GROUPS, "unassigned"];

export interface ReportCategory {
  id: string;
  name: string;
  /** Nhóm mặc định của danh mục (`categories.spending_group`). */
  group: SpendingGroup | null;
}

export interface ReportSplit {
  categoryId: string;
  /** Số tiền dương của dòng tách. */
  amount: number;
  /** Nhóm chỉnh riêng ở dòng tách (ghi đè nhóm danh mục). */
  group?: SpendingGroup | null;
}

export interface ReportTransaction {
  id: string;
  type: TransactionType;
  date: LocalDate;
  accountId: string;
  merchant?: string | null;
  splits: readonly ReportSplit[];
  /** Với `refund`: giao dịch chi gốc nếu đã liên kết. */
  refundOfTransactionId?: string | null;
  /** `deleted_at` khác NULL. */
  deleted?: boolean;
}

export interface SpendEntry {
  transactionId: string;
  splitIndex: number;
  type: "expense" | "refund";
  date: LocalDate;
  accountId: string;
  categoryId: string;
  group: SpendingGroupKey;
  /** Cửa hàng đã chuẩn hóa (NFKC, gộp khoảng trắng); `null` = chưa ghi. */
  merchant: string | null;
  /** Có dấu: chi dương, hoàn âm. */
  amount: Yen;
  /** Giao dịch gốc mà khoản hoàn liên kết tới (chỉ với refund). */
  originalTransactionId: string | null;
}

export function normalizeMerchant(input: string | null | undefined): string | null {
  if (input === null || input === undefined) return null;
  const s = input.normalize("NFKC").replace(/\s+/g, " ").trim();
  return s === "" ? null : s;
}

export function buildSpendEntries(
  transactions: readonly ReportTransaction[],
  categories: readonly ReportCategory[],
): SpendEntry[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const out: SpendEntry[] = [];
  for (const t of transactions) {
    if (t.deleted) continue;
    if (t.type !== "expense" && t.type !== "refund") continue;
    t.splits.forEach((s, splitIndex) => {
      const amount = yen(s.amount);
      const group: SpendingGroupKey = s.group ?? byId.get(s.categoryId)?.group ?? "unassigned";
      out.push({
        transactionId: t.id,
        splitIndex,
        type: t.type as "expense" | "refund",
        date: t.date,
        accountId: t.accountId,
        categoryId: s.categoryId,
        group,
        merchant: normalizeMerchant(t.merchant),
        amount: yen(t.type === "refund" ? -amount : amount),
        originalTransactionId: t.type === "refund" ? (t.refundOfTransactionId ?? null) : null,
      });
    });
  }
  return out;
}

export interface SpendFilter {
  accountIds?: readonly string[];
  categoryIds?: readonly string[];
  /** Cửa hàng đã chuẩn hóa; `null` chọn "Chưa ghi cửa hàng". */
  merchants?: readonly (string | null)[];
  groups?: readonly SpendingGroupKey[];
}

export function filterEntries(
  entries: readonly SpendEntry[],
  filter: SpendFilter = {},
): SpendEntry[] {
  return entries.filter(
    (e) =>
      (!filter.accountIds || filter.accountIds.includes(e.accountId)) &&
      (!filter.categoryIds || filter.categoryIds.includes(e.categoryId)) &&
      (!filter.merchants || filter.merchants.includes(e.merchant)) &&
      (!filter.groups || filter.groups.includes(e.group)),
  );
}

export function entriesInRange(entries: readonly SpendEntry[], range: DateRange): SpendEntry[] {
  return entries.filter((e) => rangeContains(range, e.date));
}

export interface SpendingSummary {
  range: DateRange;
  /** Σ chi − Σ hoàn (có thể âm nếu hoàn nhiều hơn chi trong khoảng). */
  total: Yen;
  /** Luôn đủ năm khóa; tổng các nhóm = `total`. */
  byGroup: Record<SpendingGroupKey, Yen>;
  /** Số giao dịch chi khác nhau (hoàn tiền không đếm). */
  purchaseCount: number;
  entryCount: number;
}

export function summarizeSpending(
  entries: readonly SpendEntry[],
  range: DateRange,
): SpendingSummary {
  const inRange = entriesInRange(entries, range);
  const byGroup = Object.fromEntries(SPENDING_GROUP_KEYS.map((k) => [k, 0])) as Record<
    SpendingGroupKey,
    number
  >;
  for (const e of inRange) byGroup[e.group] += e.amount;
  const purchases = new Set(
    inRange.filter((e) => e.type === "expense").map((e) => e.transactionId),
  );
  return {
    range,
    total: sumYen(inRange.map((e) => e.amount)),
    byGroup: Object.fromEntries(SPENDING_GROUP_KEYS.map((k) => [k, yen(byGroup[k])])) as Record<
      SpendingGroupKey,
      Yen
    >,
    purchaseCount: purchases.size,
    entryCount: inRange.length,
  };
}

/**
 * "Phần tôi thực sự chịu": thay số tiền các dòng tách của giao dịch có chia tiền bằng phần của chủ sở hữu.
 * `myShare` = phần của mình **sau** hoàn tiền (xem `sharing`) trên toàn giao dịch; chia xuống các dòng tách theo
 * tỷ lệ số tiền gốc (phần dư dồn vào dòng cuối, D3). Giao dịch không có trong `myShareByTransaction` giữ nguyên.
 * Dòng hoàn tiền của giao dịch đã có trong map bị loại để không trừ hai lần.
 */
export function applyMyShare(
  entries: readonly SpendEntry[],
  myShareByTransaction: ReadonlyMap<string, number>,
): SpendEntry[] {
  const groups = new Map<string, SpendEntry[]>();
  for (const e of entries) {
    if (e.type !== "expense") continue;
    const list = groups.get(e.transactionId) ?? [];
    list.push(e);
    groups.set(e.transactionId, list);
  }
  const out: SpendEntry[] = [];
  for (const e of entries) {
    if (e.type === "refund") {
      if (e.originalTransactionId && myShareByTransaction.has(e.originalTransactionId)) continue;
      out.push(e);
      continue;
    }
    const share = myShareByTransaction.get(e.transactionId);
    if (share === undefined) {
      out.push(e);
      continue;
    }
    const parts = groups.get(e.transactionId) as SpendEntry[];
    const total = parts.reduce((a, p) => a + p.amount, 0);
    if (total === 0) {
      out.push({ ...e, amount: yen(0) });
      continue;
    }
    const alloc = allocateByWeights(
      yen(share),
      parts.map((p) => p.amount),
    );
    out.push({ ...e, amount: alloc[parts.indexOf(e)] as Yen });
  }
  return out;
}
