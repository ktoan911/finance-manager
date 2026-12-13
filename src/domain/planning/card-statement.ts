/**
 * Lịch thẻ tín dụng, kỳ sao kê và nghĩa vụ trả thẻ (D13.1, D13.3).
 *
 * Quy ước:
 * - Kỳ sao kê là khoảng nửa mở `[ngày chốt trước + 1, ngày chốt + 1)`: ngày chốt là ngày cuối
 *   **bao gồm** của kỳ (chốt 10 → kỳ 11/11–10/12), kỳ kế bắt đầu ngày 11.
 * - Ngày chốt/ngày trích 29–31 dời về cuối tháng nếu tháng ngắn hơn (có xét năm nhuận).
 * - Ngày trích nằm trong tháng chốt (`same_month`) hoặc tháng sau (`next_month`) và phải sau ngày
 *   chốt của chính kỳ đó.
 * - Kỳ sao kê xét theo **ngày mua** Tokyo của giao dịch thẻ.
 * - Nghĩa vụ kỳ = Σ chi − Σ hoàn trên thẻ có ngày mua trong kỳ. Khoản trả (transfer → thẻ) được
 *   phân cho kỳ cũ nhất còn nợ (FIFO), sau khi áp phần phân tay. Chỉ hỗ trợ trả một lần (一括払い).
 * - Trả thẻ không bao giờ chạm vào ngân sách hay báo cáo chi tiêu (hàm ở đây chỉ tính nghĩa vụ).
 * - Khóa kỳ sao kê = ngày chốt (`statementKey`). Backend dùng UNIQUE(card_account_id,
 *   statement_close_date) cho kế hoạch trả thẻ (D13.3).
 */
import {
  addDays,
  daysInMonth,
  isLocalDate,
  makeLocalDate,
  parseLocalDate,
  type DateRange,
  type LocalDate,
} from "../dates";
import { sumYen, yen, type Yen } from "../money";
import { ensure, isIntIn, type PlanningIssue } from "./issues";

// ---------------------------------------------------------------------------
// Lịch thẻ
// ---------------------------------------------------------------------------

export const PAYMENT_MONTHS = ["same_month", "next_month"] as const;
export type PaymentMonth = (typeof PAYMENT_MONTHS)[number];

export interface CardSchedule {
  /** Ngày chốt 1–31 (vượt cuối tháng → cuối tháng). */
  closingDay: number;
  /** Ngày trích 1–31 (vượt cuối tháng → cuối tháng). */
  paymentDay: number;
  /** "Cùng tháng chốt" hoặc "Tháng sau". */
  paymentMonth: PaymentMonth;
}

/** Một phiên bản lịch thẻ có hiệu lực cho các kỳ có **ngày chốt ≥ `effectiveFrom`**. */
export interface CardScheduleVersion extends CardSchedule {
  effectiveFrom: LocalDate;
}

/**
 * Một lịch cố định, hoặc danh sách phiên bản tăng dần theo `effectiveFrom`. Phiên bản đầu được
 * dùng cho cả thời gian trước `effectiveFrom` của nó (ngoại suy về quá khứ).
 */
export type CardScheduleInput = CardSchedule | readonly CardScheduleVersion[];

export type CardScheduleIssueCode =
  "closing_day_range" | "payment_day_range" | "payment_month_invalid" | "payment_not_after_close";

/**
 * Kiểm tra lịch thẻ, trả về danh sách lỗi (rỗng = hợp lệ).
 *
 * Với `same_month`, ngày trích phải luôn sau ngày chốt ở **mọi** tháng: cần `closingDay ≤ 27` và
 * `paymentDay > closingDay` (nếu không, tháng Hai có thể làm ngày trích ≤ ngày chốt).
 */
