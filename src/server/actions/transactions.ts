"use server";

import { eq, inArray } from "drizzle-orm";
import {
  AppError,
  createTransactionInputSchema,
  createTransferInputSchema,
  deleteTransactionInputSchema,
  ok,
  updateTransactionInputSchema,
  updateTransferInputSchema,
  type CreateTransactionInput,
  type CreateTransferInput,
  type DeleteTransactionInput,
  type DeleteTransactionResult,
  type OverspendPromptVM,
  type Result,
  type TransactionResult,
  type UpdateTransactionInput,
  type UpdateTransferInput,
} from "@/contracts";
import { getDb } from "@/db/client";
import * as s from "@/db/schema";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import {
  closedPeriodWarnings,
  futureDateWarnings,
  revalidateFinancialPages,
  withMoneyWriteTransaction,
} from "@/server/action-support";
import { getToday } from "@/server/clock";
import { plannedRepo, transactionsRepo, withWriteTransaction, type Executor } from "@/server/repo";
import { transactionRowVM } from "@/server/repo/views";
import { runAutoRebalance } from "@/server/repo/advisor-auto";
import { overspendPrompt } from "@/server/repo/overspend";
import { actionsByIds, actionVMs } from "@/server/repo/advisor-store";
import type { AdvisorActionVM } from "@/contracts/advisor";
import type { LocalDate } from "@/domain/dates";

type RepoOutcome = Awaited<ReturnType<typeof transactionsRepo.createTransaction>>;

/**
 * D25b §4: sau khi ghi/sửa khoản chi, chạy tự bù chi lố (transaction riêng, sau khi giao dịch đã
 * ghi). Lỗi tự bù không làm hỏng việc ghi giao dịch.
 */
async function autoRebalanceAfter(
  db: Awaited<ReturnType<typeof getDb>>,
  today: LocalDate,
  tx: { id: string; type: string; date: LocalDate; categoryIds: string[] },
): Promise<AdvisorActionVM[]> {
  if (tx.type !== "expense" || tx.categoryIds.length === 0) return [];
  try {
    const ids = await withWriteTransaction(db, (ex) =>
      runAutoRebalance(ex, today, {
        date: tx.date,
        categoryIds: tx.categoryIds,
        sourceRef: tx.id,
      }),
    );
    if (ids.length === 0) return [];
    const rows = await actionsByIds(db, ids);
    const epoch = (await db.select().from(s.settings).get())?.moneyEpoch ?? 0;
    return actionVMs(db, rows, today, epoch);
  } catch (error) {
    console.error("[advisor] auto rebalance failed", error);
    return [];
  }
}

/**
 * Kết quả dựng TRONG transaction ghi (BE-7) từ dữ liệu repo vừa ghi; chỉ đọc thêm kỳ và kế hoạch
 * đã khớp (song song). Trả kèm các kỳ đã chốt bị gắn cờ để làm cảnh báo.
 */
async function rowResult(
  ex: Executor,
  res: RepoOutcome,
): Promise<{ result: TransactionResult; flagged: s.BudgetPeriodRow[] }> {
  const id = res.data.transaction.id;
  const [accounts, categories, periods, plannedRows] = await Promise.all([
    res.lookups ? res.lookups.accounts : ex.select().from(s.accounts),
    res.lookups ? res.lookups.categories : ex.select().from(s.categories),
    ex.select().from(s.budgetPeriods),
    ex.select().from(s.plannedItems).where(eq(s.plannedItems.matchedTransactionId, id)),
  ]);
  const fee = res.data.fee;
  const transaction = transactionRowVM(
    {
      accountById: new Map(accounts.map((a) => [a.id, a])),
      categoryById: new Map(categories.map((c) => [c.id, c])),
      periods,
      plannedRows,
    },
    { row: res.data.transaction, splits: res.data.splits },
    fee ? { row: fee, splits: fee.splits } : null,
  );
  const flaggedIds = new Set(res.flaggedPeriodIds);
  return { result: { transaction }, flagged: periods.filter((p) => flaggedIds.has(p.id)) };
}

/** Đọc giao dịch hiện có + kiểm phiên bản (optimistic concurrency → CONFLICT). */
async function currentForUpdate(ex: Executor, id: string, expectedUpdatedAt: number | undefined) {
  const current = await transactionsRepo.getTransaction(ex, id);
  if (expectedUpdatedAt !== undefined && current.transaction.updatedAt !== expectedUpdatedAt) {
    throw new AppError("CONFLICT", "Giao dịch đã được sửa ở nơi khác. Hãy tải lại rồi thử lại.");
  }
  return current;
}

