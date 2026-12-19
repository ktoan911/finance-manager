/** Tài khoản (D5): tạo/sửa, lưu trữ thay vì xóa khi đã có lịch sử. */
import { and, asc, count, eq, isNull, lt, or, getTableName } from "drizzle-orm";
import * as s from "@/db/schema";
import { isLoanAccountType, type AccountType } from "@/contracts/enums";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { DomainError, FieldErrorCollector } from "@/domain/errors";
import { isYen } from "@/domain/money";
import { deleteRowCheckingReferences } from "./references";
import type { Executor } from "./executor";
import { isForeignKeyViolation } from "./executor";

export function defaultIncludeInCashflow(type: AccountType): boolean {
  return type !== "credit_card" && type !== "loan_receivable" && type !== "loan_payable";
}

export async function listAccounts(
  ex: Executor,
  opts: { includeArchived?: boolean } = {},
): Promise<s.AccountRow[]> {
  return ex
    .select()
    .from(s.accounts)
    .where(opts.includeArchived ? undefined : isNull(s.accounts.archivedAt))
    .orderBy(asc(s.accounts.sortOrder), asc(s.accounts.name));
}

export async function getAccount(ex: Executor, id: string): Promise<s.AccountRow> {
  const row = await ex.select().from(s.accounts).where(eq(s.accounts.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy tài khoản");
  return row;
}

export interface AccountInput {
  name: string;
  type: AccountType;
  openingBalance: number;
  openingDate: LocalDate;
  includeInCashflow?: boolean | null;
  sortOrder?: number | null;
  /** FND-3: gửi lại cùng khóa → trả bản gốc. */
  idempotencyKey?: string | null;
}

function validate(input: Partial<AccountInput>, errors = new FieldErrorCollector()) {
  if (input.name !== undefined && input.name.trim().length === 0)
    errors.add("name", "Không được để trống");
  if (input.openingBalance !== undefined && !isYen(input.openingBalance))
    errors.add("openingBalance", "Số dư đầu phải là số nguyên trong phạm vi cho phép");
  if (input.openingDate !== undefined && !isLocalDate(input.openingDate))
    errors.add("openingDate", "Ngày không hợp lệ");
  return errors;
}

/** Tạo tài khoản; idempotent theo `idempotencyKey` (UNIQUE + on conflict do nothing, FND-3). */
export async function createAccount(
  ex: Executor,
  input: AccountInput,
): Promise<s.AccountRow & { replayed: boolean }> {
  if (input.idempotencyKey) {
    const original = await ex
      .select()
      .from(s.accounts)
      .where(eq(s.accounts.idempotencyKey, input.idempotencyKey))
      .get();
    if (original) {
      if (original.type !== input.type || original.name !== input.name.trim())
        throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
      return { ...original, replayed: true };
    }
  }
  validate(input).throwIfAny();
  const inserted = await ex
    .insert(s.accounts)
    .values({
      name: input.name.trim(),
      type: input.type,
      openingBalance: input.openingBalance,
      openingDate: input.openingDate,
      includeInCashflow: input.includeInCashflow ?? defaultIncludeInCashflow(input.type),
      sortOrder: input.sortOrder ?? 0,
      idempotencyKey: input.idempotencyKey ?? null,
    })
    .onConflictDoNothing({ target: s.accounts.idempotencyKey })
    .returning();
  if (inserted[0]) return { ...inserted[0], replayed: false };
  const original = await ex
    .select()
    .from(s.accounts)
    .where(eq(s.accounts.idempotencyKey, input.idempotencyKey!))
    .get();
  if (!original) throw new Error("Xung đột idempotency nhưng không tìm thấy bản gốc");
  return { ...original, replayed: true };
}

export type AccountPatch = Partial<Omit<AccountInput, "type">>;

/** D27: tài khoản vay/nợ chỉ sửa/lưu trữ qua trang Vay & nợ (giữ khớp với dòng `loans`). */
function assertNotLoanAccount(row: s.AccountRow) {
  if (isLoanAccountType(row.type))
    throw new DomainError("VALIDATION", "Khoản vay/nợ được quản lý ở trang Vay & nợ", {
      id: ["Khoản vay/nợ được quản lý ở trang Vay & nợ"],
    });
}

export async function updateAccount(
  ex: Executor,
  id: string,
  patch: AccountPatch,
): Promise<s.AccountRow> {
  const current = await getAccount(ex, id);
  assertNotLoanAccount(current);
  const errors = validate(patch);
  if (patch.openingDate !== undefined && patch.openingDate > current.openingDate) {
    const [early] = await ex
      .select({ n: count() })
      .from(s.transactions)
      .where(
        and(
          isNull(s.transactions.deletedAt),
          lt(s.transactions.date, patch.openingDate),
          or(eq(s.transactions.accountId, id), eq(s.transactions.toAccountId, id)),
        ),
      );
    if ((early?.n ?? 0) > 0) errors.add("openingDate", "Đã có giao dịch trước ngày này");
  }
  errors.throwIfAny();
  const set: Partial<s.NewAccountRow> = {};
  if (patch.name !== undefined) set.name = patch.name.trim();
  if (patch.openingBalance !== undefined) set.openingBalance = patch.openingBalance;
  if (patch.openingDate !== undefined) set.openingDate = patch.openingDate;
  if (patch.includeInCashflow !== undefined && patch.includeInCashflow !== null)
    set.includeInCashflow = patch.includeInCashflow;
  if (patch.sortOrder !== undefined && patch.sortOrder !== null) set.sortOrder = patch.sortOrder;
  if (Object.keys(set).length === 0) return current;
  const [row] = await ex.update(s.accounts).set(set).where(eq(s.accounts.id, id)).returning();
  return row!;
}

export async function setAccountArchived(
  ex: Executor,
  id: string,
  archived: boolean,
): Promise<s.AccountRow> {
  assertNotLoanAccount(await getAccount(ex, id));
  const [row] = await ex
    .update(s.accounts)
    .set({ archivedAt: archived ? Date.now() : null })
    .where(eq(s.accounts.id, id))
    .returning();
  return row!;
}

/** Số bản ghi tham chiếu tài khoản (kể cả giao dịch đã xóa mềm). */
export async function accountHistoryCount(ex: Executor, id: string): Promise<number> {
  const [tx] = await ex
    .select({ n: count() })
    .from(s.transactions)
    .where(or(eq(s.transactions.accountId, id), eq(s.transactions.toAccountId, id)));
  const [pl] = await ex
    .select({ n: count() })
    .from(s.plannedItems)
    .where(eq(s.plannedItems.accountId, id));
  return (tx?.n ?? 0) + (pl?.n ?? 0);
}

/** Xóa cứng chỉ khi chưa có lịch sử; có lịch sử → CONFLICT, hãy lưu trữ. */
export async function deleteAccount(ex: Executor, id: string): Promise<void> {
  assertNotLoanAccount(await getAccount(ex, id));
  if ((await accountHistoryCount(ex, id)) > 0)
    throw new DomainError(
      "CONFLICT",
      "Tài khoản đã có lịch sử giao dịch nên không thể xóa. Hãy lưu trữ tài khoản.",
    );
  try {
    // D46: tự kiểm tham chiếu, không trông vào PRAGMA foreign_keys của kết nối (Turso).
    await deleteRowCheckingReferences(
      ex,
      getTableName(s.accounts),
      id,
      "Tài khoản đã có lịch sử nên không thể xóa. Hãy lưu trữ tài khoản.",
    );
  } catch (error) {
    if (isForeignKeyViolation(error))
      throw new DomainError(
        "CONFLICT",
        "Tài khoản đã có lịch sử nên không thể xóa. Hãy lưu trữ tài khoản.",
      );
    throw error;
  }
}
