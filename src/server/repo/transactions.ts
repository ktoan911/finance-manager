/**
 * Giao dịch thực tế (D5): ghi nguyên tử (giao dịch + dòng tách + phí), idempotent theo
 * `idempotency_key` UNIQUE, xóa mềm, và cờ xem lại khi chạm kỳ đã chốt (D6).
 */
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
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
import { recalculateRemainder, unlinkPlansForTransactions } from "./matching-remainder";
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
  /** Tài khoản/danh mục đã đọc trong transaction (để action dựng kết quả không đọc lại). */
  lookups?: { accounts: s.AccountRow[]; categories: s.CategoryRow[] };
}

export interface TransactionInput {
  type: TransactionType;
  date: LocalDate;
  amount: number;
  accountId: string;
  toAccountId?: string | null;
  merchant?: string | null;
  note?: string | null;
  /** Khi sửa: `id` của dòng hiện có = cập nhật tại chỗ (D16.2). */
  splits?: { id?: string; categoryId: string; amount: number; note?: string | null }[];
  fee?: { amount: number; categoryId: string; accountId?: string | null } | null;
  idempotencyKey?: string | null;
}

async function draftContext(
  ex: Executor,
  allowArchivedIds: ReadonlySet<string> = new Set(),
  allowLoanAccountIds?: ReadonlySet<string>,
) {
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
  return {
    accounts,
    categories,
    allowArchivedIds,
    allowLoanAccountIds,
    rows: { accounts: accs, categories: cats },
  };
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
  if (!splits || splits.length === 0) return [];
  return ex
    .insert(s.transactionSplits)
    .values(
      splits.map((sp, i) => ({
        transactionId,
        categoryId: sp.categoryId,
        amount: sp.amount,
        note: sp.note ?? null,
        sortOrder: i,
      })),
    )
    .returning();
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
  const splits = await insertSplits(ex, row!.id, [
    { categoryId: fee.categoryId, amount: fee.amount },
  ]);
  return { ...row!, splits };
}

/**
 * Tạo giao dịch (kèm dòng tách, kèm phí nếu là chuyển). Gọi trong `withWriteTransaction`:
 * lỗi ở bất kỳ bước nào (ví dụ phí trỏ danh mục sai) ⇒ rollback toàn bộ.
 */
export async function createTransaction(
  ex: Executor,
  input: TransactionInput,
  /** D27: chỉ `writeOffLoan` dùng để ghi chi/thu xóa nợ lên tài khoản vay. */
  opts: { allowLoanAccountIds?: ReadonlySet<string> } = {},
): Promise<WriteOutcome<TransactionWithSplits>> {
  const replay = async (
    originalId: string,
    draft?: { rows: WriteOutcome<unknown>["lookups"] },
  ) => ({
    data: await getTransaction(ex, originalId, { includeDeleted: true }),
    replayed: true,
    flaggedPeriodIds: [],
    lookups: draft?.rows,
  });
  const sameAsInput = (o: s.TransactionRow) =>
    o.type === input.type &&
    o.amount === input.amount &&
    o.accountId === input.accountId &&
    (o.toAccountId ?? null) === (input.type === "transfer" ? (input.toAccountId ?? null) : null);
  const byKey = (key: string) =>
    ex.select().from(s.transactions).where(eq(s.transactions.idempotencyKey, key)).get();

  // Tra khóa trước (BE-6): gửi lại trả bản gốc dù tài khoản đã lưu trữ hay kỳ đã chốt.
  // Khóa đã dùng cho thao tác khác → CONFLICT (BE-5). UNIQUE vẫn chặn ca song song bên dưới.
  if (input.idempotencyKey) {
    const original = await byKey(input.idempotencyKey);
    if (original) {
      if (!sameAsInput(original))
        throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
      return replay(original.id);
    }
  }
  const ctx = await draftContext(ex, new Set(), opts.allowLoanAccountIds);
  assertValidTransactionDraft(toDraft(input), ctx);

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
    const original = await byKey(input.idempotencyKey!);
    if (!original) throw new Error("Xung đột idempotency nhưng không tìm thấy bản gốc");
    if (!sameAsInput(original))
      throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
    return replay(original.id, ctx);
  }
  const splits = await insertSplits(
    ex,
    row.id,
    input.type === "transfer" || input.type === "adjustment" ? [] : input.splits,
  );
  const fee = input.type === "transfer" && input.fee ? await insertFee(ex, row, input.fee) : null;
  const flags = await flagClosedPeriodsForDates(ex, [input.date], "transaction_created", row.id);
  return {
    data: { transaction: row, splits, fee },
    replayed: false,
    flaggedPeriodIds: flags.map((f) => f.periodId),
    lookups: ctx.rows,
  };
}

