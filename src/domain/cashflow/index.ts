/**
 * Dòng tiền và "Còn tiêu được đến kỳ lương" (D7).
 *
 * - Phạm vi thanh khoản: tài khoản `includeInCashflow` và chưa lưu trữ (thẻ tín dụng mặc định không).
 * - `currentBalance` = Σ số dư thanh khoản tính giao dịch có ngày ≤ hôm nay.
 * - Dòng tương lai trong cửa sổ `[hôm nay, ngày lương kế)`:
 *   · khoản kế hoạch `planned` trên tài khoản thanh khoản: thu chỉ tính khi `confirmed`, chi luôn tính;
 *     khoản quá hạn (ngày < hôm nay, chưa khớp) tính vào ngày hôm nay và gắn cờ `overdue`;
 *   · giao dịch thật đã ghi trước cho ngày sau hôm nay (tác động lên tài khoản thanh khoản).
 *   Khoản `matched`/`cancelled` không bao giờ vào dự báo.
 * - availableUntilPayday = currentBalance + Σ thu − Σ chi − dự phòng.
 * - Dự báo theo ngày lấy số dư CUỐI NGÀY (áp mọi dòng của ngày rồi mới ghi điểm).
 */
import type { AccountType, PlannedDirection, PlannedStatus } from "@/contracts/enums";
import { addDays, eachDayOfRange, type LocalDate } from "../dates";
import { formatMoney, yen, type Currency, type Yen } from "../money";
import { accountBalances, balanceEffects, type LedgerTransaction } from "../transactions";

export interface CashflowAccount {
  id: string;
  name: string;
  type: AccountType;
  includeInCashflow: boolean;
  archived: boolean;
  openingBalance: Yen;
  openingDate: LocalDate;
}

export interface PlannedFlow {
  id: string;
  date: LocalDate;
  direction: PlannedDirection;
  amount: Yen;
  accountId: string;
  categoryId: string | null;
  label: string;
  confirmed: boolean;
  status: PlannedStatus;
  /**
   * Nguồn của khoản (mặc định `planned` = bản ghi `planned_items`). Khoản "ảo" chưa được sinh thành
   * bản ghi: `recurring` (lần định kỳ ngoài tầm sinh, D13), `card` (còn phải trả của kỳ sao kê chưa có
   * kế hoạch, D13.1/D13.3), `loan` (lần trả nợ đến hạn, D27). Id của khoản ảo là khóa ổn định
   * (occurrenceKey / khóa kỳ sao kê / `loan:<id>:<lần>`).
   */
  origin?: "planned" | "recurring" | "card" | "loan";
}

export function isLiquid(a: Pick<CashflowAccount, "includeInCashflow" | "archived">): boolean {
  return a.includeInCashflow && !a.archived;
}

export interface AccountBalanceRow {
  accountId: string;
  name: string;
  type: AccountType;
  balance: Yen;
  liquid: boolean;
}

export interface CurrentBalance {
  total: Yen;
  accounts: AccountBalanceRow[];
}

/** Loại tài khoản không thể âm ngoài đời thật: tiền mặt, ví điện tử (PASMO) (#30, D28). */
export const NON_NEGATIVE_ACCOUNT_TYPES: readonly AccountType[] = ["cash", "ewallet"];

const NEGATIVE_HINT: Partial<Record<AccountType, string>> = {
  cash: "Có thể thiếu giao dịch rút tiền hoặc nạp tiền mặt. Kiểm lại rồi điều chỉnh số dư.",
  ewallet: "Có thể thiếu giao dịch nạp tiền. Kiểm lại rồi điều chỉnh số dư.",
};

export interface NegativeBalanceWarning {
  code: "NEGATIVE_BALANCE";
  accountId: string;
  accountName: string;
  accountType: AccountType;
  balance: Yen;
  /** Câu hiển thị theo đơn vị sổ. */
  message: string;
}

