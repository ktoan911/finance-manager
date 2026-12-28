/**
 * Cho vay / đang nợ (D27) — hàm thuần, tiền số nguyên (D3), không IO.
 *
 * - Số còn lại suy từ sổ cái của tài khoản vay: `principal` = số dư đầu + Σ lần đưa/nhận tiền vay,
 *   `repaid` = Σ lần trả (chuyển nội bộ), `writtenOff` = Σ xóa nợ/được miễn (chi/thu ghi thẳng trên
 *   tài khoản vay), `outstanding = max(0, principal − repaid − writtenOff)`.
 * - Lần đến hạn tính khi đọc (D19): hạn một lần = cả số còn lại vào `dueDate`; trả góp = lần k đến
 *   hạn ngày `addMonths(firstDueDate, k × intervalMonths)`, số lũy kế phải trả tới lần k là
 *   `min((k+1) × amount, principal)`. Phần đã trả lấp các lần sớm nhất trước (trả trước hạn làm
 *   giảm lần kế), nên không bao giờ tính trùng với giao dịch đã ghi.
 */
import { addMonths, parseLocalDate, type LocalDate } from "../dates";
import { yen, type Yen } from "../money";

export type LoanDirection = "lent" | "borrowed";

export interface LoanInstallmentTerms {
  amount: number;
  firstDueDate: LocalDate;
  intervalMonths: number;
}

export interface LoanTerms {
  principal: number;
  repaid: number;
  dueDate: LocalDate | null;
  installment: LoanInstallmentTerms | null;
}

export interface LoanDue {
  date: LocalDate;
  amount: Yen;
  /** 1-based; null với hạn trả một lần. */
  installmentNo: number | null;
  overdue: boolean;
}

export const MAX_LOAN_DUES = 600;

/** Số còn lại (≥ 0). */
export function loanOutstanding(terms: Pick<LoanTerms, "principal" | "repaid">): Yen {
  return yen(Math.max(0, terms.principal - terms.repaid));
}

/**
 * Các lần đến hạn còn phải trả có ngày < `endExclusive` (quá hạn luôn gồm), sắp theo ngày,
 * tối đa `maxCount` lần.
 */
export function loanDues(
  terms: LoanTerms,
  opts: { today: LocalDate; endExclusive: LocalDate; maxCount?: number },
): LoanDue[] {
  const outstanding = loanOutstanding(terms);
  if (outstanding <= 0) return [];
  const max = Math.min(opts.maxCount ?? MAX_LOAN_DUES, MAX_LOAN_DUES);
  if (terms.dueDate) {
    if (terms.dueDate >= opts.endExclusive || max < 1) return [];
    return [
      {
        date: terms.dueDate,
        amount: outstanding,
        installmentNo: null,
        overdue: terms.dueDate < opts.today,
      },
    ];
  }
  const inst = terms.installment;
  if (!inst || inst.amount <= 0) return [];
  const step = Math.max(1, Math.trunc(inst.intervalMonths));
  const principal = terms.principal;
  const repaid = Math.max(0, terms.repaid);
  const out: LoanDue[] = [];
  const first = parseLocalDate(inst.firstDueDate);
  const end = parseLocalDate(opts.endExclusive);
  const monthsToEnd = end.year * 12 + end.month - (first.year * 12 + first.month);
  // Lần k đã trả đủ khi (k+1)·amount ≤ repaid ⇒ bắt đầu từ lần chưa trả đủ đầu tiên.
  let k = Math.floor(repaid / inst.amount);
  while (out.length < max) {
    const prevCum = Math.min(k * inst.amount, principal);
    if (prevCum >= principal || k * step > monthsToEnd) break;
    const date = addMonths(inst.firstDueDate, k * step);
    if (date >= opts.endExclusive) break;
    const cum = Math.min((k + 1) * inst.amount, principal);
    const amount = cum - Math.max(repaid, prevCum);
    if (amount > 0) {
      out.push({ date, amount: yen(amount), installmentNo: k + 1, overdue: date < opts.today });
    }
    k++;
  }
  return out;
}

/** Một giao dịch chạm tài khoản vay (đã lọc bỏ giao dịch đã xóa). */
export interface LoanLedgerTx {
  id: string;
  type: "income" | "expense" | "transfer" | "refund" | "adjustment";
  date: LocalDate;
  amount: number;
  accountId: string;
  toAccountId: string | null;
  note: string | null;
}

