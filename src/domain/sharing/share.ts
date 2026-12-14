/**
 * Chi hộ / chia tiền / hoàn tiền / khoản nhận lại cho MỘT giao dịch chi gốc.
 *
 * Hai thước đo phải khớp nhau (bất biến, có test):
 *   walletMovement + myShareNet + Σ outstanding = 0
 * trong đó
 *   walletMovement = −total + Σ hoàn + Σ nhận lại       (biến động tiền trong ví)
 *   myShareNet     = phần của mình − hoàn thuộc phần mình (phần tôi thực sự chịu)
 *   outstanding_i  = phần của người i sau hoàn − đã nhận  (dương = còn cần nhận; âm = cần trả lại)
 * Ví dụ: chi ¥6.000, phần mình ¥3.000, A nợ ¥2.000, B nợ ¥1.000, đã nhận ¥2.000 →
 * wallet −¥4.000, phần mình ¥3.000, còn cần nhận ¥1.000.
 */
import {
  allocateByWeights,
  formatMoney,
  splitEvenly,
  yen,
  type Currency,
  type Yen,
} from "../money";

export interface SharedPerson {
  id: string;
  name: string;
  /** Phần người này phải trả (gốc), ≥ 0. */
  owed: number;
}

export interface RefundAllocation {
  /** Phần hoàn thuộc phần của mình. */
  me: number;
  /** Phần hoàn thuộc phần của từng người, theo id. Người vắng mặt = 0. */
  byPerson: Readonly<Record<string, number>>;
}

export interface SharedRefund {
  id: string;
  /** Số tiền hoàn về ví (> 0). */
  amount: number;
  /**
   * Cách quy phần hoàn. Bỏ trống = quy theo tỷ lệ **phần còn lại** của mỗi bên, phần dư dồn vào bên cuối
   * (thứ tự: mình, rồi từng người) và không bao giờ vượt phần còn lại của bên đó.
   */
  allocation?: RefundAllocation;
}

export interface ReceiptLink {
  id: string;
  /** Giao dịch thu (khoản nhận lại) mà liên kết dựa vào. */
  receiptTransactionId?: string | null;
  personId: string;
  amount: number;
}

export interface SharedExpenseInput {
  transactionId: string;
  /** Số tiền của giao dịch chi gốc (phần được chia), > 0. */
  total: number;
  /** Phần của mình, ≥ 0 (chi hộ toàn bộ thì 0). */
  myShare: number;
  people: readonly SharedPerson[];
  refunds?: readonly SharedRefund[];
  receipts?: readonly ReceiptLink[];
  /** Đơn vị sổ cho thông điệp (D18, #3/D28); mặc định JPY. */
  currency?: Currency;
}

export type SharingIssueCode =
  | "invalid_amount"
  | "share_sum_mismatch"
  | "duplicate_person"
  | "unknown_person"
  | "refund_exceeds_refundable"
  | "refund_allocation_mismatch"
  | "refund_allocation_exceeds_share"
  | "receipt_exceeds_receivable";

export interface SharingIssue {
  code: SharingIssueCode;
  message: string;
  /** Số lệch/mức tối đa để hiện cùng thông điệp. */
  amount?: number;
  refId?: string;
}

export type PersonStatus = "unpaid" | "partial" | "settled" | "overpaid";

export interface PersonResult {
  id: string;
  name: string;
  owedGross: Yen;
  refundReduction: Yen;
  owedNet: Yen;
  received: Yen;
  /** owedNet − received: có thể âm (người đó đã trả dư, cần trả lại). */
  outstanding: Yen;
  stillToReceive: Yen;
  toReturn: Yen;
  status: PersonStatus;
}

export interface RefundAllocationResult {
  refundId: string;
  amount: Yen;
  me: Yen;
  byPerson: Record<string, Yen>;
}

export interface SharedExpenseResult {
  transactionId: string;
  total: Yen;
  refundedTotal: Yen;
  /** Còn có thể hoàn = total − đã hoàn. */
  refundable: Yen;
  myShareGross: Yen;
  myRefund: Yen;
  /** "Phần tôi thực sự chịu". */
  myShareNet: Yen;
  people: PersonResult[];
  receivedTotal: Yen;
  /** Σ outstanding (có dấu). */
  outstandingTotal: Yen;
  /** "Biến động trong ví" của bộ giao dịch (chi âm, hoàn và nhận lại dương). */
  walletMovement: Yen;
  refundAllocations: RefundAllocationResult[];
}