export function validateCardSchedule(s: CardSchedule): PlanningIssue<CardScheduleIssueCode>[] {
  const issues: PlanningIssue<CardScheduleIssueCode>[] = [];
  if (!isIntIn(s.closingDay, 1, 31)) {
    issues.push({
      code: "closing_day_range",
      message: "Ngày chốt phải từ 1 đến 31.",
      path: "closingDay",
    });
  }
  if (!isIntIn(s.paymentDay, 1, 31)) {
    issues.push({
      code: "payment_day_range",
      message: "Ngày trích phải từ 1 đến 31.",
      path: "paymentDay",
    });
  }
  if (!PAYMENT_MONTHS.includes(s.paymentMonth)) {
    issues.push({
      code: "payment_month_invalid",
      message: "Chọn Cùng tháng chốt hoặc Tháng sau.",
      path: "paymentMonth",
    });
  }
  if (
    issues.length === 0 &&
    s.paymentMonth === "same_month" &&
    !(s.closingDay <= 27 && s.paymentDay > s.closingDay)
  ) {
    issues.push({
      code: "payment_not_after_close",
      message: "Ngày trích phải sau ngày chốt của kỳ ở mọi tháng. Chọn Tháng sau hoặc đổi ngày.",
      path: "paymentDay",
    });
  }
  return issues;
}

function assertSchedule(s: CardSchedule): void {
  const issues = validateCardSchedule(s);
  ensure(issues.length === 0, `Lịch thẻ không hợp lệ: ${issues.map((i) => i.code).join(", ")}`);
}

function normalizeVersions(input: CardScheduleInput): CardScheduleVersion[] {
  if (!Array.isArray(input)) {
    const s = input as CardSchedule;
    assertSchedule(s);
    return [{ ...s, effectiveFrom: "0001-01-01" }];
  }
  const versions = input as readonly CardScheduleVersion[];
  ensure(versions.length > 0, "Cần ít nhất một phiên bản lịch thẻ");
  versions.forEach((v, i) => {
    assertSchedule(v);
    ensure(isLocalDate(v.effectiveFrom), `effectiveFrom không hợp lệ: ${v.effectiveFrom}`);
    const prev = versions[i - 1];
    ensure(!prev || prev.effectiveFrom < v.effectiveFrom, "Phiên bản lịch thẻ phải tăng dần");
  });
  return versions.map((v, i) => (i === 0 ? { ...v, effectiveFrom: "0001-01-01" } : { ...v }));
}

const clampDay = (year: number, month: number, day: number) =>
  makeLocalDate(year, month, Math.min(day, daysInMonth(year, month)));

/** Ngày chốt của tháng `month` (1–12): `min(closingDay, số ngày của tháng)`. */
export function closeDateFor(schedule: CardSchedule, year: number, month: number): LocalDate {
  return clampDay(year, month, schedule.closingDay);
}

/** Ngày trích thực tế cho kỳ có ngày chốt `closeDate` (dời cuối tháng nếu cần). */
export function paymentDateForClose(schedule: CardSchedule, closeDate: LocalDate): LocalDate {
  const { year, month } = parseLocalDate(closeDate);
  if (schedule.paymentMonth === "same_month") return clampDay(year, month, schedule.paymentDay);
  const idx = year * 12 + month; // tháng sau (0-based index + 1)
  return clampDay(Math.floor(idx / 12), (idx % 12) + 1, schedule.paymentDay);
}

// ---------------------------------------------------------------------------
// Kỳ sao kê
// ---------------------------------------------------------------------------

export interface StatementPeriod {
  /** Khóa kỳ = ngày chốt (bao gồm). */
  key: string;
  closeDate: LocalDate;
  /** `[ngày chốt trước + 1, ngày chốt + 1)`. */
  range: DateRange;
  /** Ngày trích thực tế theo lịch đang hiệu lực cho ngày chốt này. */
  paymentDate: LocalDate;
  /** Lịch đã dùng cho kỳ này. */
  schedule: CardSchedule;
  /** `true` nếu là kỳ đầu sau khi đổi lịch (kỳ chuyển tiếp, độ dài có thể khác thường). */
  transitional: boolean;
}

interface Close {
  date: LocalDate;
  version: number;
  schedule: CardScheduleVersion;
}

const monthIdx = (d: LocalDate) => {
  const { year, month } = parseLocalDate(d);
  return year * 12 + month - 1;
};

