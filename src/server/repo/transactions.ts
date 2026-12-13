/**
 * Giao dịch thực tế (D5): ghi nguyên tử (giao dịch + dòng tách + phí), idempotent theo
 * `idempotency_key` UNIQUE, xóa mềm, và cờ xem lại khi chạm kỳ đã chốt (D6).
 */
import { and, desc, eq, gte, inArray, isNull, lt, lte, or, type SQL } from "drizzle-orm";
import * as s from "@/db/schema";
import type { TransactionType } from "@/contracts/enums";
import type { DateRange, LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import {
  assertValidTransactionDraft,
  type AccountInfo,
  type CategoryInfo,
  type LedgerTransaction,
  type TransactionDraft,
} from "@/domain/transactions";
import type { Executor } from "./executor";
import { toLedgerTransaction, toLocalDate } from "./mappers";
import { flagClosedPeriodsForDates } from "./review-flags";

export interface TransactionWithSplits {
  transaction: s.TransactionRow;
  splits: s.TransactionSplitRow[];
  /** Phí chuyển (expense riêng) nếu có. */
  fee: (s.TransactionRow & { splits: s.TransactionSplitRow[] }) | null;
}

export interface WriteOutcome<T> {
  data: T;
  /** Lần gửi lại cùng `idempotencyKey`: trả kết quả gốc, không tạo mới. */
  replayed: boolean;
  /** Số cờ xem lại đã tạo cho kỳ đã chốt. */
  flaggedPeriodIds: string[];
}

export interface TransactionInput {
  type: TransactionType;
  date: LocalDate;
  amount: number;
  accountId: string;
  toAccountId?: string | null;
  merchant?: string | null;
  note?: string | null;
  splits?: { categoryId: string; amount: number; note?: string | null }[];
  fee?: { amount: number; categoryId: string; accountId?: string | null } | null;
  idempotencyKey?: string | null;
}

async function draftContext(ex: Executor, allowArchivedIds: ReadonlySet<string> = new Set()) {
  const [accs, cats] = await Promise.all([
    ex.select().from(s.accounts),
    ex.select().from(s.categories),
  ]);
  const accounts = new Map<string, AccountInfo>(
    accs.map((a) => [
      a.id,
      {
        id: a.id,
        type: a.type,
        openingDate: toLocalDate(a.openingDate),
        archived: a.archivedAt !== null,
      },
    ]),
  );
  const categories = new Map<string, CategoryInfo>(
    cats.map((c) => [c.id, { id: c.id, kind: c.kind, archived: c.archivedAt !== null }]),
  );
  return { accounts, categories, allowArchivedIds };
}

function toDraft(input: TransactionInput): TransactionDraft {
  return {
    type: input.type,
    date: input.date,
    amount: input.amount,
    accountId: input.accountId,
    toAccountId: input.toAccountId ?? null,
    splits: input.splits ?? [],
    fee: input.fee ?? null,
  };
}

async function loadSplits(
  ex: Executor,
  ids: readonly string[],
): Promise<Map<string, s.TransactionSplitRow[]>> {
  const out = new Map<string, s.TransactionSplitRow[]>();
  if (ids.length === 0) return out;
  // Chia lô để không vượt giới hạn số tham số của SQLite.
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await ex
      .select()
      .from(s.transactionSplits)
      .where(inArray(s.transactionSplits.transactionId, ids.slice(i, i + 500)));
    for (const r of rows) {
      const list = out.get(r.transactionId) ?? [];
      list.push(r);
      out.set(r.transactionId, list);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.sortOrder - b.sortOrder);
  return out;
}

export async function getTransaction(
  ex: Executor,
  id: string,
  opts: { includeDeleted?: boolean } = {},
): Promise<TransactionWithSplits> {
  const row = await ex.select().from(s.transactions).where(eq(s.transactions.id, id)).get();
  if (!row || (row.deletedAt !== null && !opts.includeDeleted))
    throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch");
  const fee = await ex
    .select()
    .from(s.transactions)
    .where(and(eq(s.transactions.feeOfTransactionId, id), isNull(s.transactions.deletedAt)))
    .get();
  const splits = await loadSplits(ex, fee ? [id, fee.id] : [id]);
  return {
    transaction: row,
    splits: splits.get(id) ?? [],
    fee: fee ? { ...fee, splits: splits.get(fee.id) ?? [] } : null,
  };
}

async function insertSplits(
  ex: Executor,
  transactionId: string,
  splits: TransactionInput["splits"],
) {
  if (!splits || splits.length === 0) return;
  await ex.insert(s.transactionSplits).values(
    splits.map((sp, i) => ({
      transactionId,
      categoryId: sp.categoryId,
      amount: sp.amount,
      note: sp.note ?? null,
      sortOrder: i,
    })),
  );
}

async function insertFee(
  ex: Executor,
  transfer: s.TransactionRow,
  fee: NonNullable<TransactionInput["fee"]>,
) {
  const [row] = await ex
    .insert(s.transactions)
    .values({
      type: "expense",
      date: transfer.date,
      amount: fee.amount,
      accountId: fee.accountId ?? transfer.accountId,
      note: "Phí chuyển",
      feeOfTransactionId: transfer.id,
    })
    .returning();
  await insertSplits(ex, row!.id, [{ categoryId: fee.categoryId, amount: fee.amount }]);
  return row!;
}

/**
 * Tạo giao dịch (kèm dòng tách, kèm phí nếu là chuyển). Gọi trong `withWriteTransaction`:
 * lỗi ở bất kỳ bước nào (ví dụ phí trỏ danh mục sai) ⇒ rollback toàn bộ.
 */
export async function createTransaction(
  ex: Executor,
  input: TransactionInput,
): Promise<WriteOutcome<TransactionWithSplits>> {
  assertValidTransactionDraft(toDraft(input), await draftContext(ex));

  const inserted = await ex
    .insert(s.transactions)
    .values({
      type: input.type,
      date: input.date,
      amount: input.amount,
      accountId: input.accountId,
      toAccountId: input.type === "transfer" ? (input.toAccountId ?? null) : null,
      merchant: input.merchant ?? null,
      note: input.note ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
    })
    .onConflictDoNothing({ target: s.transactions.idempotencyKey })
    .returning();
  const row = inserted[0];
  if (!row) {
    const original = await ex
      .select({ id: s.transactions.id })
      .from(s.transactions)
      .where(eq(s.transactions.idempotencyKey, input.idempotencyKey!))
      .get();
    if (!original) throw new Error("Xung đột idempotency nhưng không tìm thấy bản gốc");
    return {
      data: await getTransaction(ex, original.id, { includeDeleted: true }),
      replayed: true,
      flaggedPeriodIds: [],
    };
  }
  await insertSplits(
    ex,
    row.id,
    input.type === "transfer" || input.type === "adjustment" ? [] : input.splits,
  );
  if (input.type === "transfer" && input.fee) await insertFee(ex, row, input.fee);
  const flags = await flagClosedPeriodsForDates(ex, [input.date], "transaction_created", row.id);
  return {
    data: await getTransaction(ex, row.id),
    replayed: false,
    flaggedPeriodIds: flags.map((f) => f.periodId),
  };
}

export type TransactionPatch = Omit<TransactionInput, "idempotencyKey">;

/** Sửa giao dịch: thay toàn bộ nội dung + dòng tách + phí. Chạm kỳ đã chốt (ngày cũ hoặc mới) ⇒ cờ xem lại. */
export async function updateTransaction(
  ex: Executor,
  id: string,
  input: TransactionPatch,
): Promise<WriteOutcome<TransactionWithSplits>> {
  const current = await getTransaction(ex, id);
  if (current.transaction.feeOfTransactionId)
    throw new DomainError(
      "CONFLICT",
      "Đây là phí của một giao dịch chuyển: hãy sửa giao dịch chuyển đó",
    );
  const allow = new Set<string>([
    current.transaction.accountId,
    ...(current.transaction.toAccountId ? [current.transaction.toAccountId] : []),
    ...current.splits.map((sp) => sp.categoryId),
    ...(current.fee
      ? [current.fee.accountId, ...current.fee.splits.map((sp) => sp.categoryId)]
      : []),
  ]);
  assertValidTransactionDraft(toDraft(input), await draftContext(ex, allow));

  // Xóa dòng tách cũ trước khi đổi loại (trigger chặn transfer/adjustment có dòng tách).
  await ex.delete(s.transactionSplits).where(eq(s.transactionSplits.transactionId, id));
  await ex
    .update(s.transactions)
    .set({
      type: input.type,
      date: input.date,
      amount: input.amount,
      accountId: input.accountId,
      toAccountId: input.type === "transfer" ? (input.toAccountId ?? null) : null,
      merchant: input.merchant ?? null,
      note: input.note ?? null,
    })
    .where(eq(s.transactions.id, id));
  await insertSplits(
    ex,
    id,
    input.type === "transfer" || input.type === "adjustment" ? [] : input.splits,
  );

  const now = Date.now();
  const touchedDates = [toLocalDate(current.transaction.date), input.date];
  if (current.fee) {
    // Thay phí cũ bằng phí mới (xóa mềm phí cũ) để lịch sử vẫn còn.
    await ex
      .update(s.transactions)
      .set({ deletedAt: now })
      .where(eq(s.transactions.id, current.fee.id));
  }
  if (input.type === "transfer" && input.fee) {
    const updated = (await ex
      .select()
      .from(s.transactions)
      .where(eq(s.transactions.id, id))
      .get())!;
    await insertFee(ex, updated, input.fee);
  }
  const flags = await flagClosedPeriodsForDates(ex, touchedDates, "transaction_updated", id);
  return {
    data: await getTransaction(ex, id),
    replayed: false,
    flaggedPeriodIds: flags.map((f) => f.periodId),
  };
}

/** Xóa mềm (kèm phí), bỏ khớp kế hoạch đang trỏ tới giao dịch này. */
export async function deleteTransaction(
  ex: Executor,
  id: string,
): Promise<WriteOutcome<{ id: string }>> {
  const row = await ex.select().from(s.transactions).where(eq(s.transactions.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch");
  if (row.deletedAt !== null) return { data: { id }, replayed: true, flaggedPeriodIds: [] };
  if (row.feeOfTransactionId)
    throw new DomainError(
      "CONFLICT",
      "Đây là phí của một giao dịch chuyển: hãy sửa hoặc xóa giao dịch chuyển đó",
    );
  const now = Date.now();
  await ex
    .update(s.transactions)
    .set({ deletedAt: now })
    .where(
      or(
        eq(s.transactions.id, id),
        and(eq(s.transactions.feeOfTransactionId, id), isNull(s.transactions.deletedAt)),
      ),
    );
  await ex
    .update(s.plannedItems)
    .set({ status: "planned", matchedTransactionId: null })
    .where(eq(s.plannedItems.matchedTransactionId, id));
  const flags = await flagClosedPeriodsForDates(
    ex,
    [toLocalDate(row.date)],
    "transaction_deleted",
    id,
  );
  return { data: { id }, replayed: false, flaggedPeriodIds: flags.map((f) => f.periodId) };
}

// ---------------------------------------------------------------------------
// Đọc
// ---------------------------------------------------------------------------

export interface TransactionFilter {
  range?: Partial<DateRange>;
  accountId?: string;
  categoryId?: string;
  types?: readonly TransactionType[];
  search?: string;
  limit?: number;
  offset?: number;
}

export type TransactionListItem = TransactionWithSplits;

/** Danh sách giao dịch còn hiệu lực theo bộ lọc, mới nhất trước. Phí được gộp vào giao dịch chuyển. */
export async function listTransactions(
  ex: Executor,
  filter: TransactionFilter = {},
): Promise<{ items: TransactionListItem[]; total: number }> {
  const conds: SQL[] = [isNull(s.transactions.deletedAt)];
  if (filter.range?.start) conds.push(gte(s.transactions.date, filter.range.start));
  if (filter.range?.endExclusive) conds.push(lt(s.transactions.date, filter.range.endExclusive));
  if (filter.accountId)
    conds.push(
      or(
        eq(s.transactions.accountId, filter.accountId),
        eq(s.transactions.toAccountId, filter.accountId),
      )!,
    );
  if (filter.types && filter.types.length > 0)
    conds.push(inArray(s.transactions.type, [...filter.types]));
  let rows = await ex
    .select()
    .from(s.transactions)
    .where(and(...conds))
    .orderBy(desc(s.transactions.date), desc(s.transactions.createdAt));
  const splits = await loadSplits(
    ex,
    rows.map((r) => r.id),
  );
  if (filter.categoryId) {
    rows = rows.filter((r) =>
      (splits.get(r.id) ?? []).some((sp) => sp.categoryId === filter.categoryId),
    );
  }
  if (filter.search) {
    const q = filter.search.trim().toLocaleLowerCase("vi");
    if (q)
      rows = rows.filter((r) =>
        `${r.merchant ?? ""} ${r.note ?? ""}`.toLocaleLowerCase("vi").includes(q),
      );
  }
  // Phí của giao dịch chuyển hiển thị kèm giao dịch chuyển, trừ khi lọc theo danh mục.
  const feesByParent = new Map<string, s.TransactionRow>();
  for (const r of rows) if (r.feeOfTransactionId) feesByParent.set(r.feeOfTransactionId, r);
  const visible = filter.categoryId
    ? rows
    : rows.filter((r) => !r.feeOfTransactionId || !rows.some((p) => p.id === r.feeOfTransactionId));
  const total = visible.length;
  const offset = filter.offset ?? 0;
  const page =
    filter.limit !== undefined
      ? visible.slice(offset, offset + filter.limit)
      : visible.slice(offset);
  return {
    total,
    items: page.map((r) => {
      const fee = feesByParent.get(r.id);
      return {
        transaction: r,
        splits: splits.get(r.id) ?? [],
        fee: fee && !filter.categoryId ? { ...fee, splits: splits.get(fee.id) ?? [] } : null,
      };
    }),
  };
}

/** Sổ giao dịch dạng domain (đã loại xóa mềm), có thể giới hạn `date ≤ until`. */
export async function loadLedger(
  ex: Executor,
  opts: { until?: LocalDate; range?: DateRange } = {},
): Promise<LedgerTransaction[]> {
  const conds: SQL[] = [isNull(s.transactions.deletedAt)];
  if (opts.until) conds.push(lte(s.transactions.date, opts.until));
  if (opts.range)
    conds.push(
      gte(s.transactions.date, opts.range.start),
      lt(s.transactions.date, opts.range.endExclusive),
    );
  const rows = await ex
    .select()
    .from(s.transactions)
    .where(and(...conds));
  const splits = await loadSplits(
    ex,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toLedgerTransaction(r, splits.get(r.id) ?? []));
}