export type SharedExpenseOutcome =
  { ok: true; result: SharedExpenseResult } | { ok: false; issues: SharingIssue[] };

const isInt = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n);

/**
 * Chia `amount` theo trọng số `remaining` nhưng không bên nào vượt `remaining` của chính nó.
 * Phần dư làm tròn dồn vào bên cuối; nếu bên đó vượt trần thì đẩy phần thừa lên bên còn chỗ gần nhất.
 */
function allocateWithCaps(amount: number, remaining: readonly number[]): number[] {
  const alloc = allocateByWeights(yen(amount), remaining).map(Number);
  let excess = 0;
  for (let i = remaining.length - 1; i >= 0; i--) {
    const cap = remaining[i] as number;
    if ((alloc[i] as number) > cap) {
      excess += (alloc[i] as number) - cap;
      alloc[i] = cap;
    }
  }
  for (let i = 0; i < alloc.length && excess > 0; i++) {
    const room = (remaining[i] as number) - (alloc[i] as number);
    const take = Math.min(room, excess);
    alloc[i] = (alloc[i] as number) + take;
    excess -= take;
  }
  return alloc;
}

export function computeSharedExpense(input: SharedExpenseInput): SharedExpenseOutcome {
  const issues: SharingIssue[] = [];
  const bad = (code: SharingIssueCode, message: string, extra: Partial<SharingIssue> = {}) =>
    issues.push({ code, message, ...extra });
  const money = (v: number) => formatMoney(v, input.currency ?? "JPY");

  if (!isInt(input.total) || input.total <= 0 || !isInt(input.myShare) || input.myShare < 0) {
    bad("invalid_amount", "Nhập số nguyên hợp lệ cho tổng tiền và phần của bạn.");
  }
  const ids = new Set<string>();
  for (const p of input.people) {
    if (!isInt(p.owed) || p.owed < 0)
      bad("invalid_amount", `Phần của ${p.name} phải là số nguyên không âm.`, { refId: p.id });
    if (ids.has(p.id)) bad("duplicate_person", `${p.name} xuất hiện nhiều lần.`, { refId: p.id });
    ids.add(p.id);
  }
  for (const r of input.refunds ?? []) {
    if (!isInt(r.amount) || r.amount <= 0)
      bad("invalid_amount", "Số tiền hoàn phải là số nguyên lớn hơn 0.", { refId: r.id });
  }
  for (const l of input.receipts ?? []) {
    if (!isInt(l.amount) || l.amount <= 0)
      bad("invalid_amount", "Số tiền nhận lại phải là số nguyên lớn hơn 0.", { refId: l.id });
    if (!ids.has(l.personId))
      bad("unknown_person", "Khoản nhận lại gắn với người không có trong phần chia.", {
        refId: l.id,
      });
  }
  if (issues.length > 0) return { ok: false, issues };

  const sharesSum = input.myShare + input.people.reduce((a, p) => a + p.owed, 0);
  if (sharesSum !== input.total) {
    bad(
      "share_sum_mismatch",
      `Tổng các phần phải bằng ${money(input.total)}. Đang lệch ${money(input.total - sharesSum)}.`,
      {
        amount: input.total - sharesSum,
      },
    );
    return { ok: false, issues };
  }

  // Hoàn tiền, lần lượt, trên phần còn lại của mỗi bên: [mình, ...người].
  const remaining = [input.myShare, ...input.people.map((p) => p.owed)];
  const reduction = remaining.map(() => 0);
  const refundAllocations: RefundAllocationResult[] = [];
  let refundedTotal = 0;
  for (const r of input.refunds ?? []) {
    const left = input.total - refundedTotal;
    if (r.amount > left) {
      bad("refund_exceeds_refundable", `Dòng này còn có thể hoàn ${money(left)}.`, {
        amount: left,
        refId: r.id,
      });
      continue;
    }
    let parts: number[];
    if (r.allocation) {
      const a = r.allocation;
      parts = [a.me, ...input.people.map((p) => a.byPerson[p.id] ?? 0)];
      const unknown = Object.keys(a.byPerson).filter((k) => !ids.has(k));
      if (unknown.length > 0) {
        bad("unknown_person", "Phần hoàn gắn với người không có trong phần chia.", { refId: r.id });
        continue;
      }
      if (parts.some((x) => !isInt(x) || x < 0) || parts.reduce((s, x) => s + x, 0) !== r.amount) {
        bad("refund_allocation_mismatch", `Tổng các phần phải bằng ${money(r.amount)}.`, {
          amount: r.amount,
          refId: r.id,
        });
        continue;
      }
      if (parts.some((x, i) => x > (remaining[i] as number) - (reduction[i] as number))) {
        bad("refund_allocation_exceeds_share", "Phần hoàn vượt phần còn lại của một bên.", {
          refId: r.id,
        });
        continue;
      }
    } else {
      parts = allocateWithCaps(
        r.amount,
        remaining.map((x, i) => x - (reduction[i] as number)),
      );
    }
    parts.forEach((x, i) => (reduction[i] = (reduction[i] as number) + x));
    refundedTotal += r.amount;
    refundAllocations.push({
      refundId: r.id,
      amount: yen(r.amount),
      me: yen(parts[0] as number),
      byPerson: Object.fromEntries(input.people.map((p, i) => [p.id, yen(parts[i + 1] as number)])),
    });
  }

  const receivedBy = new Map<string, number>();
  for (const l of input.receipts ?? [])
    receivedBy.set(l.personId, (receivedBy.get(l.personId) ?? 0) + l.amount);

  const people: PersonResult[] = input.people.map((p, i) => {
    const red = reduction[i + 1] as number;
    const net = p.owed - red;
    const received = receivedBy.get(p.id) ?? 0;
    const outstanding = net - received;
    const status: PersonStatus =
      outstanding < 0
        ? "overpaid"
        : outstanding === 0
          ? "settled"
          : received > 0
            ? "partial"
            : "unpaid";
    return {
      id: p.id,
      name: p.name,
      owedGross: yen(p.owed),
      refundReduction: yen(red),
      owedNet: yen(net),
      received: yen(received),
      outstanding: yen(outstanding),
      stillToReceive: yen(Math.max(0, outstanding)),
      toReturn: yen(Math.max(0, -outstanding)),
      status: net === 0 && received === 0 ? "settled" : status,
    };
  });
  if (issues.length > 0) return { ok: false, issues };

  const receivedTotal = people.reduce((a, p) => a + p.received, 0);
  const myRefund = reduction[0] as number;
  const myShareNet = input.myShare - myRefund;
  const outstandingTotal = people.reduce((a, p) => a + p.outstanding, 0);
  const walletMovement = -input.total + refundedTotal + receivedTotal;
  return {
    ok: true,
    result: {
      transactionId: input.transactionId,
      total: yen(input.total),
      refundedTotal: yen(refundedTotal),
      refundable: yen(input.total - refundedTotal),
      myShareGross: yen(input.myShare),
      myRefund: yen(myRefund),
      myShareNet: yen(myShareNet),
      people,
      receivedTotal: yen(receivedTotal),
      outstandingTotal: yen(outstandingTotal),
      walletMovement: yen(walletMovement),
      refundAllocations,
    },
  };
}

