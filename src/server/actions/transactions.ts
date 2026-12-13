"use server";

import { eq } from "drizzle-orm";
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
} from "@/server/action-support";
import { getToday } from "@/server/clock";
import { plannedRepo, transactionsRepo, withWriteTransaction, type Executor } from "@/server/repo";
import { loadDataSet, transactionRowVM } from "@/server/repo/views";

async function rowResult(transactionId: string): Promise<TransactionResult> {
  const ds = await loadDataSet(await getDb());
  const row = ds.transactionRows.find((t) => t.id === transactionId);
  if (!row) throw new AppError("NOT_FOUND", "Không tìm thấy giao dịch");
  return { transaction: transactionRowVM(ds, row) };
}

async function flaggedPeriods(ex: Executor, ids: readonly string[]) {
  const out = [];
  for (const id of new Set(ids)) {
    const p = await ex.select().from(s.budgetPeriods).where(eq(s.budgetPeriods.id, id)).get();
    if (p) out.push(p);
  }
  return out;
}

/** Đọc giao dịch hiện có + kiểm phiên bản (optimistic concurrency → CONFLICT). */
async function currentForUpdate(ex: Executor, id: string, expectedUpdatedAt: number | undefined) {
  const current = await transactionsRepo.getTransaction(ex, id);
  if (expectedUpdatedAt !== undefined && current.transaction.updatedAt !== expectedUpdatedAt) {
    throw new AppError("CONFLICT", "Giao dịch đã được sửa ở nơi khác. Hãy tải lại rồi thử lại.");
  }
  return current;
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
    const out = await withWriteTransaction(db, async (tx) => {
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
      return { res, flagged: await flaggedPeriods(tx, res.flaggedPeriodIds) };
    });
    revalidateFinancialPages();
    return ok(await rowResult(out.res.data.transaction.id), {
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
    const flagged = await withWriteTransaction(db, async (tx) => {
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
      return flaggedPeriods(tx, res.flaggedPeriodIds);
    });
    revalidateFinancialPages();
    return ok(await rowResult(d.id), {
      warnings: [...futureDateWarnings(d.date, today), ...closedPeriodWarnings(flagged)],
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
    const out = await withWriteTransaction(db, async (tx) => {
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
      return { res, flagged: await flaggedPeriods(tx, res.flaggedPeriodIds) };
    });
    revalidateFinancialPages();
    return ok(await rowResult(out.res.data.transaction.id), {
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
    const flagged = await withWriteTransaction(db, async (tx) => {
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
      return flaggedPeriods(tx, res.flaggedPeriodIds);
    });
    revalidateFinancialPages();
    return ok(await rowResult(d.id), {
      warnings: [...futureDateWarnings(d.date, today), ...closedPeriodWarnings(flagged)],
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
        flagged: await flaggedPeriods(tx, res.flaggedPeriodIds),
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
