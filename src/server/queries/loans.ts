import "server-only";
/** Đọc vay & nợ (D27). Query không ghi DB; mọi số tính khi đọc. */
import { AppError } from "@/contracts";
import {
  loanRangeQuerySchema,
  type LoanDetailVM,
  type LoanRemindersVM,
  type LoanRepaymentsDueVM,
  type LoansVM,
} from "@/contracts/loans";
import type { LoanCounterpartyGroupVM } from "@/contracts/loans";
import { idSchema } from "@/contracts/primitives";
import { getDb } from "@/db/client";
import type { LocalDate } from "@/domain/dates";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import {
  buildLoanDetailVM,
  buildLoanRemindersVM,
  buildLoansVM,
  loadLoanRepaymentsDue,
  loansByPerson,
} from "@/server/repo/loans";

/** Trang Vay & nợ: tổng "Người khác nợ tôi"/"Tôi đang nợ", danh sách, theo người, sắp đến hạn. */
export async function getLoans(): Promise<LoansVM> {
  await requireOwner();
  return buildLoansVM(await getDb(), getToday());
}

/** Chi tiết một khoản + lịch sử trả + các lần đến hạn còn lại; null khi không có. */
export async function getLoan(params: { id: string }): Promise<LoanDetailVM | null> {
  await requireOwner();
  const id = idSchema.safeParse(params.id);
  if (!id.success) return null;
  return buildLoanDetailVM(await getDb(), id.data, getToday());
}

/** Nhắc trang chủ: quá hạn + đến hạn trong 7 ngày tới. */
export async function getLoanReminders(): Promise<LoanRemindersVM> {
  await requireOwner();
  return buildLoanRemindersVM(await getDb(), getToday());
}

/** Vay/nợ đang mở gộp theo người hoặc tổ chức (trang Người). */
export async function getLoansByCounterparty(): Promise<LoanCounterpartyGroupVM[]> {
  await requireOwner();
  return loansByPerson(await getDb(), getToday());
}

/** Khoản trả nợ đến hạn trong kỳ (xô 20 % của bộ tính 50/30/20). */
export async function getLoanRepaymentsDue(params: {
  start: LocalDate | string;
  endExclusive: LocalDate | string;
}): Promise<LoanRepaymentsDueVM> {
  await requireOwner();
  const parsed = loanRangeQuerySchema.safeParse(params);
  if (!parsed.success) throw new AppError("VALIDATION", "Khoảng ngày không hợp lệ");
  return loadLoanRepaymentsDue(await getDb(), parsed.data, getToday());
}
