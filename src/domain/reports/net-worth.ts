/**
 * D55: tài sản ròng theo tháng — hàm thuần.
 *
 * Tài sản ròng = tiền trong tài khoản (tiền mặt, ngân hàng, ví; đã gồm quỹ mục tiêu, Tiết kiệm tự do,
 * ngân sách còn lại) + sổ gửi (giá trị ngày đó) + tiền cho vay chưa thu − nợ (dư nợ thẻ, khoản vay).
 * Quỹ mục tiêu nằm trong tài khoản (D44) nên không cộng thêm lần nữa.
 */
import { daysInMonth, makeLocalDate, parseLocalDate, type LocalDate } from "@/domain/dates";
import { savingsBookValue, type SavingsBookInput } from "@/domain/savings-pool";
import { balanceEffects, type LedgerTransaction } from "@/domain/transactions";

export interface NetWorthAccount {
  id: string;
  type: string;
  openingBalance: number;
  openingDate: LocalDate;
}

export interface NetWorthBook {
  book: SavingsBookInput;
  closedDate: LocalDate | null;
}

export interface NetWorthPoint {
  date: LocalDate;
  /** Tiền mặt, ngân hàng, ví (và thẻ đang dư). */
  cash: number;
  books: number;
  receivable: number;
  /** Nợ (số dương): dư nợ thẻ, khoản đang vay. */
  debt: number;
  net: number;
}

/** Cuối mỗi tháng trong `months − 1` tháng trước + hôm nay, tăng dần. */
export function netWorthDates(today: LocalDate, months = 12): LocalDate[] {
  const t = parseLocalDate(today);
  const out: LocalDate[] = [];
  for (let i = months - 1; i >= 1; i--) {
    const idx = t.year * 12 + (t.month - 1) - i;
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    out.push(makeLocalDate(y, m, daysInMonth(y, m)));
  }
  out.push(today);
  return out;
}

type LedgerLike = Pick<LedgerTransaction, "type" | "amount" | "accountId" | "toAccountId" | "date">;

export function netWorthSeries(
  accounts: readonly NetWorthAccount[],
  ledger: readonly LedgerLike[],
  books: readonly NetWorthBook[],
  dates: readonly LocalDate[],
): NetWorthPoint[] {
  const sorted = [...dates].sort();
  const txs = [...ledger].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const known = new Map(accounts.map((a) => [a.id, a]));
  const bal = new Map<string, number>(accounts.map((a) => [a.id, a.openingBalance]));
  let i = 0;
  const out: NetWorthPoint[] = [];
  for (const d of sorted) {
    while (i < txs.length && txs[i]!.date <= d) {
      for (const e of balanceEffects(txs[i] as LedgerTransaction)) {
        if (known.has(e.accountId)) bal.set(e.accountId, (bal.get(e.accountId) ?? 0) + e.amount);
      }
      i++;
    }
    let cash = 0;
    let receivable = 0;
    let debt = 0;
    for (const a of accounts) {
      if (a.openingDate > d) continue;
      const b = bal.get(a.id) ?? 0;
      if (a.type === "loan_receivable") receivable += b;
      else if (a.type === "credit_card" || a.type === "loan_payable") {
        if (b < 0) debt += -b;
        else cash += b;
      } else cash += b;
    }
    let bookSum = 0;
    for (const x of books) {
      if (x.book.openDate > d) continue;
      if (x.closedDate !== null && x.closedDate <= d) continue;
      bookSum += savingsBookValue(x.book, d).value;
    }
    out.push({
      date: d,
      cash,
      books: bookSum,
      receivable,
      debt,
      net: cash + bookSum + receivable - debt,
    });
  }
  return out;
}