/**
 * #30: tài khoản tiền mặt/ví điện tử chưa lưu trữ có số dư âm, thường do thiếu giao dịch nạp/rút.
 * Ngân hàng và thẻ tín dụng không xét (thấu chi, dư nợ là hợp lệ). Giữ thứ tự đầu vào.
 */
export function negativeBalanceWarnings(
  accounts: readonly {
    id: string;
    name: string;
    type: AccountType;
    balance: number;
    archived?: boolean;
  }[],
  currency: Currency,
): NegativeBalanceWarning[] {
  return accounts
    .filter((a) => !a.archived && a.balance < 0 && NON_NEGATIVE_ACCOUNT_TYPES.includes(a.type))
    .map((a) => ({
      code: "NEGATIVE_BALANCE",
      accountId: a.id,
      accountName: a.name,
      accountType: a.type,
      balance: yen(a.balance),
      message:
        `${a.name} đang âm ${formatMoney(a.balance, currency)}. ${NEGATIVE_HINT[a.type] ?? ""}`.trim(),
    }));
}

/** Số dư mọi tài khoản (cuối ngày `today`) và tổng thanh khoản. */
export function computeCurrentBalance(
  accounts: readonly CashflowAccount[],
  transactions: readonly LedgerTransaction[],
  today: LocalDate,
): CurrentBalance {
  const balances = accountBalances(accounts, transactions, today);
  let total = 0;
  const rows = accounts.map((a) => {
    const balance = balances.get(a.id) ?? yen(0);
    const liquid = isLiquid(a);
    if (liquid) total += balance;
    return { accountId: a.id, name: a.name, type: a.type, balance, liquid };
  });
  return { total: yen(total), accounts: rows };
}

export type FlowSource = "planned" | "transaction" | "recurring" | "card" | "loan";

/** Một dòng tương lai ảnh hưởng số dư thanh khoản. `amount` có dấu (+ vào, − ra). */
export interface CashflowItem {
  source: FlowSource;
  id: string;
  /** Ngày áp dụng trong dự báo (khoản quá hạn: hôm nay). */
  date: LocalDate;
  /** Ngày gốc của khoản. */
  dueDate: LocalDate;
  label: string;
  amount: Yen;
  accountId: string;
  categoryId: string | null;
  overdue: boolean;
}

export interface CashflowInput {
  accounts: readonly CashflowAccount[];
  transactions: readonly LedgerTransaction[];
  planned: readonly PlannedFlow[];
  today: LocalDate;
}

/**
 * Các dòng tương lai trên tài khoản thanh khoản, có ngày < `endExclusive`, đã sắp theo ngày.
 * Thu chưa xác nhận không được tính (cả trong "Còn tiêu được" lẫn dự báo).
 */
export function futureFlows(input: CashflowInput, endExclusive: LocalDate): CashflowItem[] {
  const liquid = new Set(input.accounts.filter(isLiquid).map((a) => a.id));
  const items: CashflowItem[] = [];
  for (const p of input.planned) {
    if (p.status !== "planned" || !liquid.has(p.accountId)) continue;
    if (p.direction === "in" && !p.confirmed) continue;
    if (p.date >= endExclusive) continue;
    const overdue = p.date < input.today;
    items.push({
      source: p.origin ?? "planned",
      id: p.id,
      date: overdue ? input.today : p.date,
      dueDate: p.date,
      label: p.label,
      amount: yen(p.direction === "in" ? p.amount : -p.amount),
      accountId: p.accountId,
      categoryId: p.categoryId,
      overdue,
    });
  }
  for (const tx of input.transactions) {
    if (tx.date <= input.today || tx.date >= endExclusive) continue;
    for (const e of balanceEffects(tx)) {
      if (!liquid.has(e.accountId)) continue;
      items.push({
        source: "transaction",
        id: tx.id,
        date: tx.date,
        dueDate: tx.date,
        label: transactionLabel(tx),
        amount: e.amount,
        accountId: e.accountId,
        categoryId: tx.splits[0]?.categoryId ?? null,
        overdue: false,
      });
    }
  }
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.amount - b.amount));
  return items;
}

