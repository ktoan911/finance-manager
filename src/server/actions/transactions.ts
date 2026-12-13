"use server";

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
  type Warning,
} from "@/contracts";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { fixtureTransactionRowVM } from "@/fixtures";
import { parseInput, toErr } from "@/server/action-utils";
import { getStubFixture, stubId, stubTransactionRow, stubTransferRow } from "@/server/stubs";

const futureWarning = (date: string, today: string): Warning[] =>
  date > today ? [{ code: "FUTURE_DATE", message: "Ngày giao dịch ở tương lai" }] : [];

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
    // TODO(backend): insert transactions + splits trong một transaction; ON CONFLICT(idempotency_key).
    const fx = getStubFixture();
    const transaction = stubTransactionRow(fx, parsed.data, stubId("tx"));
    return ok({ transaction }, { warnings: futureWarning(parsed.data.date, fx.today) });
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
    // TODO(backend): kiểm expectedUpdatedAt → CONFLICT; cập nhật + thay splits nguyên tử.
    const fx = getStubFixture();
    const existing = fixtureTransactionRowVM(fx, parsed.data.id);
    if (!existing) throw new AppError("NOT_FOUND", "Không tìm thấy giao dịch");
    if (existing.type === "transfer") {
      throw new AppError("VALIDATION", "Giao dịch chuyển dùng updateTransfer");
    }
    return ok({ transaction: stubTransactionRow(fx, parsed.data, parsed.data.id) });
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
    // TODO(backend): insert transfer (+ fee expense có fee_of_transaction_id) trong một transaction.
    const fx = getStubFixture();
    const transaction = stubTransferRow(fx, parsed.data, stubId("tx"));
    return ok({ transaction }, { warnings: futureWarning(parsed.data.date, fx.today) });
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
    // TODO(backend): cập nhật transfer + phí nguyên tử.
    const fx = getStubFixture();
    const existing = fixtureTransactionRowVM(fx, parsed.data.id);
    if (!existing) throw new AppError("NOT_FOUND", "Không tìm thấy giao dịch");
    if (existing.type !== "transfer") {
      throw new AppError("VALIDATION", "Chỉ dùng cho giao dịch chuyển");
    }
    return ok({ transaction: stubTransferRow(fx, parsed.data, parsed.data.id) });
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
    // TODO(backend): set deleted_at (+ phí), cờ xem lại nếu kỳ đã chốt.
    const existing = fixtureTransactionRowVM(getStubFixture(), parsed.data.id);
    if (!existing) throw new AppError("NOT_FOUND", "Không tìm thấy giao dịch");
    return ok({
      id: existing.id,
      alsoDeletedIds: existing.fee ? [existing.fee.transactionId] : [],
      deletedAt: Date.now(),
    });
  } catch (error) {
    return toErr(error);
  }
}
