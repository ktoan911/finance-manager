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
import { accountRef, categoryRef } from "./views/refs";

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

/** Khóa "đích" mà domain `suggestCategory` dùng để loại quy tắc: danh mục, hoặc `transfer:<tài khoản>`. */
const TRANSFER_PREFIX = "transfer:";
const targetKey = (r: RuleRow): string =>
  r.kind === "transfer" ? `${TRANSFER_PREFIX}${r.transferAccountId}` : (r.categoryId as string);

export const toDomainRule = (r: RuleRow): CategoryRule => ({
  id: r.id,
  name: r.name,
  enabled: r.enabled,
  matchType: r.matchType,
  pattern: r.pattern,
  categoryId: targetKey(r),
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
  accounts: ReadonlyMap<string, s.AccountRow>,
): CategoryRuleVM {
  const cat = row.categoryId ? categories.get(row.categoryId) : undefined;
  const acc = row.transferAccountId ? accounts.get(row.transferAccountId) : undefined;
  if (row.kind === "category" && !cat) throw new Error(`Thiếu danh mục ${row.categoryId}`);
  if (row.kind === "transfer" && !acc) throw new Error(`Thiếu tài khoản ${row.transferAccountId}`);
  const unsafe = row.matchType === "regex" && validateRegexPattern(row.pattern) !== null;
  return {
    id: row.id,
    name: row.name,
    matchType: row.matchType,
    pattern: row.pattern,
    kind: row.kind,
    category: cat ? categoryRef(cat) : null,
    transferAccount: acc ? accountRef(acc) : null,
    accountId: row.accountId,
    priority: row.priority,
    enabled: row.enabled,
    invalidReason:
      cat && cat.archivedAt !== null
        ? "category_archived"
        : acc && acc.archivedAt !== null
          ? "account_archived"
          : unsafe
            ? "unsafe_regex"
            : null,
  };
}

async function categoryMap(ex: Executor) {
  const rows = await ex.select().from(s.categories);
  return new Map(rows.map((c) => [c.id, c]));
}

async function accountMap(ex: Executor) {
  const rows = await ex.select().from(s.accounts);
  return new Map(rows.map((a) => [a.id, a]));
}

async function validateFields(
  ex: Executor,
  f: {
    matchType: string;
    pattern: string;
    kind: "category" | "transfer";
    categoryId: string | null;
    transferAccountId: string | null;
    accountId?: string | null;
  },
  /** Danh mục/tài khoản cũ của quy tắc (khi sửa) vẫn được giữ dù đã lưu trữ. */
  keep: { categoryId?: string | null; transferAccountId?: string | null } = {},
) {
  const errors = new FieldErrorCollector();
  if (f.matchType === "regex") {
    const issue = validateRegexPattern(f.pattern);
    if (issue) errors.add("pattern", REGEX_ISSUE_TEXT[issue] ?? "Biểu thức không hợp lệ");
  }
  if (f.kind === "category") {
    if (!f.categoryId) errors.add("categoryId", "Chọn danh mục");
    else {
      const cat = await ex
        .select()
        .from(s.categories)
        .where(eq(s.categories.id, f.categoryId))
        .get();
      if (!cat) errors.add("categoryId", "Danh mục không tồn tại");
      else if (cat.archivedAt !== null && cat.id !== keep.categoryId)
        errors.addArchived("categoryId", "Danh mục đã lưu trữ");
    }
  } else if (!f.transferAccountId) {
    errors.add("transferAccountId", "Chọn tài khoản đối ứng");
  } else {
    const acc = await ex
      .select()
      .from(s.accounts)
      .where(eq(s.accounts.id, f.transferAccountId))
      .get();
    if (!acc) errors.add("transferAccountId", "Tài khoản không tồn tại");
    else if (acc.archivedAt !== null && acc.id !== keep.transferAccountId)
      errors.addArchived("transferAccountId", "Tài khoản đã lưu trữ");
    else if (f.accountId && f.accountId === acc.id)
      errors.add("transferAccountId", "Tài khoản đối ứng phải khác tài khoản áp dụng");
  }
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
  const kind = input.kind ?? (input.transferAccountId ? "transfer" : "category");
  const fields = {
    matchType: input.matchType,
    pattern: input.pattern,
    kind,
    categoryId: kind === "category" ? (input.categoryId ?? null) : null,
    transferAccountId: kind === "transfer" ? (input.transferAccountId ?? null) : null,
    accountId: input.accountId ?? null,
  } as const;
  await validateFields(ex, fields);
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
      kind,
      categoryId: fields.categoryId,
      transferAccountId: fields.transferAccountId,
      accountId: fields.accountId,
      priority: (top?.m ?? -1) + 1,
      enabled: input.enabled ?? true,
    })
    .returning();
  return ruleVM(row!, await categoryMap(ex), await accountMap(ex));
}

