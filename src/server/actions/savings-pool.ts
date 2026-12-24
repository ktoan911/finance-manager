"use server";
/**
 * D33: Tổng tiết kiệm và sổ gửi. Mỗi action: `requireOwnerForAction` trước tiên, Zod, một
 * transaction ghi có `moneyEpoch` (D23), idempotent. Chỉ ghi `savings_books`/`savings_adjustments`:
 * không giao dịch, không số dư tài khoản ("trích trong app").
 */
import { ok, type Result } from "@/contracts";
import {
  adjustSavingsInputSchema,
  linkSavingsAdjustmentInputSchema,
  closeSavingsBookInputSchema,
  emergencyWithdrawInputSchema,
  type EmergencyWithdrawInput,
  type EmergencyWithdrawResult,
  deleteSavingsBookInputSchema,
  openSavingsBookInputSchema,
  type AdjustSavingsInput,
  type LinkSavingsAdjustmentInput,
  type CloseSavingsBookInput,
  type DeleteSavingsBookInput,
  type OpenSavingsBookInput,
  type SavingsAdjustmentResult,
  type SavingsBookResult,
  previewSavingsEffectInputSchema,
  type PreviewSavingsEffectInput,
  type SavingsEffectVM,
  renewSavingsBookInputSchema,
  type RenewSavingsBookInput,
  setSavingsBookTermsInputSchema,
  type SetSavingsBookTermsInput,
  type SavingsBookVM,
} from "@/contracts/savings-pool";
import { getDb } from "@/db/client";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo/executor";
import * as pool from "@/server/repo/savings-pool";
import { renewSavingsBook as renewBook } from "@/server/repo/book-maturity";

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
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      const { row, replayed } = await pool.openSavingsBook(tx, parsed.data);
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

/** D44: bổ sung (+) hoặc lấy ra (−, không quá số có) Tiết kiệm tự do qua một tài khoản. */
export async function adjustSavings(
  input: AdjustSavingsInput,
): Promise<Result<SavingsAdjustmentResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(adjustSavingsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx, currency) =>
      // D53: lấy ra lấn vào quỹ khẩn cấp (20 %) thì phải có lý do.
      pool.withReserveGuard(
        tx,
        today,
        currency,
        parsed.data.emergencyReason,
        "Lấy ra từ Tiết kiệm tự do",
        async () => {
          const { row, replayed } = await pool.adjustSavings(tx, parsed.data, today, currency);
          return {
            replayed,
            result: {
              adjustment: pool.savingsAdjustmentVM(row),
              available: await pool.savingsAvailable(tx, today),
            },
          };
        },
      ),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}

/**
 * D46: ghi một khoản bổ sung cũ (trước D44, chưa gắn tài khoản) vào tài khoản đã chọn, để số đó lại
 * được tính vào Tiết kiệm tự do.
 */
export async function linkSavingsAdjustment(
  input: LinkSavingsAdjustmentInput,
): Promise<Result<SavingsAdjustmentResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(linkSavingsAdjustmentInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(
      await getDb(),
      parsed.data,
      async (tx, currency) => {
        const { row, replayed } = await pool.linkSavingsAdjustment(
          tx,
          parsed.data,
          today,
          currency,
        );
        return {
          replayed,
          result: {
            adjustment: pool.savingsAdjustmentVM(row, true),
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

/**
 * D35: rút khẩn cấp từ Tổng tiết kiệm, bắt buộc nêu lý do. Tiền vào hạn mức một danh mục chi của kỳ
 * này (mặc định "Khẩn cấp"), không vượt Tổng đang có.
 */
export async function emergencyWithdraw(
  input: EmergencyWithdrawInput,
): Promise<Result<EmergencyWithdrawResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(emergencyWithdrawInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(
      await getDb(),
      parsed.data,
      async (tx, currency) => {
        // D53: rút khẩn cấp đã có lý do; lấn vào quỹ khẩn cấp thì ghi nhật ký với lý do đó.
        const { movementId, replayed } = await pool.withReserveGuard(
          tx,
          today,
          currency,
          parsed.data.emergencyReason ?? parsed.data.reason,
          "Rút khẩn cấp",
          () => pool.emergencyWithdraw(tx, parsed.data, today, currency),
        );
        return {
          replayed,
          result: {
            withdrawal: await pool.emergencyWithdrawalVM(tx, movementId),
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

/**
 * D39: xem trước Tiết kiệm tự do khi đổi hạn mức một danh mục (hộp thoại sửa hạn mức cơ bản /
 * điều chỉnh). Chỉ đọc.
 */
export async function previewSavingsEffect(
  input: PreviewSavingsEffectInput,
): Promise<Result<SavingsEffectVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(previewSavingsEffectInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    return ok(await pool.savingsEffectOfLimitChange(await getDb(), getToday(), parsed.data));
  } catch (error) {
    return toErr(error);
  }
}

/** D53: nhập kỳ hạn + lãi suất rút trước hạn của sổ (để tính lãi mất khi rút sớm). */
export async function setSavingsBookTerms(
  input: SetSavingsBookTermsInput,
): Promise<Result<{ book: SavingsBookVM }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(setSavingsBookTermsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const row = await withWriteTransaction(await getDb(), (tx) =>
      pool.setSavingsBookTerms(tx, parsed.data),
    );
    revalidateFinancialPages();
    return ok({ book: pool.savingsBookVM(row, getToday()) });
  } catch (error) {
    return toErr(error);
  }
}

/** D55: tái tục sổ đã đáo hạn: rút đúng ngày đáo hạn rồi mở sổ mới cùng kỳ hạn, gốc = số nhận. */
export async function renewSavingsBook(
  input: RenewSavingsBookInput,
): Promise<Result<{ newId: string; principal: number; maturityDate: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(renewSavingsBookInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const res = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      renewBook(tx, parsed.data, today),
    );
    if (!res.replayed) revalidateFinancialPages();
    return ok(
      { newId: res.newId, principal: res.principal, maturityDate: res.maturityDate },
      { replayed: res.replayed },
    );
  } catch (error) {
    return toErr(error);
  }
}
