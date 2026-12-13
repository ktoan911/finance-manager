/** Quy tắc gợi ý danh mục (CRUD, thứ tự ưu tiên, thử quy tắc). Khớp bằng `suggestCategory` của domain/import. */
import { asc, eq, max } from "drizzle-orm";
import type {
  CategoryRuleVM,
  CreateCategoryRuleInput,
  RuleTestResultVM,
  UpdateCategoryRuleInput,
} from "@/contracts/wave3/rules";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import { DomainError, FieldErrorCollector } from "@/domain/errors";
import { suggestCategory, validateRegexPattern, type CategoryRule } from "@/domain/import";
import type { Executor } from "./executor";
import { categoryRef } from "./views/refs";

export type RuleRow = w3.CategoryRuleRow;

const REGEX_ISSUE_TEXT: Record<string, string> = {
  empty: "Nhập cụm chữ",
  too_long: "Biểu thức tối đa 80 ký tự",
  backreference: "Biểu thức không được dùng tham chiếu ngược",
  lookaround: "Biểu thức không được dùng lookahead/lookbehind",
  nested_quantifier: "Không được lặp một nhóm ( … ) hoặc đặt lượng từ sai chỗ",
  too_complex: "Biểu thức quá phức tạp (tối đa 2 lượng từ rộng, 4 nhóm, 8 dấu |)",
  large_repeat: "Số lần lặp tối đa 100",
  syntax: "Biểu thức không hợp lệ",
};

export const toDomainRule = (r: RuleRow): CategoryRule => ({
  id: r.id,
  name: r.name,
  enabled: r.enabled,
  matchType: r.matchType,
  pattern: r.pattern,
  categoryId: r.categoryId,
  priority: r.priority,
});

export async function listRuleRows(ex: Executor): Promise<RuleRow[]> {
  return ex
    .select()
    .from(w3.categoryRules)
    .orderBy(asc(w3.categoryRules.priority), asc(w3.categoryRules.createdAt));
}

export function ruleVM(
  row: RuleRow,
  categories: ReadonlyMap<string, s.CategoryRow>,
): CategoryRuleVM {
  const cat = categories.get(row.categoryId);
  if (!cat) throw new Error(`Thiếu danh mục ${row.categoryId}`);
  const unsafe = row.matchType === "regex" && validateRegexPattern(row.pattern) !== null;
  return {
    id: row.id,
    name: row.name,
    matchType: row.matchType,
    pattern: row.pattern,
    category: categoryRef(cat),
    accountId: row.accountId,
    priority: row.priority,
    enabled: row.enabled,
    invalidReason: cat.archivedAt !== null ? "category_archived" : unsafe ? "unsafe_regex" : null,
  };
}

async function categoryMap(ex: Executor) {
  const rows = await ex.select().from(s.categories);
  return new Map(rows.map((c) => [c.id, c]));
}

async function validateFields(
  ex: Executor,
  f: { matchType: string; pattern: string; categoryId: string; accountId?: string | null },
  /** Danh mục cũ của quy tắc (khi sửa) vẫn được giữ dù đã lưu trữ. */
  keepCategoryId?: string,
) {
  const errors = new FieldErrorCollector();
  if (f.matchType === "regex") {
    const issue = validateRegexPattern(f.pattern);
    if (issue) errors.add("pattern", REGEX_ISSUE_TEXT[issue] ?? "Biểu thức không hợp lệ");
  }
  const cat = await ex.select().from(s.categories).where(eq(s.categories.id, f.categoryId)).get();
  if (!cat) errors.add("categoryId", "Danh mục không tồn tại");
  else if (cat.archivedAt !== null && cat.id !== keepCategoryId)
    errors.addArchived("categoryId", "Danh mục đã lưu trữ");
  if (f.accountId) {
    const acc = await ex.select().from(s.accounts).where(eq(s.accounts.id, f.accountId)).get();
    if (!acc) errors.add("accountId", "Tài khoản không tồn tại");
  }
  errors.throwIfAny("Quy tắc chưa hợp lệ");
}