/** Các ngày chốt trong `[from, toExclusive)`, tăng dần, kèm phiên bản lịch sinh ra nó. */
function closesBetween(
  versions: readonly CardScheduleVersion[],
  from: LocalDate,
  toExclusive: LocalDate,
): Close[] {
  const out: Close[] = [];
  versions.forEach((v, i) => {
    const next = versions[i + 1];
    const lo = v.effectiveFrom > from ? v.effectiveFrom : from;
    const hi = next && next.effectiveFrom < toExclusive ? next.effectiveFrom : toExclusive;
    if (lo >= hi) return;
    for (let m = monthIdx(lo); m <= monthIdx(hi); m++) {
      const date = closeDateFor(v, Math.floor(m / 12), (m % 12) + 1);
      if (date >= lo && date < hi) out.push({ date, version: i, schedule: v });
    }
  });
  return out;
}

/** Biên tìm kiếm ngày chốt: đủ phủ một kỳ chuyển tiếp dài nhất (< 2 tháng + vài ngày). */
const SEARCH_DAYS = 100;

function toPeriod(prev: Close, close: Close): StatementPeriod {
  const { effectiveFrom: _ignored, ...schedule } = close.schedule;
  return {
    key: close.date,
    closeDate: close.date,
    range: { start: addDays(prev.date, 1), endExclusive: addDays(close.date, 1) },
    paymentDate: paymentDateForClose(close.schedule, close.date),
    schedule,
    transitional: prev.version !== close.version,
  };
}

/** Kỳ sao kê chứa ngày mua `date`. */
export function statementPeriodContaining(
  input: CardScheduleInput,
  date: LocalDate,
): StatementPeriod {
  ensure(isLocalDate(date), `Ngày không hợp lệ: ${String(date)}`);
  const versions = normalizeVersions(input);
  const next = closesBetween(versions, date, addDays(date, SEARCH_DAYS))[0];
  const prevs = closesBetween(versions, addDays(date, -SEARCH_DAYS), date);
  const prev = prevs[prevs.length - 1];
  ensure(next && prev, `Không xác định được kỳ sao kê cho ${date}`);
  return toPeriod(prev, next);
}

/**
 * Các kỳ sao kê giao với `range` (nửa mở), tăng dần theo ngày chốt. Dùng cho xem trước "hai kỳ"
 * (gọi với khoảng ngắn) hoặc sinh kế hoạch trả thẻ trong tầm dự báo.
 */
export function listStatementPeriods(
  input: CardScheduleInput,
  range: DateRange,
): StatementPeriod[] {
  ensure(isLocalDate(range.start) && isLocalDate(range.endExclusive), "Khoảng ngày không hợp lệ");
  if (range.endExclusive <= range.start) return [];
  const versions = normalizeVersions(input);
  const closes = closesBetween(
    versions,
    addDays(range.start, -SEARCH_DAYS),
    addDays(range.endExclusive, SEARCH_DAYS),
  );
  const out: StatementPeriod[] = [];
  for (let i = 1; i < closes.length; i++) {
    const p = toPeriod(closes[i - 1]!, closes[i]!);
    if (p.range.start < range.endExclusive && range.start < p.range.endExclusive) out.push(p);
  }
  return out;
}