export type TransactionPatch = Omit<TransactionInput, "idempotencyKey"> & {
  /** D16.2: cho phép gỡ chia tiền / liên kết hoàn tiền của dòng bị bỏ. */
  confirmDetach?: boolean;
};

interface SplitSyncPlan {
  keptIds: Set<string>;
  /** Dòng hiện có sẽ bị xóa. */
  dropIds: string[];
  /** Dòng có chia tiền/hoàn liên kết cần gỡ (đã được xác nhận). */
  detachSplitIds: string[];
  /** Liên kết hoàn tiền gắn cả giao dịch (không theo dòng) cần gỡ khi giao dịch hết là khoản chi. */
  detachWholeRefundTx: boolean;
  /** Dòng giữ lại đổi số tiền: phần của chủ sở hữu hấp thụ chênh lệch. */
  shareAdjustments: { shareId: string; total: number; myShare: number }[];
}

/**
 * Lập kế hoạch đồng bộ dòng tách theo id (D16.2), kiểm hết trước khi ghi:
 * dòng có `id` → cập nhật tại chỗ; không `id` → chèn; dòng hiện có vắng mặt → xóa. Dòng bị bỏ (hoặc mất khả năng
 * chia/hoàn vì giao dịch không còn là khoản chi) đang có chia tiền / liên kết hoàn tiền ⇒ `CONFLICT` kèm danh
 * sách, trừ khi `confirmDetach`.
 */