export async function getRuleRow(ex: Executor, id: string): Promise<RuleRow> {
  const row = await ex.select().from(w3.categoryRules).where(eq(w3.categoryRules.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy quy tắc");
  return row;
}

export async function createRule(
  ex: Executor,
  input: Omit<CreateCategoryRuleInput, "enabled"> & { enabled?: boolean },
): Promise<CategoryRuleVM> {
  await validateFields(ex, input);
  const top = await ex
    .select({ m: max(w3.categoryRules.priority) })
    .from(w3.categoryRules)
    .get();
  const [row] = await ex
    .insert(w3.categoryRules)
    .values({
      name: input.name.trim(),
      matchType: input.matchType,
      pattern: input.pattern.trim(),
      categoryId: input.categoryId,
      accountId: input.accountId ?? null,
      priority: (top?.m ?? -1) + 1,
      enabled: input.enabled ?? true,
    })
    .returning();
  return ruleVM(row!, await categoryMap(ex));
}

export async function updateRule(
  ex: Executor,
  input: UpdateCategoryRuleInput,
): Promise<CategoryRuleVM> {
  const current = await getRuleRow(ex, input.id);
  const next = {
    name: input.name?.trim() ?? current.name,
    matchType: input.matchType ?? current.matchType,
    pattern: input.pattern?.trim() ?? current.pattern,
    categoryId: input.categoryId ?? current.categoryId,
    accountId: input.accountId === undefined ? current.accountId : input.accountId,
    enabled: input.enabled ?? current.enabled,
  };
  await validateFields(ex, next, current.categoryId);
  const [row] = await ex
    .update(w3.categoryRules)
    .set(next)
    .where(eq(w3.categoryRules.id, input.id))
    .returning();
  return ruleVM(row!, await categoryMap(ex));
}

/** Xóa cứng: các dòng nhập đã gợi ý theo quy tắc này chỉ mất liên kết (FK set null). */
export async function deleteRule(ex: Executor, id: string): Promise<void> {
  await getRuleRow(ex, id);
  await ex.delete(w3.categoryRules).where(eq(w3.categoryRules.id, id));
}

/** `ids` phải đúng bằng tập quy tắc hiện có (không thiếu, không thừa, không trùng). */
export async function reorderRules(
  ex: Executor,
  ids: readonly string[],
): Promise<CategoryRuleVM[]> {
  const current = await listRuleRows(ex);
  const have = new Set(current.map((r) => r.id));
  if (
    new Set(ids).size !== ids.length ||
    ids.length !== have.size ||
    ids.some((i) => !have.has(i))
  ) {
    throw new DomainError(
      "CONFLICT",
      "Danh sách quy tắc đã thay đổi. Hãy tải lại rồi sắp xếp lại.",
    );
  }
  for (let i = 0; i < ids.length; i++) {
    await ex
      .update(w3.categoryRules)
      .set({ priority: i })
      .where(eq(w3.categoryRules.id, ids[i] as string));
  }
  const cats = await categoryMap(ex);
  return (await listRuleRows(ex)).map((r) => ruleVM(r, cats));
}

export async function listRules(ex: Executor): Promise<CategoryRuleVM[]> {
  const cats = await categoryMap(ex);
  return (await listRuleRows(ex)).map((r) => ruleVM(r, cats));
}

/** Quy tắc áp dụng cho tài khoản (null = mọi tài khoản; bỏ `accountId` = không lọc). */
export function rulesForAccount(rows: readonly RuleRow[], accountId: string | null): RuleRow[] {
  return rows.filter(
    (r) => accountId === null || r.accountId === null || r.accountId === accountId,
  );
}

export interface Suggestion {
  categoryId: string;
  rule: RuleRow;
}

/**
 * Gợi ý danh mục cho tên giao dịch. `accept(categoryId)` cho phép lọc theo loại danh mục (chi/thu);
 * quy tắc khớp nhưng bị loại sẽ nhường cho quy tắc kế tiếp. Danh mục đã lưu trữ không bao giờ được gợi ý.
 */
export function suggestFromRules(
  name: string,
  rows: readonly RuleRow[],
  categories: ReadonlyMap<string, s.CategoryRow>,
  accept: (cat: s.CategoryRow) => boolean = () => true,
): Suggestion | null {
  const unavailable = new Set(
    [...categories.values()].filter((c) => c.archivedAt !== null || !accept(c)).map((c) => c.id),
  );
  const res = suggestCategory(name, rows.map(toDomainRule), {
    unavailableCategoryIds: unavailable,
  });
  if (!res.suggestion) return null;
  const rule = rows.find((r) => r.id === res.suggestion!.rule.id);
  return rule ? { categoryId: res.suggestion.categoryId, rule } : null;
}

export async function testRules(
  ex: Executor,
  name: string,
  accountId: string | null,
): Promise<RuleTestResultVM> {
  const cats = await categoryMap(ex);
  const rows = rulesForAccount(await listRuleRows(ex), accountId);
  const unavailable = new Set(
    [...cats.values()].filter((c) => c.archivedAt !== null).map((c) => c.id),
  );
  const res = suggestCategory(name, rows.map(toDomainRule), {
    unavailableCategoryIds: unavailable,
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const vm = (id: string) => ruleVM(byId.get(id) as RuleRow, cats);
  return {
    name,
    winner: res.suggestion ? vm(res.suggestion.rule.id) : null,
    matched: res.matched.map((r) => vm(r.id)),
    ignored: res.ignored.map((r) => ({
      rule: vm(r.id),
      reason: "Danh mục của quy tắc đã lưu trữ",
    })),
  };
}