/** `n` kỳ sao kê liên tiếp bắt đầu từ kỳ chứa `from` (UI "Xem trước hai kỳ"). */
export function nextStatementPeriods(
  input: CardScheduleInput,
  from: LocalDate,
  n = 2,
): StatementPeriod[] {
  ensure(isIntIn(n, 1, 120), `n phải từ 1 đến 120: ${n}`);
  const out: StatementPeriod[] = [statementPeriodContaining(input, from)];
  while (out.length < n) {
    out.push(statementPeriodContaining(input, out[out.length - 1]!.range.endExclusive));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Nghĩa vụ và phân khoản trả
// ---------------------------------------------------------------------------

export interface CardCharge {
  id: string;
  /** Ngày mua (Tokyo). */
  date: LocalDate;
  /** > 0. */
  amount: Yen;
  /** `expense` = quẹt thẻ (tăng nợ), `refund` = hoàn về thẻ (giảm nợ). */
  kind: "expense" | "refund";
}

export interface ManualAllocation {
  statementKey: string;
  /** > 0. */
  amount: Yen;
}

export interface CardPayment {
  id: string;
  /** Ngày giao dịch trả thẻ (transfer → thẻ). */
  date: LocalDate;
  /** > 0. */
  amount: Yen;
  /** Phân tay (ưu tiên trước FIFO). Phần còn lại đi theo FIFO. */
  manualAllocations?: readonly ManualAllocation[];
}

export interface ObligationsInput {
  statements: readonly StatementPeriod[];
  charges: readonly CardCharge[];
  payments: readonly CardPayment[];
  /** Dư nợ đầu (> 0) trước kỳ đầu tiên, coi là nghĩa vụ cũ nhất (khóa `"opening"`). */
  openingDebt?: Yen;
  /** Hôm nay (Tokyo): xác định kỳ đã chốt và quá hạn. */
  today: LocalDate;
}

export const OPENING_KEY = "opening";

export interface PaymentAllocation {
  /** Id khoản trả, hoặc `credit:<statementKey>` khi là phần hoàn vượt chi của một kỳ. */
  paymentId: string;
  amount: Yen;
  manual: boolean;
}

/**
 * - `nothing_due`: không có nghĩa vụ (kỳ rỗng hoặc hoàn ≥ chi).
 * - `unpaid` / `partial` / `paid`: theo phần đã phân.
 */
export type SettlementStatus = "nothing_due" | "unpaid" | "partial" | "paid";

export interface StatementObligation {
  key: string;
  /** `null` với dòng dư nợ đầu. */
  statement: StatementPeriod | null;
  purchases: Yen;
  refunds: Yen;
  /** purchases − refunds (có thể âm nếu hoàn nhiều hơn chi; phần âm trở thành tín dụng FIFO). */
  net: Yen;
  /** Số phải trả của kỳ = max(0, net). */
  due: Yen;
  allocations: PaymentAllocation[];
  paid: Yen;
  /** Còn phải trả = due − paid (≥ 0). */
  outstanding: Yen;
  /** `today > ngày chốt` (dòng dư nợ đầu luôn `true`). Chưa chốt → UI ghi "Dự kiến". */
  closed: boolean;
  settlement: SettlementStatus;
  /** Quá ngày trích mà còn phải trả. */
  overdue: boolean;
}

export type ObligationIssueCode =
  "manual_unknown_statement" | "manual_exceeds_due" | "manual_exceeds_payment";

export interface ObligationsResult {
  /** Dư nợ đầu (nếu có) rồi các kỳ tăng dần theo ngày chốt. */
  obligations: StatementObligation[];
  /** Giao dịch thẻ ngoài mọi kỳ được truyền vào ("mục chưa phân kỳ"). */
  unassignedCharges: CardCharge[];
  /** Phần trả/tín dụng thừa sau khi trả hết mọi kỳ → UI ghi "Số dư có". */
  unallocatedCredit: Yen;
  /**
   * Dư nợ hiện tại toàn thẻ = dư nợ đầu + Σ chi − Σ hoàn − Σ trả (gồm cả mục chưa phân kỳ).
   * Âm = số dư có.
   */
  totalDebt: Yen;
  issues: PlanningIssue<ObligationIssueCode>[];
}

/**
 * Tính nghĩa vụ từng kỳ sao kê và phân khoản trả.
 *
 * Thứ tự phân (xác định):
 * 1. Phân tay của mọi khoản trả (theo ngày, rồi id), mỗi dòng bị chặn ở phần còn phải trả của kỳ;
 *    phần vượt hoặc kỳ không tồn tại → trả về `issues` và phần đó quay về FIFO.
 * 2. FIFO: phần còn lại của từng khoản trả (theo ngày, rồi id) trả kỳ cũ nhất còn nợ (dư nợ đầu
 *    trước, rồi theo ngày chốt), gồm cả trả một phần.
 * 3. Kỳ có hoàn vượt chi tạo một khoản tín dụng `credit:<key>` (ngày = ngày chốt) đi theo FIFO như
 *    khoản trả.
 * Không sửa dữ liệu vào.
 */
export function computeStatementObligations(input: ObligationsInput): ObligationsResult {
  ensure(isLocalDate(input.today), "today không hợp lệ");
  const statements = [...input.statements].sort((a, b) =>
    a.closeDate < b.closeDate ? -1 : a.closeDate > b.closeDate ? 1 : 0,
  );
  for (let i = 1; i < statements.length; i++) {
    ensure(statements[i - 1]!.key !== statements[i]!.key, "Trùng kỳ sao kê");
    ensure(
      statements[i - 1]!.range.endExclusive <= statements[i]!.range.start,
      "Các kỳ sao kê không được chồng nhau",
    );
  }
  for (const c of input.charges) ensure(c.amount > 0, `Giao dịch thẻ ${c.id} phải có số tiền > 0`);
  for (const p of input.payments) ensure(p.amount > 0, `Khoản trả ${p.id} phải có số tiền > 0`);

  interface Row {
    key: string;
    statement: StatementPeriod | null;
    purchases: number;
    refunds: number;
    due: number;
    paid: number;
    allocations: PaymentAllocation[];
  }
  const rows: Row[] = [];
  const opening = input.openingDebt ?? 0;
  ensure(opening >= 0, "Dư nợ đầu phải ≥ 0");
  if (opening > 0) {
    rows.push({
      key: OPENING_KEY,
      statement: null,
      purchases: opening,
      refunds: 0,
      due: opening,
      paid: 0,
      allocations: [],
    });
  }
  const stmtRows = statements.map<Row>((s) => ({
    key: s.key,
    statement: s,
    purchases: 0,
    refunds: 0,
    due: 0,
    paid: 0,
    allocations: [],
  }));
  rows.push(...stmtRows);

  const unassigned: CardCharge[] = [];
  for (const c of input.charges) {
    const row = stmtRows.find(
      (r) => r.statement!.range.start <= c.date && c.date < r.statement!.range.endExclusive,
    );
    if (!row) {
      unassigned.push(c);
      continue;
    }
    if (c.kind === "expense") row.purchases += c.amount;
    else row.refunds += c.amount;
  }

  // Nguồn trả: khoản trả thật + tín dụng từ kỳ hoàn vượt chi.
  interface Source {
    id: string;
    date: LocalDate;
    remaining: number;
    manual: readonly ManualAllocation[];
  }
  const sources: Source[] = input.payments.map((p) => ({
    id: p.id,
    date: p.date,
    remaining: p.amount,
    manual: p.manualAllocations ?? [],
  }));
  for (const r of stmtRows) {
    const net = r.purchases - r.refunds;
    r.due = Math.max(0, net);
    if (net < 0) {
      sources.push({
        id: `credit:${r.key}`,
        date: r.statement!.closeDate,
        remaining: -net,
        manual: [],
      });
    }
  }
  sources.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));

  const issues: PlanningIssue<ObligationIssueCode>[] = [];
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const allocate = (row: Row, src: Source, amount: number, manual: boolean) => {
    if (amount <= 0) return;
    row.paid += amount;
    src.remaining -= amount;
    const existing = row.allocations.find((a) => a.paymentId === src.id && a.manual === manual);
    if (existing) existing.amount = yen(existing.amount + amount);
    else row.allocations.push({ paymentId: src.id, amount: yen(amount), manual });
  };

  for (const src of sources) {
    for (const m of src.manual) {
      const row = byKey.get(m.statementKey);
      if (!row) {
        issues.push({
          code: "manual_unknown_statement",
          message: `Khoản trả ${src.id} được phân cho kỳ không tồn tại (${m.statementKey}).`,
          path: `payment:${src.id}`,
        });
        continue;
      }
      const want = Math.min(m.amount, src.remaining);
      const take = Math.min(want, row.due - row.paid);
      if (want < m.amount) {
        issues.push({
          code: "manual_exceeds_payment",
          message: `Tổng phân tay của khoản trả ${src.id} vượt số tiền của khoản trả.`,
          path: `payment:${src.id}`,
        });
      }
      if (take < want) {
        issues.push({
          code: "manual_exceeds_due",
          message: `Phân tay của khoản trả ${src.id} vượt số còn phải trả của kỳ ${m.statementKey}; phần vượt được phân theo thứ tự kỳ cũ nhất.`,
          path: `payment:${src.id}`,
        });
      }
      allocate(row, src, take, true);
    }
  }
  for (const src of sources) {
    for (const row of rows) {
      if (src.remaining <= 0) break;
      allocate(row, src, Math.min(src.remaining, row.due - row.paid), false);
    }
  }

  const credit = sources.reduce((s, x) => s + x.remaining, 0);
  const obligations: StatementObligation[] = rows.map((r) => {
    const outstanding = r.due - r.paid;
    const closed = r.statement === null || input.today > r.statement.closeDate;
    const settlement: SettlementStatus =
      r.due === 0 ? "nothing_due" : outstanding === 0 ? "paid" : r.paid > 0 ? "partial" : "unpaid";
    return {
      key: r.key,
      statement: r.statement,
      purchases: yen(r.purchases),
      refunds: yen(r.refunds),
      net: yen(r.purchases - r.refunds),
      due: yen(r.due),
      allocations: r.allocations,
      paid: yen(r.paid),
      outstanding: yen(outstanding),
      closed,
      settlement,
      overdue: outstanding > 0 && r.statement !== null && input.today > r.statement.paymentDate,
    };
  });

  const totalDebt =
    opening +
    sumYen(input.charges.map((c) => (c.kind === "expense" ? c.amount : yen(-c.amount)))) -
    sumYen(input.payments.map((p) => p.amount));

  return {
    obligations,
    unassignedCharges: unassigned,
    unallocatedCredit: yen(credit),
    totalDebt: yen(totalDebt),
    issues,
  };
}

