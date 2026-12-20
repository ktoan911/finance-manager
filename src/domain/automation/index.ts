/**
 * D51: phép tính thuần cho các tính năng tự động đã duyệt (C1, C4, D5, E2, E3, E4). Không đọc DB,
 * không gửi gì; server dựng dữ liệu vào rồi hiện ở Trang chủ, Dòng tiền, bản tin sáng/tối.
 */
import { addDays, diffDays, type LocalDate } from "@/domain/dates";
import type { Currency } from "@/domain/money";

// ---------------------------------------------------------------------------
// C1 · Thiếu tiền ở tài khoản bị trừ tự động
// ---------------------------------------------------------------------------

export interface DebitAccount {
  id: string;
  name: string;
  type: string;
  /** Số dư hết hôm nay. */
  balance: number;
}

export interface DebitFlow {
  /** Ngày áp dụng (khoản quá hạn = hôm nay). */
  date: LocalDate;
  accountId: string;
  /** Có dấu: âm = tiền ra. */
  amount: number;
  label: string;
}

export interface DebitWarning {
  accountId: string;
  accountName: string;
  /** Ngày đầu tiên số dư cuối ngày của tài khoản xuống dưới 0. */
  date: LocalDate;
  /** Khoản ra lớn nhất trong ngày đó (thường là khoản bị trừ). */
  dueLabel: string;
  dueAmount: number;
  /** Số dư cuối ngày đó (âm). */
  balanceAfter: number;
  /** Cần nạp thêm ít nhất bao nhiêu để không âm cả khoảng xem. */
  shortBy: number;
  daysUntil: number;
  /** Tài khoản khác đủ tiền để chuyển sang (số dư thấp nhất của nó trong khoảng ≥ shortBy). */
  suggestFrom: { accountId: string; accountName: string; spare: number } | null;
}

/** Tài khoản bị trừ tự động được: ngân hàng và ví điện tử (tiền mặt thì không). */
const DEBITABLE = new Set(["bank", "ewallet"]);

/**
 * Chạy số dư từng tài khoản qua các khoản tương lai trong `withinDays` ngày (tính cả hôm nay). Tài
 * khoản nào có ngày cuối ngày âm thì cảnh báo, kèm tài khoản khác có thể chuyển sang.
 */
export function accountDebitWarnings(input: {
  accounts: readonly DebitAccount[];
  flows: readonly DebitFlow[];
  today: LocalDate;
  withinDays?: number;
}): DebitWarning[] {
  // Khoảng xem: hôm nay → hết ngày thứ `withinDays` (tính cả hai đầu).
  const end = addDays(input.today, (input.withinDays ?? 7) + 1);
  const byAccount = new Map<string, DebitFlow[]>();
  for (const f of input.flows) {
    if (f.date >= end) continue;
    const list = byAccount.get(f.accountId) ?? [];
    list.push(f);
    byAccount.set(f.accountId, list);
  }
  const lowestOf = new Map<string, number>();
  const run = (a: DebitAccount) => {
    const flows = [...(byAccount.get(a.id) ?? [])].sort((x, y) =>
      x.date < y.date ? -1 : x.date > y.date ? 1 : 0,
    );
    let bal = a.balance;
    let lowest = bal;
    let first: { date: LocalDate; bal: number; due: DebitFlow | null } | null = null;
    let i = 0;
    while (i < flows.length) {
      const date = flows[i]!.date;
      let due: DebitFlow | null = null;
      while (i < flows.length && flows[i]!.date === date) {
        const f = flows[i]!;
        bal += f.amount;
        if (f.amount < 0 && (!due || f.amount < due.amount)) due = f;
        i++;
      }
      lowest = Math.min(lowest, bal);
      if (bal < 0 && !first) first = { date, bal, due };
    }
    lowestOf.set(a.id, lowest);
    return { first, lowest };
  };
  const results = input.accounts.map((a) => ({ a, ...run(a) }));
  const out: DebitWarning[] = [];
  for (const { a, first, lowest } of results) {
    if (!first || !DEBITABLE.has(a.type)) continue;
    const shortBy = -lowest;
    const donors = results
      .filter((r) => r.a.id !== a.id && r.a.type !== "credit_card" && r.lowest >= shortBy)
      .sort((x, y) => y.lowest - x.lowest);
    const donor = donors[0];
    out.push({
      accountId: a.id,
      accountName: a.name,
      date: first.date,
      dueLabel: first.due?.label ?? "Khoản trừ",
      dueAmount: first.due ? -first.due.amount : 0,
      balanceAfter: first.bal,
      shortBy,
      daysUntil: diffDays(input.today, first.date),
      suggestFrom: donor
        ? { accountId: donor.a.id, accountName: donor.a.name, spare: donor.lowest }
        : null,
    });
  }
  return out.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
}