/** D54: khoản chi làm danh mục âm ⇒ kèm gợi ý bù vào kết quả (lỗi thì bỏ qua, không chặn việc ghi). */
async function overspendAfter(
  db: Awaited<ReturnType<typeof getDb>>,
  today: LocalDate,
  d: { type: string; date: LocalDate; splits?: readonly { categoryId: string | null }[] },
): Promise<OverspendPromptVM | null> {
  if (d.type !== "expense" || !d.splits) return null;
  const ids = d.splits.map((sp) => sp.categoryId).filter((x): x is string => x !== null);
  try {
    return await overspendPrompt(db, today, d.date, ids);
  } catch (error) {
    console.error("[overspend] prompt failed", error instanceof Error ? error.message : error);
    return null;
  }
}

function withExtras(
  result: TransactionResult,
  autoActions: AdvisorActionVM[],
  overspend: OverspendPromptVM | null,
): TransactionResult {
  return {
    ...result,
    ...(autoActions.length > 0 ? { autoActions } : {}),
    ...(overspend ? { overspend } : {}),
  };
}

/**
 * Tạo thu/chi/hoàn/điều chỉnh (+ dòng tách, ghi cùng transaction DB). Cùng `idempotencyKey`
 * → trả kết quả gốc với `replayed: true` (D5). Có `plannedItemId` → khớp luôn kế hoạch.
 */
export async function createTransaction(
  input: CreateTransactionInput,
): Promise<Result<TransactionResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createTransactionInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const today = getToday();
    const db = await getDb();
    const out = await withMoneyWriteTransaction(db, parsed.data, async (tx) => {
      const res = await transactionsRepo.createTransaction(tx, {
        type: d.type,
        date: d.date,
        amount: d.amount,
        accountId: d.accountId,
        merchant: d.type === "adjustment" ? null : (d.merchant ?? null),
        note: d.note ?? null,
        splits:
          d.type === "adjustment"
            ? []
            : d.splits.map((sp) => ({
                categoryId: sp.categoryId,
                amount: sp.amount,
                note: sp.note ?? null,
              })),
        idempotencyKey: d.idempotencyKey,
      });
      if (!res.replayed && d.type !== "adjustment" && d.plannedItemId) {
        await plannedRepo.matchPlannedItem(tx, d.plannedItemId, res.data.transaction.id);
      }
      return { res, ...(await rowResult(tx, res)) };
    });
    const autoActions = out.res.replayed
      ? []
      : await autoRebalanceAfter(db, today, {
          id: out.res.data.transaction.id,
          type: d.type,
          date: d.date,
          categoryIds: d.type === "adjustment" ? [] : d.splits.map((sp) => sp.categoryId),
        });
    const overspend = out.res.replayed ? null : await overspendAfter(db, today, d);
    revalidateFinancialPages();
    return ok(withExtras(out.result, autoActions, overspend), {
      replayed: out.res.replayed,
      warnings: out.res.replayed
        ? []
        : [...futureDateWarnings(d.date, today), ...closedPeriodWarnings(out.flagged)],
    });
  } catch (error) {
    return toErr(error);
  }
}

/** Sửa toàn bộ giao dịch (thay dòng tách). Kỳ đã chốt → cờ xem lại + cảnh báo (D6). */
export async function updateTransaction(
  input: UpdateTransactionInput,
): Promise<Result<TransactionResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateTransactionInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const today = getToday();
    const db = await getDb();
    const out = await withMoneyWriteTransaction(db, parsed.data, async (tx) => {
      const current = await currentForUpdate(tx, d.id, d.expectedUpdatedAt);
      const was = current.transaction.type;
      if (was === "transfer")
        throw new AppError("VALIDATION", "Giao dịch chuyển dùng updateTransfer");
      if ((was === "adjustment") !== (d.type === "adjustment")) {
        throw new AppError(
          "VALIDATION",
          "Không đổi được giữa điều chỉnh số dư và thu/chi: hãy xóa rồi tạo mới",
          { type: ["Không đổi được loại này"] },
        );
      }
      const res = await transactionsRepo.updateTransaction(tx, d.id, {
        type: d.type,
        date: d.date,
        amount: d.amount,
        accountId: d.accountId,
        merchant: d.type === "adjustment" ? null : (d.merchant ?? null),
        note: d.note ?? null,
        splits:
          d.type === "adjustment"
            ? []
            : d.splits.map((sp) => ({
                ...(sp.id ? { id: sp.id } : {}),
                categoryId: sp.categoryId,
                amount: sp.amount,
                note: sp.note ?? null,
              })),
        confirmDetach: d.type !== "adjustment" && d.confirmDetach === true,
      });
      return rowResult(tx, res);
    });
    const autoActions = await autoRebalanceAfter(db, today, {
      id: d.id,
      type: d.type,
      date: d.date,
      categoryIds: d.type === "adjustment" ? [] : d.splits.map((sp) => sp.categoryId),
    });
    const overspend = await overspendAfter(db, today, d);
    revalidateFinancialPages();
    return ok(withExtras(out.result, autoActions, overspend), {
      warnings: [...futureDateWarnings(d.date, today), ...closedPeriodWarnings(out.flagged)],
    });
  } catch (error) {
    return toErr(error);
  }
}