/** Bất biến hai thước đo (dùng trong test và assert phía backend). */
export function sharingInvariantHolds(r: SharedExpenseResult): boolean {
  return r.walletMovement + r.myShareNet + r.outstandingTotal === 0;
}

// ---------------------------------------------------------------------------
// Chia tiền
// ---------------------------------------------------------------------------

export interface SplitParty {
  id: string;
  /** Chỉ dùng với `mode: "amount"`. */
  amount?: number;
}

export interface SplitPlan {
  ok: true;
  shares: { id: string; amount: Yen }[];
  /** Phần dư làm tròn dồn vào bên cuối (D3); 0 nếu chia hết. */
  remainder: Yen;
  remainderTo: string | null;
}

export type SplitOutcome = SplitPlan | { ok: false; issues: SharingIssue[] };

/**
 * `equal`: chia đều theo thứ tự `parties` (mình thường đứng đầu); phần dư vào bên cuối, cho sửa tay trước khi xác nhận.
 * `amount`: dùng số tiền nhập, tổng phải bằng `total`.
 */
export function planSplit(
  total: number,
  parties: readonly SplitParty[],
  mode: "equal" | "amount",
  currency: Currency = "JPY",
): SplitOutcome {
  if (!isInt(total) || total <= 0 || parties.length === 0) {
    return {
      ok: false,
      issues: [
        {
          code: "invalid_amount",
          message: "Nhập tổng tiền là số nguyên lớn hơn 0 và ít nhất một bên.",
        },
      ],
    };
  }
  if (mode === "equal") {
    const t = yen(total);
    const amounts = splitEvenly(t, parties.length);
    const base = Math.floor(total / parties.length);
    const last = amounts[amounts.length - 1] as number;
    return {
      ok: true,
      shares: parties.map((p, i) => ({ id: p.id, amount: amounts[i] as Yen })),
      remainder: yen(last - base),
      remainderTo: last - base > 0 ? (parties[parties.length - 1] as SplitParty).id : null,
    };
  }
  const amounts = parties.map((p) => p.amount);
  if (amounts.some((a) => !isInt(a) || a < 0)) {
    return {
      ok: false,
      issues: [{ code: "invalid_amount", message: "Nhập số nguyên không âm cho từng bên." }],
    };
  }
  const sum = (amounts as number[]).reduce((a, b) => a + b, 0);
  if (sum !== total) {
    return {
      ok: false,
      issues: [
        {
          code: "share_sum_mismatch",
          message: `Tổng các phần phải bằng ${formatMoney(total, currency)}. Đang lệch ${formatMoney(total - sum, currency)}.`,
          amount: total - sum,
        },
      ],
    };
  }
  return {
    ok: true,
    shares: parties.map((p, i) => ({ id: p.id, amount: yen(amounts[i] as number) })),
    remainder: yen(0),
    remainderTo: null,
  };
}