function transactionLabel(tx: LedgerTransaction): string {
  switch (tx.type) {
    case "transfer":
      return "Chuyển khoản đã ghi";
    case "income":
      return "Khoản thu đã ghi";
    case "expense":
      return "Khoản chi đã ghi";
    case "refund":
      return "Hoàn tiền đã ghi";
    case "adjustment":
      return "Điều chỉnh số dư";
  }
}

export type AvailableLineKind = "current_balance" | "income" | "expense" | "reserve" | "goal_hold";

export interface AvailableLine {
  kind: AvailableLineKind;
  label: string;
  /** `null` với dòng số dư hiện tại và dự phòng. */
  date: LocalDate | null;
  /** Có dấu: + cộng vào, − trừ đi. */
  amount: Yen;
  source?: FlowSource;
  refId?: string;
  overdue?: boolean;
}

export interface Shortfall {
  /** Ngày đầu tiên số dư (sau dự phòng) xuống dưới 0. */
  date: LocalDate;
  /** Mức thiếu nhất trong cửa sổ (số âm). */
  amount: Yen;
  /** Các khoản chi của ngày đó gây ra thiếu hụt. */
  items: CashflowItem[];
}

export interface AvailableUntilPayday {
  amount: Yen;
  today: LocalDate;
  nextPayday: LocalDate;
  currentBalance: Yen;
  plannedIncome: Yen;
  plannedExpense: Yen;
  reserve: Yen;
  lines: AvailableLine[];
  overdueCount: number;
  shortfall: Shortfall | null;
}

export interface AvailableInput extends CashflowInput {
  nextPayday: LocalDate;
  /** settings.reserve_amount (≥ 0). */
  reserve: Yen;
  /**
   * Tiền đang giữ cho quỹ mục tiêu chưa bị tính là dòng ra (≥ 0, `computeGoalReserve`). Hiện thành
   * dòng riêng "Tiền giữ cho quỹ"; cùng với `reserve` được trừ đúng một lần (D7).
   */
  goalReserve?: Yen;
}

/** Số dư thanh khoản cuối ngày cho từng ngày của `[today, endExclusive)`. */
function runningByDay(
  start: number,
  items: readonly CashflowItem[],
  today: LocalDate,
  endExclusive: LocalDate,
) {
  const days = endExclusive > today ? eachDayOfRange({ start: today, endExclusive }) : [today];
  let balance = start;
  let idx = 0;
  return days.map((date) => {
    const dayItems: CashflowItem[] = [];
    while (idx < items.length && items[idx]!.date <= date) dayItems.push(items[idx++]!);
    let inflow = 0;
    let outflow = 0;
    for (const it of dayItems) {
      if (it.amount >= 0) inflow += it.amount;
      else outflow += -it.amount;
    }
    balance += inflow - outflow;
    return { date, balance, inflow, outflow, items: dayItems };
  });
}

