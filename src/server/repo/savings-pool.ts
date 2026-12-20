/**
 * D33/D44: Tiết kiệm tự do và sổ gửi. Tính khi đọc (D19) từ số dư tài khoản, ngân sách kỳ hiện tại
 * và quỹ mục tiêu. Sổ gửi chỉ chạm `savings_books`; bổ sung/lấy ra ghi giao dịch điều chỉnh số dư
 * vào tài khoản (kèm một dòng `savings_adjustments` để xem lịch sử).
 */
import { and, desc, eq, inArray, isNull, like, sql } from "drizzle-orm";
import {
  EMERGENCY_REASON_PREFIX,
  type EmergencyWithdrawalVM,
  type SavingsAdjustmentVM,
  type SavingsBookVM,
  type SavingsEffectVM,
  type SavingsPoolVM,
} from "@/contracts/savings-pool";
import * as sv from "@/db/savings-schema";
import * as s from "@/db/schema";
import { addDays, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { formatMoney, yen, type Currency, type Yen } from "@/domain/money";
import { isLoanAccountType } from "@/contracts/enums";
import { spendingByCategory } from "@/domain/spending";
import {
  budgetRemainingAsOf,
  poolAfterLimitChange,
  EMERGENCY_RESERVE_PCT,
  emergencyReserve,
  reserveTouch,
  quoteWithdrawal,
  type BookTerms,
  savingsBookProjections,
  savingsBookValue,
  savingsPoolAvailable,
  type SavingsBookInput,
} from "@/domain/savings-pool";
import type { RatePpm } from "@/domain/savings";
import type { Executor } from "./executor";
import { readServerValue, SERVER_KEYS, writeServerValue } from "./server-kv";
import { createBudgetAdjustment } from "./budget";
import { totalHeld } from "./goals";
import { loadLentOutNet, namedCategoryId } from "./loans";
import { findPeriodContainingDate } from "./periods";
import { createTransaction, sumEffectsBefore } from "./transactions";
import { computeBudget, loadDataSet, resolvePeriod } from "./views";

// ---------------------------------------------------------------------------
// Thu nhập và chi theo khoảng ngày
// ---------------------------------------------------------------------------

/**
 * Thu nhập và chi ròng (chi − hoàn) trong `[start, endExclusive)`, giao dịch còn hiệu lực. Bỏ giao
 * dịch trên tài khoản đang nợ (khoản "Được miễn nợ" không phải tiền vào thật); chuyển nội bộ không
 * bao giờ tính.
 */
export async function incomeAndSpending(
  ex: Executor,
  start: LocalDate,
  endExclusive: LocalDate,
): Promise<{ income: number; spent: number }> {
  if (endExclusive <= start) return { income: 0, spent: 0 };
  const [row] = await ex.all<{ income: number | null; spent: number | null }>(sql`
    SELECT
      SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE 0 END) AS income,
      SUM(CASE WHEN t.type = 'expense' THEN t.amount
               WHEN t.type = 'refund' THEN -t.amount ELSE 0 END) AS spent
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    WHERE t.deleted_at IS NULL
      AND t.date >= ${start} AND t.date < ${endExclusive}
      AND a.type <> 'loan_payable'
  `);
  return { income: Number(row?.income ?? 0), spent: Number(row?.spent ?? 0) };
}

// ---------------------------------------------------------------------------
// Sổ
// ---------------------------------------------------------------------------

export const bookInput = (row: sv.SavingsBookRow): SavingsBookInput => ({
  principal: row.principal,
  ratePpm: row.ratePpm as RatePpm,
  compounding: row.compounding,
  taxProfile: row.taxProfile,
  openDate: row.openDate,
});

export const bookTerms = (row: sv.SavingsBookRow): BookTerms => ({
  maturityDate: row.maturityDate,
  earlyRatePpm: row.earlyRatePpm === null ? null : (row.earlyRatePpm as RatePpm),
});

export function savingsBookVM(row: sv.SavingsBookRow, today: LocalDate): SavingsBookVM {
  const closed = row.closedDate !== null && row.payout !== null;
  const now = closed
    ? { value: yen(row.payout!), interest: yen(row.payout! - row.principal) }
    : savingsBookValue(bookInput(row), today);
  return {
    id: row.id,
    name: row.name,
    principal: yen(row.principal),
    ratePpm: row.ratePpm as RatePpm,
    compounding: row.compounding,
    taxProfile: row.taxProfile,
    openDate: row.openDate,
    closedDate: row.closedDate,
    payout: row.payout === null ? null : yen(row.payout),
    note: row.note,
    valueToday: now.value,
    interestToday: now.interest,
    projections: closed ? [] : savingsBookProjections(bookInput(row), today),
    maturityDate: row.maturityDate,
    earlyRatePpm: row.earlyRatePpm === null ? null : (row.earlyRatePpm as RatePpm),
    withdrawToday: closed ? null : quoteWithdrawal(bookInput(row), bookTerms(row), today),
  };
}

// ---------------------------------------------------------------------------
// Tiết kiệm tự do
// ---------------------------------------------------------------------------

/**
 * D39/D44: Tiết kiệm tự do trước/sau khi hạn mức (sau điều chỉnh) của một danh mục đổi `delta`. Chỉ
 * kỳ hiện tại ảnh hưởng ngay; kỳ khác trả `affects: false`.
 */
export async function savingsEffectOfLimitChange(
  ex: Executor,
  today: LocalDate,
  input: {
    periodStart: LocalDate;
    categoryId: string;
    delta: number;
    source?: "savings" | "next_period";
  },
): Promise<SavingsEffectVM> {
  const vm = await buildSavingsPoolVM(ex, today);
  const cur = vm.breakdown.currentPeriod;
  const affects = Boolean(cur && cur.start === input.periodStart);
  if (!affects || input.delta === 0) {
    return { affects, before: vm.available, after: vm.available };
  }
  const after = poolAfterLimitChange({
    available: vm.available,
    delta: input.delta,
    source: input.source ?? "savings",
  });
  return { affects: true, before: vm.available, after: yen(after) };
}

/** D44: số dư hôm nay của các tài khoản đang dùng, như trang Tài khoản (không gồm vay/nợ). */
async function liveAccountBalances(
  ex: Executor,
  today: LocalDate,
): Promise<{ id: string; name: string; type: s.AccountRow["type"]; balance: Yen }[]> {
  const [rows, effects] = await Promise.all([
    ex
      .select()
      .from(s.accounts)
      .where(isNull(s.accounts.archivedAt))
      .orderBy(s.accounts.sortOrder, s.accounts.name),
    sumEffectsBefore(ex, addDays(today, 1)),
  ]);
  return rows
    .filter((a) => !isLoanAccountType(a.type))
    .map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      balance: yen(a.openingBalance + (effects.get(a.id) ?? 0)),
    }));
}

