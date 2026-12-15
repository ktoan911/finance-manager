"use server";
/**
 * D33: Tổng tiết kiệm và sổ gửi. Mỗi action: `requireOwnerForAction` trước tiên, Zod, một
 * transaction ghi có `moneyEpoch` (D23), idempotent. Chỉ ghi `savings_books`/`savings_adjustments`:
 * không giao dịch, không số dư tài khoản ("trích trong app").
 */
import { ok, type Result } from "@/contracts";
import {
  adjustSavingsInputSchema,
  closeSavingsBookInputSchema,
  deleteSavingsBookInputSchema,
  openSavingsBookInputSchema,
  type AdjustSavingsInput,
  type CloseSavingsBookInput,
  type DeleteSavingsBookInput,
  type OpenSavingsBookInput,
  type SavingsAdjustmentResult,
  type SavingsBookResult,
} from "@/contracts/savings-pool";
import { getDb } from "@/db/client";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo/executor";
import * as pool from "@/server/repo/savings-pool";

/** Mở sổ tiết kiệm: trích `amount` từ Tổng tiết kiệm (không quá số đang có). */
export async function openSavingsBook(
  input: OpenSavingsBookInput,
): Promise<Result<SavingsBookResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(openSavingsBookInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(
      await getDb(),
      parsed.data,
      async (tx, currency) => {
        const { row, replayed } = await pool.openSavingsBook(tx, parsed.data, today, currency);
        return {
          replayed,
          result: {
            book: pool.savingsBookVM(row, today),
            available: await pool.savingsAvailable(tx, today),
          },
        };
      },
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}

/** Rút sổ: giá trị sổ ngày rút (gốc + lãi sau thuế) về Tổng tiết kiệm. */
export async function closeSavingsBook(
  input: CloseSavingsBookInput,
): Promise<Result<SavingsBookResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(closeSavingsBookInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      const { row, replayed } = await pool.closeSavingsBook(
        tx,
        parsed.data.id,
        parsed.data.closeDate,
      );
      return {
        replayed,
        result: {
          book: pool.savingsBookVM(row, today),
          available: await pool.savingsAvailable(tx, today),
        },
      };
    });
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}

/** Xóa sổ nhập nhầm: như chưa từng mở, gốc về Tổng tiết kiệm. */
export async function deleteSavingsBook(
  input: DeleteSavingsBookInput,
): Promise<Result<SavingsBookResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deleteSavingsBookInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const result = await withWriteTransaction(await getDb(), async (tx) => {
      const row = await pool.deleteSavingsBook(tx, parsed.data.id);
      return {
        book: pool.savingsBookVM(row, today),
        available: await pool.savingsAvailable(tx, today),
      };
    });
    revalidateFinancialPages();
    return ok(result);
  } catch (error) {
    return toErr(error);
  }
}

/** Điều chỉnh tay Tổng tiết kiệm: thêm tiền có sẵn (+) hoặc lấy ra dùng (−, không quá số có). */
export async function adjustSavings(
  input: AdjustSavingsInput,
): Promise<Result<SavingsAdjustmentResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(adjustSavingsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(
      await getDb(),
      parsed.data,
      async (tx, currency) => {
        const { row, replayed } = await pool.adjustSavings(tx, parsed.data, today, currency);
        return {
          replayed,
          result: {
            adjustment: pool.savingsAdjustmentVM(row),
            available: await pool.savingsAvailable(tx, today),
          },
        };
      },
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}
