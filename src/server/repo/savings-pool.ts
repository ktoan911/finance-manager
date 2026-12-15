/**
 * D33: Tổng tiết kiệm và sổ gửi. Đọc tính khi đọc (D19), ghi chỉ chạm hai bảng `savings_books`,
 * `savings_adjustments` (không giao dịch, không số dư tài khoản, không sổ cái ngân sách).
 */
import { and, desc, eq, isNull, like, sql } from "drizzle-orm";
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
import {
  committedSpending,
  currentPeriodContribution,
  advanceFunded,
  emergencyReserved,
  poolAfterLimitChange,
  savingsBookProjections,
  savingsBookValue,
  savingsPoolAvailable,
  type SavingsBookInput,
} from "@/domain/savings-pool";
import type { RatePpm } from "@/domain/savings";
import type { Executor } from "./executor";
import { computePeriodBudget, createBudgetAdjustment } from "./budget";
import { totalHeld } from "./goals";
import { loadLentOutNet, namedCategoryId } from "./loans";
import { findPeriodContainingDate } from "./periods";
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

const bookInput = (row: sv.SavingsBookRow): SavingsBookInput => ({
  principal: row.principal,
  ratePpm: row.ratePpm as RatePpm,
  compounding: row.compounding,
  taxProfile: row.taxProfile,
  openDate: row.openDate,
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
  };
}

// ---------------------------------------------------------------------------
// Tổng tiết kiệm
// ---------------------------------------------------------------------------

