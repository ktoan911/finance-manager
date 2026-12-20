"use server";
/**
 * Vay & nợ (D27). Mỗi action: `requireOwnerForAction` trước tiên, Zod, một transaction ghi có
 * `moneyEpoch` (D23), idempotent theo `idempotencyKey`. Input phẳng, công cụ AI gọi lại được.
 */
import { eq, inArray } from "drizzle-orm";
import { ok, type Result, type Warning } from "@/contracts";
import {
  archiveLoanInputSchema,
  createLoanInputSchema,
  deleteLoanInputSchema,
  restoreLoanInputSchema,
  writeOffLoanInputSchema,
  type DeleteLoanInput,
  type RestoreLoanInput,
  type WriteOffLoanInput,
  recordLoanPaymentInputSchema,
  settleLoanInputSchema,
  updateLoanInputSchema,
  type ArchiveLoanInput,
  type CreateLoanInput,
  type LoanResult,
  type RecordLoanPaymentInput,
  type SettleLoanInput,
  type UpdateLoanInput,
} from "@/contracts/loans";
import { getDb } from "@/db/client";
import * as l from "@/db/loans-schema";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import {
  closedPeriodWarnings,
  futureDateWarnings,
  revalidateFinancialPages,
  withMoneyWriteTransaction,
} from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { withWriteTransaction, type Executor } from "@/server/repo/executor";
import * as loansRepo from "@/server/repo/loans";
import { assertSavingsAvailable, withReserveGuard } from "@/server/repo/savings-pool";
import { readSettings } from "@/server/repo/settings";

async function finish(
  ex: Executor,
  out: loansRepo.LoanWriteOutcome,
  today: LocalDate,
): Promise<{ result: LoanResult; warnings: Warning[]; replayed: boolean }> {
  const loan = await loansRepo.loanVM(ex, out.loanId, today);
  const flagged =
    out.flaggedPeriodIds.length > 0
      ? await ex
          .select({
            id: s.budgetPeriods.id,
            start: s.budgetPeriods.start,
            endExclusive: s.budgetPeriods.endExclusive,
          })
          .from(s.budgetPeriods)
          .where(inArray(s.budgetPeriods.id, out.flaggedPeriodIds))
      : [];
  return {
    result: { loan, transactionIds: out.transactionIds },
    warnings: out.replayed ? [] : closedPeriodWarnings(flagged),
    replayed: out.replayed,
  };
}

/** Tạo khoản cho vay / đang nợ, kèm chuyển nội bộ giải ngân (trừ khoản có từ trước). */
export async function createLoan(input: CreateLoanInput): Promise<Result<LoanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createLoanInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(
      await getDb(),
      parsed.data,
      async (tx, currency) => {
        // D33: tiền cho vay lấy từ Tổng tiết kiệm, không cho vượt số đang có (gửi lại thì bỏ qua).
        if (parsed.data.direction === "lent" && parsed.data.recordDisbursement) {
          const replay = await tx
            .select({ id: l.loans.id })
            .from(l.loans)
            .where(eq(l.loans.idempotencyKey, parsed.data.idempotencyKey))
            .get();
          if (!replay)
            await assertSavingsAvailable(
              tx,
              today,
              parsed.data.amount,
              currency,
              "amount",
              "cho vay",
            );
        }
        // D53: cho vay lấn vào quỹ khẩn cấp (20 % Tiết kiệm tự do) thì phải có lý do.
        const created = await withReserveGuard(
          tx,
          today,
          currency,
          parsed.data.emergencyReason,
          "Cho vay",
          () => loansRepo.createLoan(tx, parsed.data),
        );
        return finish(tx, created, today);
      },
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, {
      replayed: out.replayed,
      warnings: out.replayed
        ? []
        : [
            ...(parsed.data.recordDisbursement
              ? futureDateWarnings(parsed.data.startDate, today)
              : []),
            ...out.warnings,
          ],
    });
  } catch (error) {
    return toErr(error);
  }
}