export function computeAvailableUntilPayday(input: AvailableInput): AvailableUntilPayday {
  const current = computeCurrentBalance(input.accounts, input.transactions, input.today);
  const flows = futureFlows(input, input.nextPayday);
  let plannedIncome = 0;
  let plannedExpense = 0;
  const lines: AvailableLine[] = [
    { kind: "current_balance", label: "Số dư hiện tại", date: null, amount: current.total },
  ];
  for (const f of flows) {
    if (f.amount >= 0) plannedIncome += f.amount;
    else plannedExpense += -f.amount;
    lines.push({
      kind: f.amount >= 0 ? "income" : "expense",
      label: f.label,
      date: f.dueDate,
      amount: f.amount,
      source: f.source,
      refId: f.id,
      overdue: f.overdue,
    });
  }
  if (input.reserve > 0) {
    lines.push({
      kind: "reserve",
      label: "Dự phòng cần giữ",
      date: null,
      amount: yen(-input.reserve),
    });
  }
  const goalReserve = input.goalReserve ?? 0;
  if (goalReserve > 0) {
    lines.push({
      kind: "goal_hold",
      label: "Tiền giữ cho quỹ",
      date: null,
      amount: yen(-goalReserve),
    });
  }
  const held = input.reserve + goalReserve;
  const amount = yen(current.total + plannedIncome - plannedExpense - held);

  // Thiếu hụt: ngày đầu tiên số dư cuối ngày (đã trừ dự phòng và tiền giữ quỹ) < 0.
  const days = runningByDay(current.total - held, flows, input.today, input.nextPayday);
  let shortfall: Shortfall | null = null;
  let min = Infinity;
  for (const d of days) min = Math.min(min, d.balance);
  const firstNegative = days.find((d) => d.balance < 0);
  if (firstNegative) {
    shortfall = {
      date: firstNegative.date,
      amount: yen(min),
      items: firstNegative.items.filter((i) => i.amount < 0),
    };
  }

  return {
    amount,
    today: input.today,
    nextPayday: input.nextPayday,
    currentBalance: current.total,
    plannedIncome: yen(plannedIncome),
    plannedExpense: yen(plannedExpense),
    reserve: yen(held),
    lines,
    overdueCount: flows.filter((f) => f.overdue).length,
    shortfall,
  };
}

export interface ForecastPoint {
  date: LocalDate;
  /** Số dư thanh khoản cuối ngày. */
  balance: Yen;
  inflow: Yen;
  outflow: Yen;
  items: CashflowItem[];
}

export interface ForecastMilestone {
  date: LocalDate;
  kind: "due" | "income" | "payday";
  label: string;
  amount: Yen | null;
  overdue: boolean;
  /** Id khoản kế hoạch (nguồn `planned`), nếu có. */
  plannedItemId: string | null;
}

export interface Forecast {
  today: LocalDate;
  nextPayday: LocalDate;
  /** Hết dự báo (nửa mở) = ngày lương kế + số ngày tầm nhìn. */
  endExclusive: LocalDate;
  points: ForecastPoint[];
  lowest: { date: LocalDate; balance: Yen };
  milestones: ForecastMilestone[];
}

export interface ForecastInput extends CashflowInput {
  nextPayday: LocalDate;
  extraDays: number;
}

export function computeForecast(input: ForecastInput): Forecast {
  const endExclusive = addDays(input.nextPayday, Math.max(0, input.extraDays));
  const current = computeCurrentBalance(input.accounts, input.transactions, input.today);
  const flows = futureFlows(input, endExclusive);
  const days = runningByDay(current.total, flows, input.today, endExclusive);
  const points: ForecastPoint[] = days.map((d) => ({
    date: d.date,
    balance: yen(d.balance),
    inflow: yen(d.inflow),
    outflow: yen(d.outflow),
    items: d.items,
  }));
  let lowest = points[0]!;
  for (const p of points) if (p.balance < lowest.balance) lowest = p;
  const milestones: ForecastMilestone[] = flows.map((f) => ({
    date: f.date,
    kind: f.amount >= 0 ? "income" : "due",
    label: f.label,
    amount: f.amount,
    overdue: f.overdue,
    plannedItemId: f.source === "planned" ? f.id : null,
  }));
  milestones.push({
    date: input.nextPayday,
    kind: "payday",
    label: "Ngày lương kế",
    amount: null,
    overdue: false,
    plannedItemId: null,
  });
  milestones.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return {
    today: input.today,
    nextPayday: input.nextPayday,
    endExclusive,
    points,
    lowest: { date: lowest.date, balance: lowest.balance },
    milestones,
  };
}

export * from "./goal-reserve";