async function planSplitSync(
  ex: Executor,
  transactionId: string,
  existing: readonly s.TransactionSplitRow[],
  input: TransactionPatch,
): Promise<SplitSyncPlan> {
  const wanted = input.splits ?? [];
  const byId = new Map(existing.map((sp) => [sp.id, sp]));
  const keptIds = new Set<string>();
  for (const sp of wanted) {
    if (!sp.id) continue;
    if (!byId.has(sp.id)) {
      throw new DomainError("VALIDATION", "Dòng tách không thuộc giao dịch này", {
        splits: [`Không tìm thấy dòng ${sp.id}`],
      });
    }
    if (keptIds.has(sp.id)) throw new DomainError("VALIDATION", "Một dòng tách xuất hiện hai lần");
    keptIds.add(sp.id);
  }
  const categorized =
    input.type === "income" || input.type === "expense" || input.type === "refund";
  const dropIds = existing.filter((sp) => !categorized || !keptIds.has(sp.id)).map((sp) => sp.id);
  // Chia tiền và hoàn liên kết chỉ có nghĩa với giao dịch chi.
  const stopsBeingExpense = input.type !== "expense";
  const detachSplitIds = stopsBeingExpense ? existing.map((sp) => sp.id) : dropIds;

  const shares = detachSplitIds.length
    ? await ex.select().from(w3.costShares).where(inArray(w3.costShares.splitId, detachSplitIds))
    : [];
  const splitRefunds = detachSplitIds.length
    ? await ex
        .select()
        .from(w3.refundLinks)
        .where(inArray(w3.refundLinks.originalSplitId, detachSplitIds))
    : [];
  const wholeRefunds = stopsBeingExpense
    ? await ex
        .select()
        .from(w3.refundLinks)
        .where(
          and(
            eq(w3.refundLinks.originalTransactionId, transactionId),
            isNull(w3.refundLinks.originalSplitId),
          ),
        )
    : [];
  if (shares.length + splitRefunds.length + wholeRefunds.length > 0 && !input.confirmDetach) {
    throw new DomainError(
      "CONFLICT",
      "Dòng bị bỏ đang có chia tiền hoặc hoàn tiền liên kết. Xác nhận để gỡ liên kết.",
      {
        detach: [
          ...shares.map((x) => `Chia tiền của dòng ${x.splitId}`),
          ...[...splitRefunds, ...wholeRefunds].map(
            (x) =>
              `Hoàn tiền ${x.refundTransactionId} liên kết ${x.originalSplitId ?? "cả giao dịch"}`,
          ),
        ],
      },
    );
  }

  const shareAdjustments: SplitSyncPlan["shareAdjustments"] = [];
  if (!stopsBeingExpense) {
    for (const sp of wanted) {
      const old = sp.id ? byId.get(sp.id) : undefined;
      if (!sp.id || !old || old.amount === sp.amount) continue;
      const share = await ex
        .select()
        .from(w3.costShares)
        .where(eq(w3.costShares.splitId, sp.id))
        .get();
      if (share) {
        const myShare = share.myShare + (sp.amount - old.amount);
        if (myShare < (share.kind === "split" ? 1 : 0)) {
          throw new DomainError(
            "CONFLICT",
            "Số tiền mới nhỏ hơn phần đã chia cho người khác. Sửa chia tiền của dòng này trước.",
            { splits: [`Dòng ${sp.id} có chia tiền`] },
          );
        }
        shareAdjustments.push({ shareId: share.id, total: sp.amount, myShare });
      }
      const refunded = (
        await ex.select().from(w3.refundLinks).where(eq(w3.refundLinks.originalSplitId, sp.id))
      ).reduce((a, l) => a + l.amount, 0);
      if (refunded > sp.amount) {
        throw new DomainError(
          "CONFLICT",
          "Số tiền mới nhỏ hơn số đã hoàn liên kết. Gỡ liên kết hoàn tiền trước.",
          { splits: [`Dòng ${sp.id} có hoàn tiền liên kết`] },
        );
      }
    }
  }
  return {
    keptIds,
    dropIds,
    detachSplitIds,
    detachWholeRefundTx: wholeRefunds.length > 0,
    shareAdjustments,
  };
}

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
  const ctx = await draftContext(ex, allow);
  assertValidTransactionDraft(toDraft(input), ctx);

  const plan = await planSplitSync(ex, id, current.splits, input);
  // Gỡ liên kết đã xác nhận rồi xóa dòng bị bỏ TRƯỚC khi đổi loại (trigger chặn transfer/adjustment có dòng tách).
  if (plan.detachSplitIds.length > 0) {
    await ex
      .delete(w3.refundLinks)
      .where(inArray(w3.refundLinks.originalSplitId, plan.detachSplitIds));
    await ex.delete(w3.costShares).where(inArray(w3.costShares.splitId, plan.detachSplitIds));
  }
  if (plan.detachWholeRefundTx) {
    await ex
      .delete(w3.refundLinks)
      .where(
        and(eq(w3.refundLinks.originalTransactionId, id), isNull(w3.refundLinks.originalSplitId)),
      );
  }
  if (plan.dropIds.length > 0) {
    await ex.delete(s.transactionSplits).where(inArray(s.transactionSplits.id, plan.dropIds));
  }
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
  if (input.amount !== current.transaction.amount) {
    await recalculateRemainder(ex, id, current.transaction.amount, input.amount);
  }
  for (const adj of plan.shareAdjustments) {
    await ex
      .update(w3.costShares)
      .set({ totalAmount: adj.total, myShare: adj.myShare, updatedAt: Date.now() })
      .where(eq(w3.costShares.id, adj.shareId));
  }
  if (input.type !== "transfer" && input.type !== "adjustment") {
    const wanted = input.splits ?? [];
    for (const [i, sp] of wanted.entries()) {
      if (sp.id) {
        await ex
          .update(s.transactionSplits)
          .set({
            categoryId: sp.categoryId,
            amount: sp.amount,
            note: sp.note ?? null,
            sortOrder: i,
          })
          .where(eq(s.transactionSplits.id, sp.id));
      } else {
        await ex.insert(s.transactionSplits).values({
          transactionId: id,
          categoryId: sp.categoryId,
          amount: sp.amount,
          note: sp.note ?? null,
          sortOrder: i,
        });
      }
    }
  }

  const now = Date.now();
  const touchedDates = [toLocalDate(current.transaction.date), input.date];
  if (current.fee) {
    // Thay phí cũ bằng phí mới (xóa mềm phí cũ) để lịch sử vẫn còn.
    await ex
      .update(s.transactions)
      .set({ deletedAt: now })
      .where(eq(s.transactions.id, current.fee.id));
    await unlinkPlansForTransactions(ex, [current.fee.id]);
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
    lookups: ctx.rows,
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
  const deleted = await ex
    .update(s.transactions)
    .set({ deletedAt: now })
    .where(
      or(
        eq(s.transactions.id, id),
        and(eq(s.transactions.feeOfTransactionId, id), isNull(s.transactions.deletedAt)),
      ),
    )
    .returning({ id: s.transactions.id });
  await unlinkPlansForTransactions(
    ex,
    deleted.map((transaction) => transaction.id),
  );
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
/** Gom các hàng JOIN (giao dịch × dòng tách) thành giao dịch kèm dòng tách, giữ thứ tự xuất hiện. */
export function groupJoined(
  rows: readonly { t: s.TransactionRow; sp: s.TransactionSplitRow | null }[],
): { row: s.TransactionRow; splits: s.TransactionSplitRow[] }[] {
  const out = new Map<string, { row: s.TransactionRow; splits: s.TransactionSplitRow[] }>();
  for (const { t, sp } of rows) {
    let entry = out.get(t.id);
    if (!entry) out.set(t.id, (entry = { row: t, splits: [] }));
    if (sp) entry.splits.push(sp);
  }
  for (const e of out.values()) e.splits.sort((a, b) => a.sortOrder - b.sortOrder);
  return [...out.values()];
}

/**
 * Sổ giao dịch dạng domain (đã loại xóa mềm), MỘT câu lệnh (JOIN dòng tách). Query đọc luôn truyền
 * `range` (BE-3); không truyền thì nạp toàn bộ (chỉ test/script).
 */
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
    .select({ t: s.transactions, sp: s.transactionSplits })
    .from(s.transactions)
    .leftJoin(s.transactionSplits, eq(s.transactionSplits.transactionId, s.transactions.id))
    .where(and(...conds));
  return groupJoined(rows).map((g) => toLedgerTransaction(g.row, g.splits));
}