export async function buildSavingsPoolVM(ex: Executor, today: LocalDate): Promise<SavingsPoolVM> {
  const ds = await loadDataSet(ex, today, (c) => {
    const p = resolvePeriod(c, today);
    return { start: p.shape.start, endExclusive: p.shape.endExclusive };
  });
  const period = resolvePeriod(ds, today);
  const tomorrow = addDays(today, 1);

  // Kỳ hiện tại: kỳ đã lưu (chưa chốt) hoặc kỳ dự kiến theo hạn mức mặc định, như trang Ngân sách.
  let currentPeriod: SavingsPoolVM["breakdown"]["currentPeriod"] = null;
  if (period.row?.status !== "closed") {
    const computation = computeBudget(ds, period);
    const lines = computation.lines.filter((l) => l.categoryId !== null);
    if (period.row || lines.some((l) => l.adjustedLimit !== 0 || l.spent !== 0)) {
      const start = period.shape.start;
      const now = await incomeAndSpending(ex, start, tomorrow);
      // D46: số dư tài khoản tính đến hôm nay ⇒ "đã chi" cũng chỉ tính đến hôm nay.
      const asOfEnd = tomorrow < period.shape.endExclusive ? tomorrow : period.shape.endExclusive;
      const spentToDate = spendingByCategory(ds.ledger, { start, endExclusive: asOfEnd });
      let limits = 0;
      let spent = 0;
      let advanced = 0;
      let overspent = 0;
      let scheduled = 0;
      for (const l of lines) {
        const sofar = spentToDate.get(l.categoryId!) ?? 0;
        limits += l.adjustedLimit;
        spent += sofar;
        scheduled += l.spent - sofar;
        advanced += Math.max(0, l.advanceIn);
        overspent += Math.max(0, sofar - l.adjustedLimit);
      }
      currentPeriod = {
        start,
        endExclusive: period.shape.endExclusive,
        income: yen(now.income),
        limits: yen(limits),
        spent: yen(spent),
        scheduledSpent: yen(scheduled),
        advancedFromNext: yen(advanced),
        remaining: yen(
          budgetRemainingAsOf(
            lines.map((l) => ({ ...l, categoryId: l.categoryId! })),
            spentToDate,
          ),
        ),
        overspent: yen(overspent),
      };
    }
  }

  const [accounts, bookRows, adjustmentRows, lentOut, goalsHeld] = await Promise.all([
    liveAccountBalances(ex, today),
    ex
      .select()
      .from(sv.savingsBooks)
      .where(isNull(sv.savingsBooks.deletedAt))
      .orderBy(sv.savingsBooks.openDate, sv.savingsBooks.createdAt),
    ex
      .select()
      .from(sv.savingsAdjustments)
      .orderBy(desc(sv.savingsAdjustments.date), desc(sv.savingsAdjustments.createdAt))
      .limit(20),
    loadLentOutNet(ex, today),
    totalHeld(ex),
  ]);
  const emergencies = await loadEmergencies(ex);
  const linked = await linkedKeys(ex, adjustmentRows.map(adjustmentLinkKey));
  const books = bookRows.map((r) => savingsBookVM(r, today));
  const open = books.filter((b) => b.closedDate === null);
  const closed = books.filter((b) => b.closedDate !== null).reverse();
  const openBooksValue = open.reduce((t, b) => t + b.valueToday, 0);
  const accountsTotal = accounts.reduce((t, a) => t + a.balance, 0);
  const available = savingsPoolAvailable({
    accountsTotal,
    budgetRemaining: currentPeriod?.remaining ?? 0,
    goalsHeld,
  });
  const reserve = emergencyReserve(available);
  return {
    today,
    available,
    emergency: {
      pct: EMERGENCY_RESERVE_PCT,
      reserve: yen(reserve),
      spendable: yen(Math.max(0, available - reserve)),
      log: (await readEmergencyLog(ex)).slice(0, 10),
    },
    totalWithBooks: yen(available + goalsHeld + openBooksValue),
    hasBudget: currentPeriod !== null,
    breakdown: {
      accountsTotal: yen(accountsTotal),
      accounts,
      currentPeriod,
      goalsHeld: yen(goalsHeld),
      openBooksValue: yen(openBooksValue),
      lentOut: yen(lentOut),
    },
    books: open,
    closedBooks: closed,
    adjustments: adjustmentRows.map((r) => adjustmentVM(r, linked.has(adjustmentLinkKey(r)))),
    emergencies,
    expenseCategories: ds.categories
      .filter((c) => c.kind === "expense" && c.archivedAt === null)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => ({ id: c.id, name: c.name })),
  };
}

