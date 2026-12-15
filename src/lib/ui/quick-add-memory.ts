/**
 * UX #8: nhớ tài khoản và danh mục của lần ghi trước để thêm chi nhanh (≤ 3 chạm). Chỉ lưu id, trên
 * Turso (D34, khóa tùy chọn `quick-add`), dùng chung mọi thiết bị.
 */

const MAX_RECENT = 6;

export interface QuickAddMemory {
  accountId: string | null;
  /** Danh mục dùng gần đây theo loại, mới nhất trước. */
  recent: { expense: string[]; income: string[] };
}

const EMPTY: QuickAddMemory = { accountId: null, recent: { expense: [], income: [] } };

/** Đọc giá trị đã lưu (bất kỳ dạng nào); hỏng hoặc thiếu → rỗng. */
export function parseQuickAddMemory(value: unknown): QuickAddMemory {
  if (!value || typeof value !== "object") return EMPTY;
  const v = value as Partial<QuickAddMemory>;
  const ids = (x: unknown) =>
    Array.isArray(x)
      ? x.filter((s): s is string => typeof s === "string").slice(0, MAX_RECENT)
      : [];
  return {
    accountId: typeof v.accountId === "string" ? v.accountId : null,
    recent: { expense: ids(v.recent?.expense), income: ids(v.recent?.income) },
  };
}

/** Ghi nhận lần lưu: tài khoản và các danh mục vừa dùng lên đầu danh sách gần đây. */
export function rememberQuickAdd(
  prev: QuickAddMemory,
  used: { accountId: string; kind: "expense" | "income"; categoryIds: string[] },
): QuickAddMemory {
  const list = [...used.categoryIds, ...prev.recent[used.kind]];
  const unique = list.filter((id, i) => id && list.indexOf(id) === i).slice(0, MAX_RECENT);
  return {
    accountId: used.accountId,
    recent: { ...prev.recent, [used.kind]: unique },
  };
}

/**
 * Chip danh mục: các danh mục dùng gần đây (còn hợp lệ) trước, sau đó lấp bằng danh mục theo thứ
 * tự sẵn có cho đủ `limit`.
 */
export function chipCategories<T extends { id: string }>(
  categories: readonly T[],
  recentIds: readonly string[],
  limit = MAX_RECENT,
): T[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const recent = recentIds.map((id) => byId.get(id)).filter((c): c is T => Boolean(c));
  const rest = categories.filter((c) => !recentIds.includes(c.id));
  return [...recent, ...rest].slice(0, limit);
}

/** Tài khoản mặc định: tài khoản lần trước nếu còn dùng được, không thì tài khoản đầu tiên. */
export function defaultAccountId(
  accounts: readonly { id: string }[],
  remembered: string | null,
): string {
  if (remembered && accounts.some((a) => a.id === remembered)) return remembered;
  return accounts[0]?.id ?? "";
}