/** Chuyển nội bộ (nạp PASMO, trả thẻ…) + phí tùy chọn, ghi nguyên tử (D5). */
export async function createTransfer(
  input: CreateTransferInput,
): Promise<Result<TransactionResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createTransferInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const today = getToday();
    const db = await getDb();
    const out = await withMoneyWriteTransaction(db, parsed.data, async (tx) => {
      const res = await transactionsRepo.createTransaction(tx, {
        type: "transfer",
        date: d.date,
        amount: d.amount,
        accountId: d.fromAccountId,
        toAccountId: d.toAccountId,
        note: d.note ?? null,
        fee: d.fee
          ? {
              amount: d.fee.amount,
              categoryId: d.fee.categoryId,
              accountId: d.fee.accountId ?? null,
            }
          : null,
        idempotencyKey: d.idempotencyKey,
      });
      if (!res.replayed && d.plannedItemId) {
        await plannedRepo.matchPlannedItem(tx, d.plannedItemId, res.data.transaction.id);
      }
      return { res, ...(await rowResult(tx, res)) };
    });
    revalidateFinancialPages();
    return ok(out.result, {
      replayed: out.res.replayed,
      warnings: out.res.replayed
        ? []
        : [...futureDateWarnings(d.date, today), ...closedPeriodWarnings(out.flagged)],
    });
  } catch (error) {
    return toErr(error);
  }
}

/** Sửa chuyển nội bộ; `fee: null` bỏ phí, bỏ trống giữ phí. */
export async function updateTransfer(
  input: UpdateTransferInput,
): Promise<Result<TransactionResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateTransferInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const today = getToday();
    const db = await getDb();
    const out = await withMoneyWriteTransaction(db, parsed.data, async (tx) => {
      const current = await currentForUpdate(tx, d.id, d.expectedUpdatedAt);
      if (current.transaction.type !== "transfer") {
        throw new AppError("VALIDATION", "Chỉ dùng cho giao dịch chuyển");
      }
      const keepFee = current.fee
        ? {
            amount: current.fee.amount,
            categoryId: current.fee.splits[0]?.categoryId ?? "",
            accountId: current.fee.accountId,
          }
        : null;
      const fee =
        d.fee === undefined
          ? keepFee
          : d.fee === null
            ? null
            : {
                amount: d.fee.amount,
                categoryId: d.fee.categoryId,
                accountId: d.fee.accountId ?? null,
              };
      const res = await transactionsRepo.updateTransaction(tx, d.id, {
        type: "transfer",
        date: d.date,
        amount: d.amount,
        accountId: d.fromAccountId,
        toAccountId: d.toAccountId,
        note: d.note ?? null,
        fee,
      });
      return rowResult(tx, res);
    });
    revalidateFinancialPages();
    return ok(out.result, {
      warnings: [...futureDateWarnings(d.date, today), ...closedPeriodWarnings(out.flagged)],
    });
  } catch (error) {
    return toErr(error);
  }
}

/** Xóa mềm; xóa giao dịch chuyển thì xóa luôn phí đi kèm. */
export async function deleteTransaction(
  input: DeleteTransactionInput,
): Promise<Result<DeleteTransactionResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deleteTransactionInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const out = await withWriteTransaction(db, async (tx) => {
      const current = await transactionsRepo.getTransaction(tx, parsed.data.id, {
        includeDeleted: true,
      });
      const res = await transactionsRepo.deleteTransaction(tx, parsed.data.id);
      const row = await tx
        .select()
        .from(s.transactions)
        .where(eq(s.transactions.id, parsed.data.id))
        .get();
      return {
        res,
        feeIds: current.fee ? [current.fee.id] : [],
        deletedAt: row?.deletedAt ?? Date.now(),
        flagged: await tx
          .select()
          .from(s.budgetPeriods)
          .where(
            inArray(s.budgetPeriods.id, res.flaggedPeriodIds.length ? res.flaggedPeriodIds : [""]),
          ),
      };
    });
    revalidateFinancialPages();
    return ok(
      { id: parsed.data.id, alsoDeletedIds: out.feeIds, deletedAt: out.deletedAt },
      { replayed: out.res.replayed, warnings: closedPeriodWarnings(out.flagged) },
    );
  } catch (error) {
    return toErr(error);
  }
}