/** Rút khẩn cấp gần đây: movement `adjustment` có lý do bắt đầu bằng tiền tố, chưa bị đảo. */
async function loadEmergencies(ex: Executor, limit = 10): Promise<EmergencyWithdrawalVM[]> {
  const m = s.budgetMovements;
  const rows = await ex
    .select({
      id: m.id,
      amount: m.amount,
      reason: m.reason,
      createdAt: m.createdAt,
      periodStart: s.budgetPeriods.start,
      categoryName: s.categories.name,
    })
    .from(m)
    .innerJoin(s.budgetPeriods, eq(s.budgetPeriods.id, m.toPeriodId))
    .leftJoin(s.categories, eq(s.categories.id, m.toCategoryId))
    .where(
      and(
        eq(m.kind, "adjustment"),
        like(m.reason, `${EMERGENCY_REASON_PREFIX}%`),
        sql`NOT EXISTS (SELECT 1 FROM budget_movements r WHERE r.reverses_movement_id = ${m.id})`,
      ),
    )
    .orderBy(desc(m.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    amount: yen(r.amount),
    reason: (r.reason ?? "").slice(EMERGENCY_REASON_PREFIX.length),
    categoryName: r.categoryName ?? "Chưa phân bổ",
    periodStart: r.periodStart as LocalDate,
    createdAt: r.createdAt,
  }));
}