/**
 * D39: Tiết kiệm tự do trước/sau khi hạn mức (sau điều chỉnh) của một danh mục đổi `delta`. Chỉ kỳ
 * hiện tại ảnh hưởng ngay; kỳ khác trả `affects: false`.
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
  if (!cur || cur.start !== input.periodStart || input.delta === 0) {
    return {
      affects: Boolean(cur && cur.start === input.periodStart),
      before: vm.available,
      after: vm.available,
    };
  }
  const period = await findPeriodContainingDate(ex, cur.start);
  if (!period) return { affects: false, before: vm.available, after: vm.available };
  const comp = await computePeriodBudget(ex, period);
  const line = comp.lines.find((l) => l.categoryId === input.categoryId);
  const after = poolAfterLimitChange({
    available: vm.available,
    income: cur.income,
    committed: cur.committed,
    spent: cur.spent,
    emergencyReserved: cur.emergencyReserved,
    contribution: cur.contribution,
    line: {
      adjustedLimit: line?.adjustedLimit ?? 0,
      spent: line?.spent ?? 0,
      advanceIn: line?.advanceIn ?? 0,
    },
    delta: input.delta,
    source: input.source ?? "savings",
  });
  return { affects: true, before: vm.available, after: yen(after) };
}

export async function buildSavingsPoolVM(ex: Executor, today: LocalDate): Promise<SavingsPoolVM> {
  const ds = await loadDataSet(ex, today, (c) => {
    const p = resolvePeriod(c, today);
    return { start: p.shape.start, endExclusive: p.shape.endExclusive };
  });
  const tomorrow = addDays(today, 1);
  const pastStarts = ds.periods.map((p) => p.start as LocalDate).filter((d) => d <= today);
  const firstStart = pastStarts.length > 0 ? pastStarts.reduce((a, b) => (a <= b ? a : b)) : null;
  const period = resolvePeriod(ds, today);
  const current = period.row;

  let fromPastPeriods = 0;
  let currentPeriod: SavingsPoolVM["breakdown"]["currentPeriod"] = null;
  if (firstStart !== null) {
    const pastEnd = current ? (current.start as LocalDate) : tomorrow;
    const past = await incomeAndSpending(ex, firstStart, pastEnd);
    fromPastPeriods = past.income - past.spent;
    if (current) {
      const start = current.start as LocalDate;
      const now = await incomeAndSpending(ex, start, tomorrow);
      const computation = computeBudget(ds, period);
      const catLines = computation.lines.filter((l) => l.categoryId !== null);
      // D40: phần lấy từ kỳ sau (ứng kỳ sau) không trừ Tiết kiệm tự do kỳ này.
      const advanced = advanceFunded(catLines);
      const committed =
        committedSpending(
          catLines.map((l) => ({ adjustedLimit: l.adjustedLimit, spent: l.spent })),
          now.spent,
        ) - advanced;
      const emergencyByCategory = new Map<string, number>();
      for (const m of ds.movementRows) {
        if (
          m.kind === "adjustment" &&
          m.toPeriodId === current.id &&
          m.toCategoryId !== null &&
          m.reason.startsWith(EMERGENCY_REASON_PREFIX) &&
          !ds.movementRows.some((r) => r.reversesMovementId === m.id)
        ) {
          emergencyByCategory.set(
            m.toCategoryId,
            (emergencyByCategory.get(m.toCategoryId) ?? 0) + m.amount,
          );
        }
      }
      const reserved = emergencyReserved(
        computation.lines
          .filter((l) => l.categoryId !== null)
          .map((l) => ({
            emergency: emergencyByCategory.get(l.categoryId!) ?? 0,
            adjustedLimit: l.adjustedLimit,
            spent: l.spent,
          })),
      );
      currentPeriod = {
        start,
        endExclusive: current.endExclusive as LocalDate,
        income: yen(now.income),
        committed: yen(committed),
        spent: yen(now.spent),
        emergencyReserved: yen(reserved),
        advancedFromNext: yen(advanced),
        contribution: yen(currentPeriodContribution(now.income, committed, now.spent, reserved)),
      };
    }
  }

  const [bookRows, adjustmentRows, adjustmentSum, lentOut, goalsHeld] = await Promise.all([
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
    ex.all<{ total: number | null }>(sql`SELECT SUM(amount) AS total FROM savings_adjustments`),
    loadLentOutNet(ex, today),
    totalHeld(ex),
  ]);
  const emergencies = await loadEmergencies(ex);
  const books = bookRows.map((r) => savingsBookVM(r, today));
  const open = books.filter((b) => b.closedDate === null);
  const closed = books.filter((b) => b.closedDate !== null).reverse();
  const openBooksPrincipal = open.reduce((t, b) => t + b.principal, 0);
  const openBooksValue = open.reduce((t, b) => t + b.valueToday, 0);
  const closedBooksGain = closed.reduce((t, b) => t + (b.payout ?? 0) - b.principal, 0);
  const adjustments = Number(adjustmentSum[0]?.total ?? 0);
  const available = savingsPoolAvailable({
    fromPastPeriods,
    currentPeriod: currentPeriod?.contribution ?? 0,
    adjustments,
    openBooksPrincipal,
    closedBooksGain,
    lentOut,
    goalsHeld,
  });
  return {
    today,
    available,
    totalWithBooks: yen(available + openBooksValue + goalsHeld),
    hasBudget: firstStart !== null,
    breakdown: {
      fromPastPeriods: yen(fromPastPeriods),
      currentPeriod,
      adjustments: yen(adjustments),
      openBooksPrincipal: yen(openBooksPrincipal),
      openBooksValue: yen(openBooksValue),
      closedBooksGain: yen(closedBooksGain),
      lentOut: yen(lentOut),
      goalsHeld: yen(goalsHeld),
    },
    books: open,
    closedBooks: closed,
    adjustments: adjustmentRows.map(adjustmentVM),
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

const adjustmentVM = (r: sv.SavingsAdjustmentRow): SavingsAdjustmentVM => ({
  id: r.id,
  date: r.date,
  amount: yen(r.amount),
  note: r.note,
});

export async function savingsAvailable(ex: Executor, today: LocalDate): Promise<Yen> {
  return (await buildSavingsPoolVM(ex, today)).available;
}

/**
 * Chặn lấy quá Tổng tiết kiệm đang có (mở sổ, cho vay, rút ra dùng). Lỗi VALIDATION tiếng Việt kèm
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
      ? `Tổng tiết kiệm chỉ còn ${money(available)}, không ${what} ${money(amount)} được.`
      : `Tổng tiết kiệm đang hết (${money(available)}), chưa ${what} được.`,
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
  compounding: sv.SavingsBookRow["compounding"];
  taxProfile: sv.SavingsBookRow["taxProfile"];
  openDate: LocalDate;
  note?: string | null | undefined;
}

export async function openSavingsBook(
  ex: Executor,
  d: OpenBookData,
  today: LocalDate,
  currency: Currency,
): Promise<{ row: sv.SavingsBookRow; replayed: boolean }> {
  const original = await ex
    .select()
    .from(sv.savingsBooks)
    .where(eq(sv.savingsBooks.idempotencyKey, d.idempotencyKey))
    .get();
  if (original) return { row: original, replayed: true };
  await assertSavingsAvailable(ex, today, d.amount, currency, "amount", "trích");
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
    })
    .returning();
  return { row: row!, replayed: false };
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

/** Rút sổ: giá trị sổ vào ngày rút (gốc + lãi sau thuế đã nhập) về Tổng tiết kiệm. */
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
  const { value } = savingsBookValue(bookInput(row), closeDate);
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
  note?: string | null | undefined;
}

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

export { adjustmentVM as savingsAdjustmentVM };