export async function updateRule(
  ex: Executor,
  input: UpdateCategoryRuleInput,
): Promise<CategoryRuleVM> {
  const current = await getRuleRow(ex, input.id);
  const kind = input.kind ?? (input.transferAccountId ? "transfer" : current.kind);
  const next = {
    name: input.name?.trim() ?? current.name,
    matchType: input.matchType ?? current.matchType,
    pattern: input.pattern?.trim() ?? current.pattern,
    kind,
    categoryId:
      kind === "category"
        ? (input.categoryId ?? (kind === current.kind ? current.categoryId : null))
        : null,
    transferAccountId:
      kind === "transfer"
        ? (input.transferAccountId ?? (kind === current.kind ? current.transferAccountId : null))
        : null,
    accountId: input.accountId === undefined ? current.accountId : input.accountId,
    enabled: input.enabled ?? current.enabled,
  };
  await validateFields(ex, next, {
    categoryId: current.categoryId,
    transferAccountId: current.transferAccountId,
  });
  const [row] = await ex
    .update(w3.categoryRules)
    .set(next)
    .where(eq(w3.categoryRules.id, input.id))
    .returning();
  return ruleVM(row!, await categoryMap(ex), await accountMap(ex));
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
  const accs = await accountMap(ex);
  return (await listRuleRows(ex)).map((r) => ruleVM(r, cats, accs));
}

export async function listRules(ex: Executor): Promise<CategoryRuleVM[]> {
  const cats = await categoryMap(ex);
  const accs = await accountMap(ex);
  return (await listRuleRows(ex)).map((r) => ruleVM(r, cats, accs));
}

/** Quy tắc áp dụng cho tài khoản (null = mọi tài khoản; bỏ `accountId` = không lọc). */
export function rulesForAccount(rows: readonly RuleRow[], accountId: string | null): RuleRow[] {
  return rows.filter(
    (r) => accountId === null || r.accountId === null || r.accountId === accountId,
  );
}

export interface Suggestion {
  /** Danh mục gợi ý (quy tắc `category`); `null` với quy tắc `transfer`. */
  categoryId: string | null;
  /** Tài khoản đối ứng gợi ý (quy tắc `transfer`); `null` với quy tắc `category`. */
  transferAccountId: string | null;
  rule: RuleRow;
}

/** Khóa đích bị loại: danh mục lưu trữ/sai loại, tài khoản đối ứng lưu trữ; không truyền `accounts` thì loại mọi quy tắc `transfer`. */
function unavailableTargets(
  rows: readonly RuleRow[],
  categories: ReadonlyMap<string, s.CategoryRow>,
  accept: (cat: s.CategoryRow) => boolean,
  accounts?: ReadonlyMap<string, s.AccountRow>,
): Set<string> {
  const out = new Set(
    [...categories.values()].filter((c) => c.archivedAt !== null || !accept(c)).map((c) => c.id),
  );
  for (const r of rows) {
    if (r.kind !== "transfer") continue;
    const acc = accounts?.get(r.transferAccountId as string);
    if (!accounts || !acc || acc.archivedAt !== null) out.add(targetKey(r));
  }
  return out;
}

/**
 * Gợi ý cho tên giao dịch. `accept(category)` lọc loại danh mục (chi/thu); quy tắc khớp nhưng bị loại nhường
 * cho quy tắc kế tiếp. Danh mục/tài khoản đã lưu trữ không bao giờ được gợi ý. Quy tắc `transfer` chỉ được
 * xét khi truyền `accounts` (nhập CSV); nhập tay chỉ gợi ý danh mục.
 */
export function suggestFromRules(
  name: string,
  rows: readonly RuleRow[],
  categories: ReadonlyMap<string, s.CategoryRow>,
  accept: (cat: s.CategoryRow) => boolean = () => true,
  accounts?: ReadonlyMap<string, s.AccountRow>,
): Suggestion | null {
  const res = suggestCategory(name, rows.map(toDomainRule), {
    unavailableCategoryIds: unavailableTargets(rows, categories, accept, accounts),
  });
  if (!res.suggestion) return null;
  const rule = rows.find((r) => r.id === res.suggestion!.rule.id);
  if (!rule) return null;
  return {
    categoryId: rule.kind === "category" ? rule.categoryId : null,
    transferAccountId: rule.kind === "transfer" ? rule.transferAccountId : null,
    rule,
  };
}

export async function testRules(
  ex: Executor,
  name: string,
  accountId: string | null,
): Promise<RuleTestResultVM> {
  const cats = await categoryMap(ex);
  const accs = await accountMap(ex);
  const rows = rulesForAccount(await listRuleRows(ex), accountId);
  const res = suggestCategory(name, rows.map(toDomainRule), {
    unavailableCategoryIds: unavailableTargets(rows, cats, () => true, accs),
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const vm = (id: string) => ruleVM(byId.get(id) as RuleRow, cats, accs);
  return {
    name,
    winner: res.suggestion ? vm(res.suggestion.rule.id) : null,
    matched: res.matched.map((r) => vm(r.id)),
    ignored: res.ignored.map((r) => ({
      rule: vm(r.id),
      reason:
        byId.get(r.id)?.kind === "transfer"
          ? "Tài khoản đối ứng của quy tắc đã lưu trữ"
          : "Danh mục của quy tắc đã lưu trữ",
    })),
  };
}