export interface EmergencyData {
  idempotencyKey: string;
  amount: number;
  reason: string;
  categoryId?: string | null | undefined;
}

/**
 * D35: rút khẩn cấp = cộng `amount` vào hạn mức một danh mục chi của kỳ chứa hôm nay (movement
 * `adjustment` có lý do). Tổng tiết kiệm giảm đúng `amount` (phần "đã dành để tiêu" tăng); ghi khoản
 * chi vào danh mục đó sau này không trừ lần hai. Hết kỳ mà chưa tiêu thì tự về lại Tổng.
 */
export async function emergencyWithdraw(
  ex: Executor,
  d: EmergencyData,
  today: LocalDate,
  currency: Currency,
): Promise<{ movementId: string; replayed: boolean }> {
  const original = await ex
    .select({ id: s.budgetMovements.id })
    .from(s.budgetMovements)
    .where(eq(s.budgetMovements.idempotencyKey, d.idempotencyKey))
    .get();
  if (original) return { movementId: original.id, replayed: true };
  const period = await findPeriodContainingDate(ex, today);
  if (!period)
    throw new DomainError(
      "VALIDATION",
      "Kỳ này chưa có ngân sách. Đặt ngân sách ở trang Ngân sách rồi rút khẩn cấp.",
    );
  if (period.status === "closed")
    throw new DomainError("PERIOD_CLOSED", "Kỳ này đã chốt, không rút khẩn cấp vào được.");
  await assertSavingsAvailable(ex, today, d.amount, currency, "amount", "rút khẩn cấp");
  const categoryId = d.categoryId ?? (await namedCategoryId(ex, "expense", "Khẩn cấp", "one_off"));
  const res = await createBudgetAdjustment(ex, {
    periodId: period.id,
    period,
    categoryId,
    amount: d.amount,
    reason: `${EMERGENCY_REASON_PREFIX}${d.reason.trim()}`,
    idempotencyKey: d.idempotencyKey,
  });
  return { movementId: res.movement.id, replayed: res.replayed };
}

export async function emergencyWithdrawalVM(
  ex: Executor,
  movementId: string,
): Promise<EmergencyWithdrawalVM> {
  const list = await loadEmergencies(ex, 50);
  const found = list.find((e) => e.id === movementId);
  if (!found) throw new DomainError("NOT_FOUND", "Không tìm thấy lần rút khẩn cấp");
  return found;
}

/** D46: khóa của giao dịch điều chỉnh số dư gắn với một dòng bổ sung (trùng khóa ⇒ đã gắn). */
export const adjustmentLinkKey = (r: Pick<sv.SavingsAdjustmentRow, "id" | "idempotencyKey">) =>
  r.idempotencyKey ?? `savings-adjustment:${r.id}`;

const adjustmentVM = (r: sv.SavingsAdjustmentRow, linked = true): SavingsAdjustmentVM => ({
  id: r.id,
  date: r.date,
  amount: yen(r.amount),
  note: r.note,
  linked,
});

/** Các khóa (trong `keys`) đã có giao dịch tương ứng. */
async function linkedKeys(ex: Executor, keys: readonly string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const rows = await ex
    .select({ key: s.transactions.idempotencyKey })
    .from(s.transactions)
    .where(inArray(s.transactions.idempotencyKey, [...keys]));
  return new Set(rows.map((r) => r.key).filter((k): k is string => k !== null));
}