// ---------------------------------------------------------------------------
// C4 · Ngày mua tốt cho khoản lớn
// ---------------------------------------------------------------------------

export interface PurchaseDateAdvice {
  /** Ngày sớm nhất mua mà số dư không xuống dưới mức an toàn; null nếu trong tầm dự báo không có. */
  earliestSafe: { date: LocalDate; lowest: number } | null;
  /** Ngày cho số dư thấp nhất cao nhất (bằng nhau thì ngày sớm hơn). */
  best: { date: LocalDate; lowest: number };
  /** Ngày đang chọn. */
  chosen: { date: LocalDate; lowest: number } | null;
  /** Mức an toàn đã dùng (dự phòng trong Cài đặt). */
  safety: number;
  /** Còn thiếu để mua an toàn ở ngày tốt nhất (0 = đủ). */
  missing: number;
}

/**
 * Với dự báo số dư cuối ngày `points` (từ hôm nay), thử mua `amount` ở từng ngày: số dư thấp nhất
 * = min(các ngày trước ngày mua, các ngày từ ngày mua − amount).
 */
export function purchaseDateAdvice(
  points: readonly { date: LocalDate; balance: number }[],
  amount: number,
  safety: number,
  chosenDate: LocalDate | null,
): PurchaseDateAdvice | null {
  if (points.length === 0) return null;
  const n = points.length;
  const prefixMin: number[] = Array.from({ length: n });
  const suffixMin: number[] = Array.from({ length: n });
  for (let i = 0; i < n; i++)
    prefixMin[i] = Math.min(i > 0 ? prefixMin[i - 1]! : Infinity, points[i]!.balance);
  for (let i = n - 1; i >= 0; i--)
    suffixMin[i] = Math.min(i < n - 1 ? suffixMin[i + 1]! : Infinity, points[i]!.balance);
  const lowestIf = (i: number) =>
    Math.min(i > 0 ? prefixMin[i - 1]! : Infinity, suffixMin[i]! - amount);
  let best = { date: points[0]!.date, lowest: lowestIf(0) };
  let earliestSafe: PurchaseDateAdvice["earliestSafe"] = null;
  let chosen: PurchaseDateAdvice["chosen"] = null;
  for (let i = 0; i < n; i++) {
    const lowest = lowestIf(i);
    const date = points[i]!.date;
    if (lowest > best.lowest) best = { date, lowest };
    if (!earliestSafe && lowest >= safety) earliestSafe = { date, lowest };
    if (date === chosenDate) chosen = { date, lowest };
  }
  return {
    earliestSafe,
    best,
    chosen,
    safety,
    missing: Math.max(0, safety - best.lowest),
  };
}

// ---------------------------------------------------------------------------
// D5 · Số tiền gửi về nhà an toàn
// ---------------------------------------------------------------------------

/**
 * Gửi an toàn = tiền khả dụng đến kỳ lương (đã trừ khoản phải trả, dự phòng, quỹ) − phần ngân
 * sách kỳ này còn phải tiêu, làm tròn xuống 1.000 (JPY) / 100.000 (VND).
 */
export function safeRemittance(input: {
  availableUntilPayday: number;
  budgetRemaining: number;
  currency: Currency;
}): number {
  const step = input.currency === "JPY" ? 1_000 : 100_000;
  const v = input.availableUntilPayday - Math.max(0, input.budgetRemaining);
  return v <= 0 ? 0 : Math.floor(v / step) * step;
}

/** Tỷ giá "đáng gửi": cao hơn trung bình 30 ngày ít nhất `minPct` %, hoặc đạt mức người dùng đặt. */
export function isGoodRate(
  fx: { latestRate: number; vsAvg30Pct: number } | null,
  alertRate: number | null,
  minPct = 1,
): boolean {
  if (!fx) return false;
  return fx.vsAvg30Pct >= minPct || (alertRate !== null && fx.latestRate >= alertRate);
}