/** Giao dịch (kể cả đã xóa mềm) theo id, kèm dòng tách, một câu lệnh. */
export async function loadTransactionsByIds(
  ex: Executor,
  ids: readonly string[],
): Promise<{ row: s.TransactionRow; splits: s.TransactionSplitRow[] }[]> {
  if (ids.length === 0) return [];
  const out: { row: s.TransactionRow; splits: s.TransactionSplitRow[] }[] = [];
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await ex
      .select({ t: s.transactions, sp: s.transactionSplits })
      .from(s.transactions)
      .leftJoin(s.transactionSplits, eq(s.transactionSplits.transactionId, s.transactions.id))
      .where(inArray(s.transactions.id, ids.slice(i, i + 500)));
    out.push(...groupJoined(rows));
  }
  return out;
}

/** Phí (còn hiệu lực) của các giao dịch chuyển, kèm dòng tách. */
export async function loadFeesOf(
  ex: Executor,
  transferIds: readonly string[],
): Promise<Map<string, { row: s.TransactionRow; splits: s.TransactionSplitRow[] }>> {
  const out = new Map<string, { row: s.TransactionRow; splits: s.TransactionSplitRow[] }>();
  if (transferIds.length === 0) return out;
  const rows = await ex
    .select({ t: s.transactions, sp: s.transactionSplits })
    .from(s.transactions)
    .leftJoin(s.transactionSplits, eq(s.transactionSplits.transactionId, s.transactions.id))
    .where(
      and(
        inArray(s.transactions.feeOfTransactionId, [...transferIds]),
        isNull(s.transactions.deletedAt),
      ),
    );
  for (const g of groupJoined(rows)) out.set(g.row.feeOfTransactionId!, g);
  return out;
}

/**
 * Tác động lên số dư (D5) cộng dồn theo tài khoản bằng SQL, cho giao dịch có ngày < `before`.
 * Cùng quy tắc với `balanceEffects` (domain): income/refund/adjustment +, expense −,
 * transfer −nguồn +đích. `tests/integration/sql-aggregates.test.ts` đối chiếu với domain.
 */