export async function savingsAvailable(ex: Executor, today: LocalDate): Promise<Yen> {
  return (await buildSavingsPoolVM(ex, today)).available;
}

/**
 * Chặn lấy quá Tiết kiệm tự do đang có (cho vay, rút khẩn cấp, lấy ra). Lỗi VALIDATION tiếng Việt kèm
 * số còn, như hũ D29.
 */
export async function assertSavingsAvailable(
  ex: Executor,
  today: LocalDate,
  amount: number,
  currency: Currency,
  field: string,
  what: string,
): Promise<void> {
  const available = await savingsAvailable(ex, today);
  if (amount <= available) return;
  const money = (v: number) => formatMoney(v, currency);
  throw new DomainError(
    "VALIDATION",
    available > 0
      ? `Tiết kiệm tự do chỉ còn ${money(available)}, không ${what} ${money(amount)} được.`
      : `Tiết kiệm tự do đang hết (${money(available)}), chưa ${what} được.`,
    { [field]: [`Tối đa ${money(Math.max(0, available))}`] },
    { available },
  );
}

// ---------------------------------------------------------------------------
// Ghi
// ---------------------------------------------------------------------------

export interface OpenBookData {
  idempotencyKey: string;
  name: string;
  amount: number;
  ratePercent: RatePpm;
  maturityDate?: LocalDate | null | undefined;
  earlyRatePercent?: RatePpm | null | undefined;
  compounding: sv.SavingsBookRow["compounding"];
  taxProfile: sv.SavingsBookRow["taxProfile"];
  openDate: LocalDate;
  note?: string | null | undefined;
}

export async function openSavingsBook(
  ex: Executor,
  d: OpenBookData,
): Promise<{ row: sv.SavingsBookRow; replayed: boolean }> {
  const original = await ex
    .select()
    .from(sv.savingsBooks)
    .where(eq(sv.savingsBooks.idempotencyKey, d.idempotencyKey))
    .get();
  if (original) return { row: original, replayed: true };
  // D44: sổ gửi là khoản riêng, không lấy từ Tiết kiệm tự do.
  const [row] = await ex
    .insert(sv.savingsBooks)
    .values({
      name: d.name,
      principal: d.amount,
      ratePpm: d.ratePercent,
      compounding: d.compounding,
      taxProfile: d.taxProfile,
      openDate: d.openDate,
      note: d.note ?? null,
      idempotencyKey: d.idempotencyKey,
      maturityDate: d.maturityDate ?? null,
      earlyRatePpm: d.earlyRatePercent ?? null,
    })
    .returning();
  return { row: row!, replayed: false };
}

/** D53: nhập/sửa kỳ hạn và lãi suất rút trước hạn (sổ đang gửi). */
export async function setSavingsBookTerms(
  ex: Executor,
  d: { id: string; maturityDate: LocalDate | null; earlyRatePercent: RatePpm | null },
): Promise<sv.SavingsBookRow> {
  const row = await liveBook(ex, d.id);
  if (row.closedDate !== null)
    throw new DomainError("CONFLICT", "Sổ đã rút, không sửa kỳ hạn được");
  if (d.maturityDate !== null && d.maturityDate <= row.openDate)
    throw new DomainError("VALIDATION", "Ngày đáo hạn phải sau ngày mở sổ", {
      maturityDate: ["Sau ngày mở sổ"],
    });
  const [updated] = await ex
    .update(sv.savingsBooks)
    .set({ maturityDate: d.maturityDate, earlyRatePpm: d.earlyRatePercent })
    .where(eq(sv.savingsBooks.id, d.id))
    .returning();
  return updated!;
}

async function liveBook(ex: Executor, id: string): Promise<sv.SavingsBookRow> {
  const row = await ex
    .select()
    .from(sv.savingsBooks)
    .where(and(eq(sv.savingsBooks.id, id), isNull(sv.savingsBooks.deletedAt)))
    .get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy sổ tiết kiệm");
  return row;
}

