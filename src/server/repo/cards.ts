/**
 * Thẻ tín dụng (D13.1, D13.3): lịch thẻ có hiệu lực theo thời gian, kỳ sao kê, nghĩa vụ và kế
 * hoạch trả thẻ. Mọi phép tính qua `src/domain/planning/card-statement.ts`.
 *
 * - Nghĩa vụ kỳ = Σ chi − Σ hoàn trên thẻ có ngày mua trong kỳ (+ khoản mua thẻ dự kiến
 *   `planned_items` trên tài khoản thẻ); khoản trả = transfer → thẻ, phân tay trước rồi FIFO.
 * - Mỗi kỳ còn nợ có MỘT khoản kế hoạch trả (`card_statements.planned_item_id`) trên tài khoản trả,
 *   ngày = ngày trích. Mua bằng thẻ không vào dự báo thanh khoản (thẻ ngoài phạm vi D7), nên không
 *   tính trùng khoản mua và khoản trả.
 * - D13.3: đổi lịch chỉ sinh lại ngày của kế hoạch CHƯA khớp có ngày ≥ ngày hiệu lực; khoản đã khớp
 *   và khoản đã qua giữ ngày. Số tiền của khoản chưa khớp luôn theo "còn phải trả" hiện tại.
 */
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import * as p from "@/db/planning-schema";
import * as s from "@/db/schema";
import { addDays, minDate, type DateRange, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { yen, type Yen } from "@/domain/money";
import {
  OPENING_KEY,
  cardPaymentPlans,
  computeStatementObligations,
  listStatementPeriods,
  shouldRegeneratePaymentPlan,
  validateCardSchedule,
  type CardCharge,
  type CardPayment,
  type CardScheduleVersion,
  type ObligationsResult,
  type StatementPeriod,
} from "@/domain/planning";
import { formatRangeVi } from "@/domain/dates";
import type { Executor } from "./executor";
import { domainGuard } from "./recurring";

/** Liệt kê kỳ tới hết bao nhiêu ngày sau hôm nay (đủ hai kỳ kế tiếp). */
const FUTURE_DAYS = 70;

export interface CardContext {
  card: s.AccountRow;
  schedules: p.CardScheduleRow[];
  versions: CardScheduleVersion[];
  statements: p.CardStatementRow[];
  allocations: p.CardPaymentAllocationRow[];
  /** Giao dịch còn hiệu lực chạm thẻ (chi/hoàn trên thẻ, chuyển vào/ra thẻ). */
  transactions: s.TransactionRow[];
  /** Khoản mua thẻ dự kiến (planned_items trên tài khoản thẻ, còn `planned`). */
  plannedPurchases: s.PlannedItemRow[];
}

export interface CardComputation {
  periods: StatementPeriod[];
  obligations: ObligationsResult;
}

export async function loadCardContext(ex: Executor, cardId: string): Promise<CardContext> {
  const card = await ex.select().from(s.accounts).where(eq(s.accounts.id, cardId)).get();
  if (!card) throw new DomainError("NOT_FOUND", "Không tìm thấy tài khoản");
  if (card.type !== "credit_card")
    throw new DomainError("VALIDATION", "Tài khoản này không phải thẻ tín dụng");
  const [schedules, statements, transactions, plannedPurchases] = await Promise.all([
    ex
      .select()
      .from(p.cardSchedules)
      .where(eq(p.cardSchedules.cardAccountId, cardId))
      .orderBy(asc(p.cardSchedules.effectiveFrom)),
    ex
      .select()
      .from(p.cardStatements)
      .where(eq(p.cardStatements.cardAccountId, cardId))
      .orderBy(asc(p.cardStatements.statementCloseDate)),
    ex
      .select()
      .from(s.transactions)
      .where(
        and(
          isNull(s.transactions.deletedAt),
          or(eq(s.transactions.accountId, cardId), eq(s.transactions.toAccountId, cardId)),
        ),
      ),
    ex
      .select()
      .from(s.plannedItems)
      .where(
        and(
          eq(s.plannedItems.accountId, cardId),
          eq(s.plannedItems.status, "planned"),
          eq(s.plannedItems.direction, "out"),
        ),
      ),
  ]);
  const paymentIds = transactions.filter((t) => t.toAccountId === cardId).map((t) => t.id);
  const allocations = paymentIds.length
    ? await ex
        .select()
        .from(p.cardPaymentAllocations)
        .where(inArray(p.cardPaymentAllocations.paymentTransactionId, paymentIds))
    : [];
  return {
    card,
    schedules,
    versions: schedules.map((x) => ({
      closingDay: x.closingDay,
      paymentDay: x.paymentDay,
      paymentMonth: x.paymentMonth,
      effectiveFrom: x.effectiveFrom,
    })),
    statements,
    allocations,
    transactions,
    plannedPurchases,
  };
}

/** Khoảng kỳ cần xét: từ ngày mở thẻ / giao dịch sớm nhất tới hôm nay + 70 ngày. */
function coverage(ctx: CardContext, today: LocalDate): DateRange {
  let start = ctx.card.openingDate;
  for (const t of ctx.transactions) start = minDate(start, t.date);
  return { start, endExclusive: addDays(today, FUTURE_DAYS) };
}

/** Kỳ sao kê (đã áp ngày trích sửa tay) + nghĩa vụ. `null` nếu thẻ chưa có lịch. */
export function computeCard(
  ctx: CardContext,
  today: LocalDate,
  opts: {
    includePlannedPurchases?: boolean;
    /** Thử bộ phân bổ tay mới cho một khoản trả (kiểm trước khi ghi). */
    manualOverride?: { paymentId: string; allocations: { statementKey: string; amount: Yen }[] };
  } = {},
): CardComputation | null {
  if (ctx.versions.length === 0) return null;
  const stored = new Map(ctx.statements.map((x) => [x.statementCloseDate as string, x]));
  const periods = domainGuard(() => listStatementPeriods(ctx.versions, coverage(ctx, today))).map(
    (period) => {
      const row = stored.get(period.closeDate);
      return row?.dueDateOverridden ? { ...period, paymentDate: row.paymentDueDate } : period;
    },
  );
  const keyOfStatement = new Map(ctx.statements.map((x) => [x.id, x.statementCloseDate as string]));
  const charges: CardCharge[] = [];
  const payments: CardPayment[] = [];
  for (const t of ctx.transactions) {
    if (t.accountId === ctx.card.id && (t.type === "expense" || t.type === "refund")) {
      charges.push({ id: t.id, date: t.date, amount: yen(t.amount), kind: t.type });
    } else if (t.type === "transfer" && t.toAccountId === ctx.card.id) {
      const manual =
        opts.manualOverride && opts.manualOverride.paymentId === t.id
          ? opts.manualOverride.allocations
          : ctx.allocations
              .filter((a) => a.paymentTransactionId === t.id)
              .map((a) => ({
                statementKey: a.statementId
                  ? (keyOfStatement.get(a.statementId) ?? "?")
                  : OPENING_KEY,
                amount: yen(a.amount),
              }));
      payments.push({ id: t.id, date: t.date, amount: yen(t.amount), manualAllocations: manual });
    } else if (t.type === "transfer" && t.accountId === ctx.card.id) {
      // Rút/chuyển từ thẻ (ứng tiền mặt) làm tăng dư nợ như một khoản chi.
      charges.push({ id: t.id, date: t.date, amount: yen(t.amount), kind: "expense" });
    }
  }
  if (opts.includePlannedPurchases !== false) {
    for (const pl of ctx.plannedPurchases) {
      charges.push({ id: `plan:${pl.id}`, date: pl.date, amount: yen(pl.amount), kind: "expense" });
    }
  }
  const openingDebt = ctx.card.openingBalance < 0 ? yen(-ctx.card.openingBalance) : undefined;
  const obligations = domainGuard(() =>
    computeStatementObligations({
      statements: periods,
      charges,
      payments,
      ...(openingDebt ? { openingDebt } : {}),
      today,
    }),
  );
  return { periods, obligations };
}

export function paymentPlanLabel(cardName: string, period: StatementPeriod): string {
  return `Thanh toán ${cardName} · kỳ ${formatRangeVi(period.range)}`;
}

/** Lịch đang hiệu lực cho một ngày chốt. */
function versionFor(ctx: CardContext, closeDate: LocalDate): p.CardScheduleRow {
  let chosen = ctx.schedules[0]!;
  for (const x of ctx.schedules) if (x.effectiveFrom <= closeDate) chosen = x;
  return chosen;
}

export interface CardSyncResult {
  statements: number;
  plansCreated: number;
  plansUpdated: number;
  plansCancelled: number;
}

/**
 * Đồng bộ `card_statements` và kế hoạch trả của một thẻ. Idempotent (UNIQUE(card, close date),
 * UNIQUE(planned_item_id)).
 */
export async function syncCardStatements(
  ex: Executor,
  cardId: string,
  today: LocalDate,
): Promise<CardSyncResult> {
  const result: CardSyncResult = {
    statements: 0,
    plansCreated: 0,
    plansUpdated: 0,
    plansCancelled: 0,
  };
  const ctx = await loadCardContext(ex, cardId);
  const comp = computeCard(ctx, today);
  if (!comp) return result;
  const byKey = new Map(comp.obligations.obligations.map((o) => [o.key, o]));
  const plans = new Map(cardPaymentPlans(comp.obligations).map((x) => [x.statementKey, x]));
  const latestEffective = ctx.schedules.at(-1)!.effectiveFrom;

  for (const period of comp.periods) {
    const version = versionFor(ctx, period.closeDate);
    let row = ctx.statements.find((x) => x.statementCloseDate === period.closeDate);
    if (!row) {
      [row] = await ex
        .insert(p.cardStatements)
        .values({
          cardAccountId: cardId,
          scheduleId: version.id,
          start: period.range.start,
          endExclusive: period.range.endExclusive,
          statementCloseDate: period.closeDate,
          paymentDueDate: period.paymentDate,
          isTransitional: period.transitional,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) {
        row = await ex
          .select()
          .from(p.cardStatements)
          .where(
            and(
              eq(p.cardStatements.cardAccountId, cardId),
              eq(p.cardStatements.statementCloseDate, period.closeDate),
            ),
          )
          .get();
      }
      result.statements += 1;
    } else {
      await ex
        .update(p.cardStatements)
        .set({
          scheduleId: version.id,
          start: period.range.start,
          endExclusive: period.range.endExclusive,
          isTransitional: period.transitional,
          ...(row.dueDateOverridden ? {} : { paymentDueDate: period.paymentDate }),
        })
        .where(eq(p.cardStatements.id, row.id));
    }
    const statement = row!;
    const obligation = byKey.get(period.closeDate);
    if (statement.status === "open" && obligation?.closed) {
      await ex
        .update(p.cardStatements)
        .set({ status: "closed", closedAt: Date.now(), closedObligation: obligation.due })
        .where(eq(p.cardStatements.id, statement.id));
    }

    const plan = plans.get(period.closeDate);
    const item = statement.plannedItemId
      ? await ex
          .select()
          .from(s.plannedItems)
          .where(eq(s.plannedItems.id, statement.plannedItemId))
          .get()
      : undefined;
    if (plan) {
      if (!item || item.status === "cancelled") {
        const [created] = await ex
          .insert(s.plannedItems)
          .values({
            date: plan.date,
            direction: "out",
            amount: plan.amount,
            accountId: version.paymentAccountId,
            categoryId: null,
            label: paymentPlanLabel(ctx.card.name, period),
            status: "planned",
          })
          .returning();
        await ex
          .update(p.cardStatements)
          .set({ plannedItemId: created!.id })
          .where(eq(p.cardStatements.id, statement.id));
        result.plansCreated += 1;
      } else if (item.status === "planned") {
        const regenerate = shouldRegeneratePaymentPlan(
          { date: item.date as LocalDate, matched: false },
          minDate(today, latestEffective),
        );
        if (item.amount !== plan.amount || (regenerate && item.date !== plan.date)) {
          await ex
            .update(s.plannedItems)
            .set({
              amount: plan.amount,
              ...(regenerate ? { date: plan.date, accountId: version.paymentAccountId } : {}),
            })
            .where(eq(s.plannedItems.id, item.id));
          result.plansUpdated += 1;
        }
      }
    } else if (item?.status === "planned") {
      // Kỳ đã trả đủ hoặc không có nghĩa vụ: khoản dự kiến rời dự báo.
      await ex
        .update(s.plannedItems)
        .set({ status: "cancelled" })
        .where(eq(s.plannedItems.id, item.id));
      result.plansCancelled += 1;
    }
  }
  return result;
}

export async function syncAllCards(ex: Executor, today: LocalDate): Promise<void> {
  const cards = await ex
    .selectDistinct({ id: p.cardSchedules.cardAccountId })
    .from(p.cardSchedules);
  for (const c of cards) await syncCardStatements(ex, c.id, today);
}

// ---------------------------------------------------------------------------
// Ghi
// ---------------------------------------------------------------------------

export async function setSchedule(
  ex: Executor,
  d: {
    cardAccountId: string;
    closingDay: number;
    paymentDay: number;
    paymentMonth: "same_month" | "next_month";
    paymentAccountId: string;
    effectiveFrom: LocalDate;
  },
  today: LocalDate,
): Promise<CardSyncResult> {
  await loadCardContext(ex, d.cardAccountId);
  const issues = validateCardSchedule(d);
  if (issues.length > 0) {
    const fieldErrors: Record<string, string[]> = {};
    for (const i of issues) (fieldErrors[i.path ?? "_form"] ??= []).push(i.message);
    throw new DomainError("VALIDATION", "Lịch thẻ chưa hợp lệ", fieldErrors);
  }
  const pay = await ex.select().from(s.accounts).where(eq(s.accounts.id, d.paymentAccountId)).get();
  if (!pay || !pay.includeInCashflow || pay.archivedAt !== null)
    throw new DomainError("VALIDATION", "Lịch thẻ chưa hợp lệ", {
      paymentAccountId: ["Chọn tài khoản thanh khoản đang dùng để trả thẻ"],
    });
  const values = {
    closingDay: d.closingDay,
    paymentDay: d.paymentDay,
    paymentMonth: d.paymentMonth,
    paymentAccountId: d.paymentAccountId,
  };
  await ex
    .insert(p.cardSchedules)
    .values({ cardAccountId: d.cardAccountId, effectiveFrom: d.effectiveFrom, ...values })
    .onConflictDoUpdate({
      target: [p.cardSchedules.cardAccountId, p.cardSchedules.effectiveFrom],
      set: values,
    });
  return syncCardStatements(ex, d.cardAccountId, today);
}

async function statementById(ex: Executor, id: string) {
  const row = await ex.select().from(p.cardStatements).where(eq(p.cardStatements.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy kỳ sao kê");
  return row;
}

export async function overrideDueDate(
  ex: Executor,
  statementId: string,
  paymentDueDate: LocalDate | null,
  today: LocalDate,
): Promise<string> {
  const row = await statementById(ex, statementId);
  if (paymentDueDate !== null && paymentDueDate <= row.statementCloseDate)
    throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
      paymentDueDate: ["Ngày trích phải sau ngày chốt"],
    });
  await ex
    .update(p.cardStatements)
    .set(
      paymentDueDate === null
        ? { dueDateOverridden: false }
        : { dueDateOverridden: true, paymentDueDate },
    )
    .where(eq(p.cardStatements.id, statementId));
  if (row.plannedItemId && paymentDueDate !== null) {
    await ex
      .update(s.plannedItems)
      .set({ date: paymentDueDate })
      .where(and(eq(s.plannedItems.id, row.plannedItemId), eq(s.plannedItems.status, "planned")));
  }
  await syncCardStatements(ex, row.cardAccountId, today);
  if (row.plannedItemId && paymentDueDate === null) {
    const fresh = await statementById(ex, statementId);
    await ex
      .update(s.plannedItems)
      .set({ date: fresh.paymentDueDate })
      .where(and(eq(s.plannedItems.id, row.plannedItemId), eq(s.plannedItems.status, "planned")));
  }
  return row.cardAccountId;
}

export async function setManualAllocations(
  ex: Executor,
  d: {
    paymentTransactionId: string;
    allocations: { statementId: string | null; amount: number }[];
  },
  today: LocalDate,
): Promise<string> {
  const tx = await ex
    .select()
    .from(s.transactions)
    .where(and(eq(s.transactions.id, d.paymentTransactionId), isNull(s.transactions.deletedAt)))
    .get();
  if (!tx) throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch");
  if (tx.type !== "transfer" || !tx.toAccountId)
    throw new DomainError("VALIDATION", "Chỉ phân bổ được khoản chuyển trả thẻ");
  const ctx = await loadCardContext(ex, tx.toAccountId);
  const total = d.allocations.reduce((sum, a) => sum + a.amount, 0);
  if (total > tx.amount)
    throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
      allocations: ["Tổng phân bổ vượt số tiền đã trả"],
    });
  const keyed: { statementKey: string; amount: Yen }[] = [];
  for (const a of d.allocations) {
    if (a.statementId === null) {
      keyed.push({ statementKey: OPENING_KEY, amount: yen(a.amount) });
      continue;
    }
    const st = ctx.statements.find((x) => x.id === a.statementId);
    if (!st)
      throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
        allocations: ["Kỳ sao kê không thuộc thẻ này"],
      });
    keyed.push({ statementKey: st.statementCloseDate, amount: yen(a.amount) });
  }
  const check = computeCard(ctx, today, {
    manualOverride: { paymentId: tx.id, allocations: keyed },
  });
  const issue = check?.obligations.issues.find((i) => i.code.startsWith("manual_"));
  if (issue) throw new DomainError("VALIDATION", issue.message, { allocations: [issue.message] });

  await ex
    .delete(p.cardPaymentAllocations)
    .where(eq(p.cardPaymentAllocations.paymentTransactionId, tx.id));
  for (const a of d.allocations) {
    await ex
      .insert(p.cardPaymentAllocations)
      .values({ paymentTransactionId: tx.id, statementId: a.statementId, amount: a.amount });
  }
  await syncCardStatements(ex, tx.toAccountId, today);
  return tx.toAccountId;
}