export async function sumEffectsBefore(
  ex: Executor,
  before: LocalDate,
): Promise<Map<string, number>> {
  const t = s.transactions;
  const live = and(isNull(t.deletedAt), lt(t.date, before));
  const [own, incoming] = await Promise.all([
    ex
      .select({
        accountId: t.accountId,
        total: sql<number>`coalesce(sum(case when ${t.type} in ('expense', 'transfer') then -${t.amount} else ${t.amount} end), 0)`,
      })
      .from(t)
      .where(live)
      .groupBy(t.accountId),
    ex
      .select({ accountId: t.toAccountId, total: sql<number>`coalesce(sum(${t.amount}), 0)` })
      .from(t)
      .where(and(live, eq(t.type, "transfer")))
      .groupBy(t.toAccountId),
  ]);
  const out = new Map<string, number>();
  for (const r of [...own, ...incoming]) {
    if (!r.accountId) continue;
    out.set(r.accountId, (out.get(r.accountId) ?? 0) + Number(r.total));
  }
  return out;
}

export interface AccountActivity {
  /** Giao dịch còn hiệu lực chạm tài khoản (nguồn hoặc đích). */
  liveCount: number;
  /** Kể cả đã xóa mềm (để biết đã có lịch sử). */
  allCount: number;
  lastDate: LocalDate | null;
}

/** Thống kê hoạt động theo tài khoản bằng SQL (không nạp giao dịch). */
export async function accountActivity(ex: Executor): Promise<Map<string, AccountActivity>> {
  const t = s.transactions;
  const agg = (col: typeof t.accountId | typeof t.toAccountId) =>
    ex
      .select({
        accountId: col,
        liveCount: sql<number>`sum(case when ${t.deletedAt} is null then 1 else 0 end)`,
        allCount: sql<number>`count(*)`,
        lastDate: sql<string | null>`max(case when ${t.deletedAt} is null then ${t.date} end)`,
      })
      .from(t)
      .where(isNotNull(col))
      .groupBy(col);
  const [own, incoming] = await Promise.all([agg(t.accountId), agg(t.toAccountId)]);
  const out = new Map<string, AccountActivity>();
  for (const r of [...own, ...incoming]) {
    if (!r.accountId) continue;
    const cur = out.get(r.accountId) ?? { liveCount: 0, allCount: 0, lastDate: null };
    const last = (r.lastDate ?? null) as LocalDate | null;
    out.set(r.accountId, {
      liveCount: cur.liveCount + Number(r.liveCount ?? 0),
      allCount: cur.allCount + Number(r.allCount ?? 0),
      lastDate:
        last !== null && (cur.lastDate === null || last > cur.lastDate) ? last : cur.lastDate,
    });
  }
  return out;
}

/** Id các danh mục đã có dòng tách (để biết danh mục có lịch sử). */
export async function categoryIdsWithSplits(ex: Executor): Promise<Set<string>> {
  const rows = await ex
    .selectDistinct({ id: s.transactionSplits.categoryId })
    .from(s.transactionSplits);
  return new Set(rows.map((r) => r.id));
}

/** Có ít nhất một giao dịch còn hiệu lực không (trạng thái trống). */
export async function hasLiveTransactions(ex: Executor): Promise<boolean> {
  const row = await ex
    .select({ id: s.transactions.id })
    .from(s.transactions)
    .where(isNull(s.transactions.deletedAt))
    .limit(1)
    .get();
  return row !== undefined;
}

// ---------------------------------------------------------------------------
// Danh sách có phân trang ở SQL (BE-3)
// ---------------------------------------------------------------------------

export interface PagedFilter {
  range: DateRange;
  accountId?: string;
  categoryId?: string;
  type?: TransactionType;
  /** Tìm trong cửa hàng/ghi chú (không phân biệt hoa thường, có dấu tiếng Việt). */
  q?: string;
  /** Hôm nay: phần chi có ngày sau mốc này được tách riêng (#31). */
  asOf?: LocalDate;
}

export interface PagedResult {
  ids: string[];
  totalItems: number;
  income: number;
  spending: number;
  /** Phần của `spending` có ngày sau `asOf` (0 khi không có `asOf`). */
  spendingAfterToday: number;
  /** `spending` tách theo ngày (chỉ ngày có chi/hoàn). */
  spendingByDay: Map<LocalDate, number>;
  transferCount: number;
}

