import type { TransactionRowVM } from "@/contracts";
import { isLoanAccountType } from "@/contracts/enums";
import { SAVINGS_ADJUST_NOTE_IN, SAVINGS_ADJUST_NOTE_OUT } from "./savings-pool";

/**
 * D64: mọi đồng vào/ra các tài khoản tiền (tiền mặt, ngân hàng, ví, thẻ), không chỉ thu nhập và chi
 * tiêu. Bổ sung Tiết kiệm tự do là `adjustment`, vay/cho vay là `transfer` với tài khoản vay/nợ, nên
 * tổng "thu" của app không gồm chúng. Chuyển giữa các tài khoản của mình không phải vào/ra.
 * Luôn đúng: moneyIn.total − moneyOut.total = số dư các tài khoản tiền thay đổi. Hàm thuần.
 */
export interface MoneyFlowSide {
  total: number;
  byKind: { kind: MoneyFlowKind; total: number; count: number }[];
}

const isCash = (a: { type: string } | null) => a !== null && !isLoanAccountType(a.type);

/** Nhãn hiển thị của từng loại (cũng là khóa trong `byKind`). */
export const MONEY_FLOW_KINDS = {
  income: "Thu nhập",
  savingsIn: SAVINGS_ADJUST_NOTE_IN,
  adjustUp: "Điều chỉnh tăng số dư",
  loanRepaid: "Người khác trả nợ",
  borrowed: "Đi vay",
  spending: "Chi tiêu",
  savingsOut: SAVINGS_ADJUST_NOTE_OUT,
  adjustDown: "Điều chỉnh giảm số dư",
  lent: "Cho vay",
  debtPaid: "Trả nợ",
} as const;
export type MoneyFlowKind = (typeof MONEY_FLOW_KINDS)[keyof typeof MONEY_FLOW_KINDS];
const K = MONEY_FLOW_KINDS;

export interface MoneyFlowEntry {
  side: "in" | "out";
  kind: MoneyFlowKind;
  /** Dương, trừ hoàn tiền (âm ở phía ra, trừ vào Chi tiêu). */
  amount: number;
}

/** Một giao dịch là tiền vào hay ra, loại nào; null = không có tiền vào/ra (chuyển nội bộ, xóa nợ…). */
export function moneyFlowOf(t: TransactionRowVM): MoneyFlowEntry | null {
  if (t.type === "transfer") {
    if (!t.toAccount) return null;
    const from = isCash(t.account);
    const to = isCash(t.toAccount);
    if (from === to) return null;
    const loan = from ? t.toAccount : t.account;
    if (to)
      return {
        side: "in",
        kind: loan.type === "loan_receivable" ? K.loanRepaid : K.borrowed,
        amount: t.amount,
      };
    return {
      side: "out",
      kind: loan.type === "loan_receivable" ? K.lent : K.debtPaid,
      amount: t.amount,
    };
  }
  // Xóa nợ, được miễn nợ, trả nợ bằng tiền ngoài app: chỉ đổi sổ nợ, không có tiền vào/ra.
  if (!isCash(t.account)) return null;
  switch (t.type) {
    case "income":
      return { side: "in", kind: K.income, amount: t.amount };
    case "expense":
      return { side: "out", kind: K.spending, amount: t.amount };
    case "refund":
      // D5: hoàn tiền trừ vào chi, không phải thu.
      return { side: "out", kind: K.spending, amount: -t.amount };
    case "adjustment":
      if (t.amount > 0)
        return {
          side: "in",
          kind: t.note?.startsWith(SAVINGS_ADJUST_NOTE_IN) ? K.savingsIn : K.adjustUp,
          amount: t.amount,
        };
      return {
        side: "out",
        kind: t.note?.startsWith(SAVINGS_ADJUST_NOTE_OUT) ? K.savingsOut : K.adjustDown,
        amount: -t.amount,
      };
  }
}

export function moneyFlow(items: readonly TransactionRowVM[]) {
  const sides = {
    in: new Map<MoneyFlowKind, { total: number; count: number }>(),
    out: new Map<MoneyFlowKind, { total: number; count: number }>(),
  };
  /** Từng khoản vào/ra ngoài thu nhập và chi tiêu (hai loại đó đã có danh sách riêng). */
  const others: { date: string; kind: string; amount: number; account: string; note?: string }[] =
    [];
  for (const t of items) {
    const c = moneyFlowOf(t);
    if (!c) continue;
    const row = sides[c.side].get(c.kind) ?? { total: 0, count: 0 };
    row.total += c.amount;
    row.count += 1;
    sides[c.side].set(c.kind, row);
    if (c.kind !== K.income && c.kind !== K.spending) {
      const detail = t.note?.replace(c.kind, "").replace(/^:\s*/, "").slice(0, 60);
      others.push({
        date: t.date,
        kind: c.kind,
        amount: c.side === "in" ? c.amount : -c.amount,
        account: t.toAccount ? `${t.account.name} → ${t.toAccount.name}` : t.account.name,
        ...(detail ? { note: detail } : {}),
      });
    }
  }
  const side = (m: Map<MoneyFlowKind, { total: number; count: number }>): MoneyFlowSide => ({
    total: [...m.values()].reduce((n, r) => n + r.total, 0),
    byKind: [...m].map(([kind, r]) => ({ kind, ...r })).sort((a, b) => b.total - a.total),
  });
  return {
    moneyIn: side(sides.in),
    moneyOut: side(sides.out),
    others: others.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)),
  };
}