/** Rút sổ: giá trị sổ vào ngày rút (gốc + lãi sau thuế đã nhập) (sổ là khoản riêng, D44). */
export async function closeSavingsBook(
  ex: Executor,
  id: string,
  closeDate: LocalDate,
): Promise<{ row: sv.SavingsBookRow; replayed: boolean }> {
  const row = await liveBook(ex, id);
  if (row.closedDate !== null) return { row, replayed: true };
  if (closeDate < row.openDate)
    throw new DomainError("VALIDATION", "Ngày rút không được trước ngày mở sổ", {
      closeDate: ["Từ ngày mở sổ trở đi"],
    });
  // D53: rút trước hạn thì chỉ được lãi suất rút trước hạn.
  const { payout: value } = quoteWithdrawal(bookInput(row), bookTerms(row), closeDate);
  const [updated] = await ex
    .update(sv.savingsBooks)
    .set({ closedDate: closeDate, payout: value })
    .where(eq(sv.savingsBooks.id, id))
    .returning();
  return { row: updated!, replayed: false };
}

/** Xóa sổ nhập nhầm: như chưa từng mở (gốc về Tổng, không tính lãi). */
export async function deleteSavingsBook(ex: Executor, id: string): Promise<sv.SavingsBookRow> {
  const row = await liveBook(ex, id);
  const [updated] = await ex
    .update(sv.savingsBooks)
    .set({ deletedAt: Date.now() })
    .where(eq(sv.savingsBooks.id, id))
    .returning();
  return updated ?? row;
}

export interface AdjustData {
  idempotencyKey: string;
  amount: number;
  date: LocalDate;
  accountId: string;
  note?: string | null | undefined;
}

/** Ghi chú mặc định của giao dịch điều chỉnh khi bổ sung / lấy ra Tiết kiệm tự do. */
export const SAVINGS_ADJUST_NOTE_IN = "Bổ sung Tiết kiệm tự do";
export const SAVINGS_ADJUST_NOTE_OUT = "Lấy ra từ Tiết kiệm tự do";

/**
 * D44: bổ sung (+) hoặc lấy ra (−) Tiết kiệm tự do = ghi giao dịch điều chỉnh số dư vào tài khoản
 * đã chọn (số dư tài khoản đổi đúng số đó nên Tiết kiệm tự do đổi theo), kèm một dòng lịch sử.
 */
export async function adjustSavings(
  ex: Executor,
  d: AdjustData,
  today: LocalDate,
  currency: Currency,
): Promise<{ row: sv.SavingsAdjustmentRow; replayed: boolean }> {
  const original = await ex
    .select()
    .from(sv.savingsAdjustments)
    .where(eq(sv.savingsAdjustments.idempotencyKey, d.idempotencyKey))
    .get();
  if (original) return { row: original, replayed: true };
  if (d.amount < 0)
    await assertSavingsAvailable(ex, today, -d.amount, currency, "amount", "lấy ra");
  const base = d.amount > 0 ? SAVINGS_ADJUST_NOTE_IN : SAVINGS_ADJUST_NOTE_OUT;
  const note = d.note?.trim() ? `${base}: ${d.note.trim()}` : base;
  await createTransaction(ex, {
    type: "adjustment",
    date: d.date,
    amount: d.amount,
    accountId: d.accountId,
    merchant: null,
    note: note.slice(0, 200),
    splits: [],
    idempotencyKey: d.idempotencyKey,
  });
  const [row] = await ex
    .insert(sv.savingsAdjustments)
    .values({
      date: d.date,
      amount: d.amount,
      note: d.note ?? null,
      idempotencyKey: d.idempotencyKey,
    })
    .returning();
  return { row: row!, replayed: false };
}

/**
 * D46: ghi một dòng bổ sung cũ (chưa gắn tài khoản) vào tài khoản đã chọn bằng giao dịch điều chỉnh
 * số dư dùng khóa `adjustmentLinkKey`, nên gọi lại không ghi hai lần.
 */