// ---------------------------------------------------------------------------
// Khoản nhận lại dùng chung nhiều liên kết
// ---------------------------------------------------------------------------

export interface ReceiptTransaction {
  id: string;
  /** Số tiền khoản thu. */
  amount: number;
}

/** Một khoản thu không được liên kết vượt số tiền nhận được ("Số liên kết vượt số tiền nhận được"). */
export function validateReceiptLinks(
  receipts: readonly ReceiptTransaction[],
  links: readonly ReceiptLink[],
): SharingIssue[] {
  const used = new Map<string, number>();
  for (const l of links) {
    if (!l.receiptTransactionId) continue;
    used.set(l.receiptTransactionId, (used.get(l.receiptTransactionId) ?? 0) + l.amount);
  }
  const issues: SharingIssue[] = [];
  for (const r of receipts) {
    const u = used.get(r.id) ?? 0;
    if (u > r.amount) {
      issues.push({
        code: "receipt_exceeds_receivable",
        message: "Số liên kết vượt số tiền nhận được.",
        amount: u - r.amount,
        refId: r.id,
      });
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Tổng hợp nhiều giao dịch
// ---------------------------------------------------------------------------

export interface PersonTotals {
  id: string;
  name: string;
  owedNet: Yen;
  received: Yen;
  outstanding: Yen;
  stillToReceive: Yen;
  toReturn: Yen;
}

export interface SharingSummary {
  people: PersonTotals[];
  myShareNet: Yen;
  walletMovement: Yen;
  outstandingTotal: Yen;
}

/** Cộng dồn theo người trên nhiều giao dịch chia/chi hộ. Bất biến vẫn đúng ở mức tổng. */
export function summarizeSharing(results: readonly SharedExpenseResult[]): SharingSummary {
  const map = new Map<string, { name: string; owedNet: number; received: number }>();
  let my = 0;
  let wallet = 0;
  let out = 0;
  for (const r of results) {
    my += r.myShareNet;
    wallet += r.walletMovement;
    out += r.outstandingTotal;
    for (const p of r.people) {
      const cur = map.get(p.id) ?? { name: p.name, owedNet: 0, received: 0 };
      cur.owedNet += p.owedNet;
      cur.received += p.received;
      map.set(p.id, cur);
    }
  }
  return {
    people: [...map].map(([id, v]) => {
      const outstanding = v.owedNet - v.received;
      return {
        id,
        name: v.name,
        owedNet: yen(v.owedNet),
        received: yen(v.received),
        outstanding: yen(outstanding),
        stillToReceive: yen(Math.max(0, outstanding)),
        toReturn: yen(Math.max(0, -outstanding)),
      };
    }),
    myShareNet: yen(my),
    walletMovement: yen(wallet),
    outstandingTotal: yen(out),
  };
}

/** Bản đồ giao dịch → phần mình sau hoàn, đưa cho `reports.applyMyShare`. */
export function myShareByTransaction(results: readonly SharedExpenseResult[]): Map<string, number> {
  return new Map(results.map((r) => [r.transactionId, r.myShareNet]));
}