export interface LoanLedgerEntry {
  transactionId: string | null;
  date: LocalDate;
  /** `write_off`: chi/thu ghi thẳng trên tài khoản vay (xóa nợ khó đòi / được miễn nợ). */
  kind: "opening" | "disbursement" | "repayment" | "write_off";
  amount: Yen;
  /** Tài khoản bên kia (null với số dư đầu / xóa nợ / lần trả tiền ngoài app). */
  counterAccountId: string | null;
  note: string | null;
}

export interface LoanLedger {
  principal: Yen;
  repaid: Yen;
  /** Phần của `repaid` không đi qua tài khoản nào trong app (điều chỉnh trên tài khoản vay, D62). */
  repaidOutside: Yen;
  /** Σ đã xóa nợ (cho vay không đòi được) hoặc được miễn (đang nợ). */
  writtenOff: Yen;
  outstanding: Yen;
  /** Ngày giao dịch cuối khi số còn lại = 0 (null nếu còn mở). */
  settledOn: LocalDate | null;
  entries: LoanLedgerEntry[];
}

/**
 * Tổng hợp sổ cái tài khoản vay. `direction = lent` (tài khoản `loan_receivable`, số dư dương =
 * người khác nợ tôi) hoặc `borrowed` (`loan_payable`, số dư âm = tôi nợ).
 * Chuyển vào tài khoản cho vay / ra khỏi tài khoản nợ = đưa hoặc nhận tiền vay; chiều ngược = trả.
 */
export function summarizeLoanLedger(input: {
  direction: LoanDirection;
  accountId: string;
  openingBalance: number;
  openingDate: LocalDate;
  transactions: readonly LoanLedgerTx[];
}): LoanLedger {
  const sign = input.direction === "lent" ? 1 : -1;
  const entries: LoanLedgerEntry[] = [];
  let principal = 0;
  let repaid = 0;
  let repaidOutside = 0;
  let writtenOff = 0;
  const opening = sign * input.openingBalance;
  if (opening !== 0) {
    if (opening > 0) principal += opening;
    else repaid += -opening;
    entries.push({
      transactionId: null,
      date: input.openingDate,
      kind: opening > 0 ? "opening" : "repayment",
      amount: yen(Math.abs(opening)),
      counterAccountId: null,
      note: null,
    });
  }
  const sorted = [...input.transactions].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
  for (const tx of sorted) {
    let effect = 0; // tác động lên số dư tài khoản vay
    let counter: string | null = null;
    if (tx.type === "transfer") {
      if (tx.toAccountId === input.accountId) {
        effect = tx.amount;
        counter = tx.accountId;
      } else if (tx.accountId === input.accountId) {
        effect = -tx.amount;
        counter = tx.toAccountId;
      }
    } else if (tx.accountId === input.accountId) {
      effect = tx.type === "expense" ? -tx.amount : tx.amount;
    }
    if (effect === 0) continue;
    const signed = sign * effect;
    // Chi/thu ghi thẳng trên tài khoản vay làm giảm số còn lại = xóa nợ / được miễn nợ (D27).
    // Điều chỉnh làm giảm số còn lại = lần trả bằng tiền ngoài app (D62).
    const writeOff = tx.type !== "transfer" && tx.type !== "adjustment" && signed < 0;
    if (signed > 0) principal += signed;
    else if (writeOff) writtenOff += -signed;
    else {
      repaid += -signed;
      if (tx.type === "adjustment") repaidOutside += -signed;
    }
    entries.push({
      transactionId: tx.id,
      date: tx.date,
      kind: signed > 0 ? "disbursement" : writeOff ? "write_off" : "repayment",
      amount: yen(Math.abs(signed)),
      counterAccountId: counter,
      note: tx.note,
    });
  }
  const outstanding = loanOutstanding({ principal, repaid: repaid + writtenOff });
  const last = entries[entries.length - 1];
  return {
    principal: yen(principal),
    repaid: yen(repaid),
    repaidOutside: yen(repaidOutside),
    writtenOff: yen(writtenOff),
    outstanding,
    settledOn: outstanding === 0 && last ? last.date : null,
    entries,
  };
}