export interface CardPaymentPlan {
  /** Ngày chốt: cùng `cardAccountId` tạo UNIQUE cho kế hoạch trả thẻ (D13.3). */
  statementKey: string;
  closeDate: LocalDate;
  /** Ngày trích → ngày của khoản kế hoạch ra trên tài khoản trả thẻ. */
  date: LocalDate;
  /** Còn phải trả của kỳ. */
  amount: Yen;
  overdue: boolean;
  /** `false` khi kỳ chưa chốt (số "Dự kiến"). */
  closed: boolean;
}

/**
 * Kế hoạch trả thẻ (một dòng cho một kỳ còn phải trả > 0) để backend upsert vào `planned_items`
 * trên tài khoản trả thẻ. Kỳ đã trả đủ không có dòng → backend đánh dấu khớp/huỷ kế hoạch cũ.
 * Dòng dư nợ đầu không sinh kế hoạch (không có ngày trích).
 */
export function cardPaymentPlans(result: ObligationsResult): CardPaymentPlan[] {
  return result.obligations
    .filter((o) => o.statement !== null && o.outstanding > 0)
    .map((o) => ({
      statementKey: o.key,
      closeDate: o.statement!.closeDate,
      date: o.statement!.paymentDate,
      amount: o.outstanding,
      overdue: o.overdue,
      closed: o.closed,
    }));
}

/**
 * D13.3: khi đổi lịch thẻ, chỉ sinh lại kế hoạch trả thẻ **chưa khớp** có ngày ≥ ngày hiệu lực.
 * Khoản đã khớp và khoản đã qua giữ nguyên.
 */
export function shouldRegeneratePaymentPlan(
  item: { date: LocalDate; matched: boolean },
  effectiveFrom: LocalDate,
): boolean {
  return !item.matched && item.date >= effectiveFrom;
}

/**
 * W2-3/D19: dư nợ đầu của thẻ thuộc kỳ sao kê đầu tiên có ngày chốt ≥ ngày số dư đầu, và được trích
 * vào ngày thanh toán của kỳ đó. `null` nếu chưa có kỳ nào.
 */
export function openingDebtStatement(
  periods: readonly StatementPeriod[],
  openingDate: LocalDate,
): StatementPeriod | null {
  for (const p of periods) if (p.closeDate >= openingDate) return p;
  return null;
}