function pagedConditions(ex: Executor, f: PagedFilter): SQL {
  const t = s.transactions;
  const conds: SQL[] = [
    isNull(t.deletedAt),
    gte(t.date, f.range.start),
    lt(t.date, f.range.endExclusive),
  ];
  if (f.accountId) conds.push(or(eq(t.accountId, f.accountId), eq(t.toAccountId, f.accountId))!);
  if (f.type) conds.push(eq(t.type, f.type));
  if (f.categoryId) {
    conds.push(
      inArray(
        t.id,
        ex
          .select({ id: s.transactionSplits.transactionId })
          .from(s.transactionSplits)
          .where(eq(s.transactionSplits.categoryId, f.categoryId)),
      ),
    );
  }
  return and(...conds)!;
}

/**
 * Lọc + tổng + phân trang ở SQL; mới nhất trước. Chi tiêu = Σ dòng tách expense − refund (D5),
 * lọc danh mục thì chỉ tính dòng của danh mục đó. Có từ khóa `q` thì lọc chữ ở JS (để so khớp
 * không phân biệt hoa thường cho tiếng Việt) trên các cột nhẹ của khoảng đã lọc.
 */
export async function pagedTransactionIds(
  ex: Executor,
  f: PagedFilter,
  page: { limit: number; offset: number },
): Promise<PagedResult> {
  const t = s.transactions;
  const where = pagedConditions(ex, f);
  const order = [desc(t.date), desc(t.createdAt)] as const;
  const spendingRows = (ids?: readonly string[]) =>
    ex
      .select({
        date: t.date,
        total: sql<number>`coalesce(sum(case ${t.type} when 'expense' then ${s.transactionSplits.amount} when 'refund' then -${s.transactionSplits.amount} else 0 end), 0)`,
      })
      .from(t)
      .innerJoin(s.transactionSplits, eq(s.transactionSplits.transactionId, t.id))
      .where(
        and(
          ids ? inArray(t.id, [...ids]) : where,
          f.categoryId ? eq(s.transactionSplits.categoryId, f.categoryId) : undefined,
        ),
      )
      .groupBy(t.date);
  const spendingTotals = (rows: readonly { date: string; total: number }[]) => {
    const spendingByDay = new Map<LocalDate, number>();
    let spending = 0;
    let spendingAfterToday = 0;
    for (const r of rows) {
      const date = r.date as LocalDate;
      const total = Number(r.total);
      spendingByDay.set(date, (spendingByDay.get(date) ?? 0) + total);
      spending += total;
      if (f.asOf && date > f.asOf) spendingAfterToday += total;
    }
    return { spending, spendingAfterToday, spendingByDay };
  };

  const q = f.q?.trim().toLocaleLowerCase("vi");
  if (q) {
    const light = await ex
      .select({
        id: t.id,
        type: t.type,
        amount: t.amount,
        merchant: t.merchant,
        note: t.note,
      })
      .from(t)
      .where(where)
      .orderBy(...order);
    const hits = light.filter((r) =>
      `${r.merchant ?? ""} ${r.note ?? ""}`.toLocaleLowerCase("vi").includes(q),
    );
    const rows: { date: string; total: number }[] = [];
    for (let i = 0; i < hits.length; i += 500) {
      rows.push(...(await spendingRows(hits.slice(i, i + 500).map((h) => h.id))));
    }
    return {
      ids: hits.slice(page.offset, page.offset + page.limit).map((h) => h.id),
      totalItems: hits.length,
      income: hits.filter((h) => h.type === "income").reduce((a, h) => a + h.amount, 0),
      ...spendingTotals(rows),
      transferCount: hits.filter((h) => h.type === "transfer").length,
    };
  }

  const [ids, totals, spend] = await Promise.all([
    ex
      .select({ id: t.id })
      .from(t)
      .where(where)
      .orderBy(...order)
      .limit(page.limit)
      .offset(page.offset),
    ex
      .select({
        totalItems: sql<number>`count(*)`,
        income: sql<number>`coalesce(sum(case when ${t.type} = 'income' then ${t.amount} else 0 end), 0)`,
        transferCount: sql<number>`coalesce(sum(case when ${t.type} = 'transfer' then 1 else 0 end), 0)`,
      })
      .from(t)
      .where(where),
    spendingRows(),
  ]);
  return {
    ids: ids.map((r) => r.id),
    totalItems: Number(totals[0]?.totalItems ?? 0),
    income: Number(totals[0]?.income ?? 0),
    ...spendingTotals(spend),
    transferCount: Number(totals[0]?.transferCount ?? 0),
  };
}