// ---------------------------------------------------------------------------
// E2 · Đối soát nhanh mỗi tuần
// ---------------------------------------------------------------------------

export function quickCheckDue(
  lastDate: LocalDate | null,
  today: LocalDate,
  everyDays = 7,
): boolean {
  return lastDate === null || diffDays(lastDate, today) >= everyDays;
}

// ---------------------------------------------------------------------------
// E3 · Phí ATM và phí vặt
// ---------------------------------------------------------------------------

const FEE_PATTERN = /(手数料|ATM|振込料|振替料|\bfee\b|phí|commission)/i;

/** Ngưỡng "khoản nhỏ" để coi là phí theo đơn vị sổ. */
export const FEE_MAX_AMOUNT: Record<Currency, number> = { JPY: 1_100, VND: 50_000 };

export interface FeeTxn {
  date: LocalDate;
  amount: number;
  text: string;
  categoryName: string | null;
}

export function isFee(t: FeeTxn, currency: Currency): boolean {
  if (t.amount <= 0 || t.amount > FEE_MAX_AMOUNT[currency]) return false;
  return (
    FEE_PATTERN.test(t.text) || (t.categoryName !== null && /phí|手数料|fee/i.test(t.categoryName))
  );
}

export interface FeeSummary {
  month: string;
  count: number;
  total: number;
  previousTotal: number;
  previousCount: number;
}

/** Tổng phí tháng của `today` và tháng trước (theo lịch). */
export function feeSummary(
  txns: readonly FeeTxn[],
  today: LocalDate,
  currency: Currency,
): FeeSummary {
  const month = today.slice(0, 7);
  const [y, m] = month.split("-").map(Number) as [number, number];
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  const s = { month, count: 0, total: 0, previousTotal: 0, previousCount: 0 };
  for (const t of txns) {
    if (!isFee(t, currency)) continue;
    if (t.date.startsWith(month) && t.date <= today) {
      s.count++;
      s.total += t.amount;
    } else if (t.date.startsWith(prev)) {
      s.previousCount++;
      s.previousTotal += t.amount;
    }
  }
  return s;
}

// ---------------------------------------------------------------------------
// E4 · Nhắc đòi tiền chi hộ
// ---------------------------------------------------------------------------

export interface OwedItem {
  personId: string;
  personName: string;
  date: LocalDate;
  label: string;
  outstanding: number;
}

export interface DebtReminder {
  personId: string;
  personName: string;
  total: number;
  oldestDate: LocalDate;
  daysWaiting: number;
  items: { date: LocalDate; label: string; amount: number }[];
}

/** Người còn nợ có khoản cũ nhất đã quá `afterDays` ngày; lâu nhất trước. */
export function debtReminders(
  items: readonly OwedItem[],
  today: LocalDate,
  afterDays = 7,
): DebtReminder[] {
  const byPerson = new Map<string, DebtReminder>();
  for (const it of items) {
    if (it.outstanding <= 0) continue;
    const r = byPerson.get(it.personId) ?? {
      personId: it.personId,
      personName: it.personName,
      total: 0,
      oldestDate: it.date,
      daysWaiting: 0,
      items: [],
    };
    r.total += it.outstanding;
    if (it.date < r.oldestDate) r.oldestDate = it.date;
    r.items.push({ date: it.date, label: it.label, amount: it.outstanding });
    byPerson.set(it.personId, r);
  }
  return [...byPerson.values()]
    .map((r) => ({
      ...r,
      daysWaiting: diffDays(r.oldestDate, today),
      items: r.items.sort((a, b) => (a.date < b.date ? -1 : 1)),
    }))
    .filter((r) => r.daysWaiting >= afterDays)
    .sort((a, b) => b.daysWaiting - a.daysWaiting);
}

/** Tin nhắn nhắc lịch sự để chép sang LINE. */
export function debtMessage(
  r: DebtReminder,
  fmt: (n: number) => string,
  fmtDay: (d: LocalDate) => string,
): string {
  const lines = r.items
    .slice(0, 5)
    .map((i) => `- ${fmtDay(i.date)} ${i.label}: ${fmt(i.amount)}`)
    .join("\n");
  return `Chào ${r.personName}, mình gửi lại các khoản chia tiền nhé:\n${lines}\nTổng ${fmt(r.total)}. Khi nào tiện bạn chuyển giúp mình nha, cảm ơn bạn!`;
}