export async function linkPlannedItem(
  ex: Executor,
  statementId: string,
  plannedItemId: string,
  today: LocalDate,
): Promise<string> {
  const row = await statementById(ex, statementId);
  if (row.plannedItemId === plannedItemId) return row.cardAccountId;
  const item = await ex
    .select()
    .from(s.plannedItems)
    .where(eq(s.plannedItems.id, plannedItemId))
    .get();
  if (!item) throw new DomainError("NOT_FOUND", "Không tìm thấy khoản kế hoạch");
  const account = await ex.select().from(s.accounts).where(eq(s.accounts.id, item.accountId)).get();
  if (item.status !== "planned" || item.direction !== "out" || !account?.includeInCashflow)
    throw new DomainError(
      "VALIDATION",
      "Chỉ liên kết được khoản chi kế hoạch còn hiệu lực trên tài khoản thanh khoản",
    );
  const other = await ex
    .select()
    .from(p.cardStatements)
    .where(eq(p.cardStatements.plannedItemId, plannedItemId))
    .get();
  if (other) throw new DomainError("CONFLICT", "Khoản kế hoạch đã gắn với kỳ sao kê khác");
  if (row.plannedItemId) {
    await ex
      .update(s.plannedItems)
      .set({ status: "cancelled" })
      .where(and(eq(s.plannedItems.id, row.plannedItemId), eq(s.plannedItems.status, "planned")));
  }
  await ex
    .update(p.cardStatements)
    .set({ plannedItemId })
    .where(eq(p.cardStatements.id, statementId));
  await syncCardStatements(ex, row.cardAccountId, today);
  return row.cardAccountId;
}

export async function cardIdOfStatement(ex: Executor, statementId: string) {
  return (await statementById(ex, statementId)).cardAccountId;
}