export async function linkSavingsAdjustment(
  ex: Executor,
  d: { id: string; accountId: string },
  today: LocalDate,
  currency: Currency,
): Promise<{ row: sv.SavingsAdjustmentRow; replayed: boolean }> {
  const row = await ex
    .select()
    .from(sv.savingsAdjustments)
    .where(eq(sv.savingsAdjustments.id, d.id))
    .get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy khoản bổ sung");
  const key = adjustmentLinkKey(row);
  if ((await linkedKeys(ex, [key])).size > 0) return { row, replayed: true };
  if (row.amount < 0)
    await assertSavingsAvailable(ex, today, -row.amount, currency, "id", "lấy ra");
  const base = row.amount > 0 ? SAVINGS_ADJUST_NOTE_IN : SAVINGS_ADJUST_NOTE_OUT;
  const note = row.note?.trim() ? `${base}: ${row.note.trim()}` : base;
  await createTransaction(ex, {
    type: "adjustment",
    date: row.date,
    amount: row.amount,
    accountId: d.accountId,
    merchant: null,
    note: note.slice(0, 200),
    splits: [],
    idempotencyKey: key,
  });
  return { row, replayed: false };
}

export { adjustmentVM as savingsAdjustmentVM };

// ---------------------------------------------------------------------------
// D53: quỹ khẩn cấp = 20 % Tiết kiệm tự do
// ---------------------------------------------------------------------------

export const EMERGENCY_REASON_MIN = 5;
const EMERGENCY_LOG_MAX = 60;

export interface EmergencyLogEntry {
  date: LocalDate;
  /** Thao tác (Lấy ra, Rút khẩn cấp, Cho vay, Nạp quỹ, Tăng hạn mức, Gửi về nhà…). */
  what: string;
  /** Tổng lấy khỏi Tiết kiệm tự do. */
  amount: number;
  /** Phần lấn vào quỹ khẩn cấp. */
  intoReserve: number;
  reason: string;
  at: number;
}

export async function readEmergencyLog(ex: Executor): Promise<EmergencyLogEntry[]> {
  const v = await readServerValue<EmergencyLogEntry[]>(ex, SERVER_KEYS.emergencyLog);
  return Array.isArray(v) ? v : [];
}

/**
 * D53: chạy `fn` (thao tác có thể làm giảm Tiết kiệm tự do) trong cùng transaction; sau đó nếu phần
 * lấy ra vượt phần dùng tự do (80 % của Tiết kiệm tự do trước thao tác) thì bắt buộc có lý do —
 * thiếu thì ném lỗi (transaction hủy, chưa ghi gì) để form hỏi lý do; có thì ghi nhật ký.
 */
export async function withReserveGuard<T>(
  ex: Executor,
  today: LocalDate,
  currency: Currency,
  reason: string | null | undefined,
  what: string,
  fn: () => Promise<T>,
): Promise<T> {
  const before = await savingsAvailable(ex, today);
  const result = await fn();
  const after = await savingsAvailable(ex, today);
  const take = before - after;
  if (take <= 0) return result;
  const t = reserveTouch(before, take);
  if (t.intoReserve <= 0) return result;
  const money = (v: number) => formatMoney(v, currency);
  const r = reason?.trim() ?? "";
  if (r.length < EMERGENCY_REASON_MIN) {
    throw new DomainError(
      "VALIDATION",
      `${what} ${money(take)} sẽ lấn vào quỹ khẩn cấp ${money(t.intoReserve)} (quỹ khẩn cấp luôn là ${EMERGENCY_RESERVE_PCT}% Tiết kiệm tự do = ${money(t.reserve)}). Cho biết lý do để tiếp tục.`,
      { emergencyReason: [`Nhập lý do (ít nhất ${EMERGENCY_REASON_MIN} ký tự)`] },
      { needsReason: true, reserve: t.reserve, spendable: t.spendable, intoReserve: t.intoReserve },
    );
  }
  const log = await readEmergencyLog(ex);
  await writeServerValue(
    ex,
    SERVER_KEYS.emergencyLog,
    [
      { date: today, what, amount: take, intoReserve: t.intoReserve, reason: r, at: Date.now() },
      ...log,
    ].slice(0, EMERGENCY_LOG_MAX),
  );
  return result;
}