/** Ghi nhận trả một phần (kèm lãi tùy chọn). */
export async function recordLoanPayment(
  input: RecordLoanPaymentInput,
): Promise<Result<LoanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(recordLoanPaymentInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx, currency) =>
      finish(
        tx,
        await loansRepo.recordLoanPayment(tx, { ...parsed.data, settle: false }, today, currency),
        today,
      ),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, {
      replayed: out.replayed,
      warnings: out.replayed
        ? []
        : [...futureDateWarnings(parsed.data.date, today), ...out.warnings],
    });
  } catch (error) {
    return toErr(error);
  }
}

/** Tất toán: trả đúng số còn lại (server tính). */
export async function settleLoan(input: SettleLoanInput): Promise<Result<LoanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(settleLoanInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx, currency) =>
      finish(
        tx,
        await loansRepo.recordLoanPayment(tx, { ...parsed.data, settle: true }, today, currency),
        today,
      ),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, {
      replayed: out.replayed,
      warnings: out.replayed
        ? []
        : [...futureDateWarnings(parsed.data.date, today), ...out.warnings],
    });
  } catch (error) {
    return toErr(error);
  }
}

/** Sửa tên, bên kia, tài khoản mặc định, hạn trả/lịch trả góp, ghi chú. */
export async function updateLoan(input: UpdateLoanInput): Promise<Result<LoanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateLoanInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) =>
      finish(tx, await loansRepo.updateLoan(tx, parsed.data, today), today),
    );
    revalidateFinancialPages();
    return ok(out.result);
  } catch (error) {
    return toErr(error);
  }
}

/** Lưu trữ (chỉ khi đã hết nợ) hoặc bỏ lưu trữ. */
export async function archiveLoan(input: ArchiveLoanInput): Promise<Result<LoanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(archiveLoanInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withWriteTransaction(await getDb(), async (tx) => {
      const currency = (await readSettings(tx))?.currency ?? "JPY";
      return finish(
        tx,
        await loansRepo.archiveLoan(tx, parsed.data.id, parsed.data.archived, today, currency),
        today,
      );
    });
    revalidateFinancialPages();
    return ok(out.result);
  } catch (error) {
    return toErr(error);
  }
}

/** Xóa nợ phần còn lại: cho vay không đòi được (khoản chi lỗ) / đang nợ được miễn (khoản thu). */
export async function writeOffLoan(input: WriteOffLoanInput): Promise<Result<LoanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(writeOffLoanInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) =>
      finish(tx, await loansRepo.writeOffLoan(tx, parsed.data, today), today),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, {
      replayed: out.replayed,
      warnings: out.replayed
        ? []
        : [...futureDateWarnings(parsed.data.date, today), ...out.warnings],
    });
  } catch (error) {
    return toErr(error);
  }
}

/** Xóa khoản nhập nhầm (chưa có lần trả): xóa mềm khoản + giao dịch đưa/nhận tiền vay. */
export async function deleteLoan(input: DeleteLoanInput): Promise<Result<LoanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deleteLoanInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withWriteTransaction(await getDb(), async (tx) =>
      finish(tx, await loansRepo.deleteLoan(tx, parsed.data.id, today), today),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, { replayed: out.replayed, warnings: out.warnings });
  } catch (error) {
    return toErr(error);
  }
}

/** Hoàn tác xóa khoản: khôi phục khoản và đúng các giao dịch đã xóa cùng lúc. */
export async function restoreLoan(input: RestoreLoanInput): Promise<Result<LoanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(restoreLoanInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withWriteTransaction(await getDb(), async (tx) =>
      finish(tx, await loansRepo.restoreLoan(tx, parsed.data.id, today), today),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, { replayed: out.replayed, warnings: out.warnings });
  } catch (error) {
    return toErr(error);
  }
}
