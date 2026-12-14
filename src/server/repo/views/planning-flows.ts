/**
 * Phần Đợt 2 của dòng tiền (D7, D13, D14.1), chỉ đọc:
 * - Tiền giữ cho quỹ (`computeGoalReserve`): đã trừ `goal_spendings`, đã gồm rollover `to_goal`.
 * - Lần định kỳ chưa được sinh thành `planned_items` → khoản "ảo" trong dự báo. Không trùng với lần
 *   đã sinh: so theo `occurrenceKey` (UNIQUE ở `recurring_occurrences`).
 * - Trả thẻ theo kỳ sao kê: số "còn phải trả" tính lại từ giao dịch thật (đã trừ phần đã trả, kể cả
 *   trả một phần), ghi đè số tiền của kế hoạch trả thẻ đang `planned`; kỳ còn nợ mà chưa có kế
 *   hoạch → khoản ảo. Lần quẹt thẻ không bao giờ vào dòng tiền (thẻ không thuộc thanh khoản), nên
 *   không tính trùng.
 * - Trả nợ (D27): lần đến hạn của khoản đang nợ, số đã trừ mọi lần đã trả (kể cả ghi trước cho ngày
 *   tương lai, vốn đã vào dự báo dưới dạng giao dịch) → không tính trùng.
 */
import * as p from "@/db/planning-schema";
import { computeGoalReserve, type GoalReserve, type PlannedFlow } from "@/domain/cashflow";
import { addDays, type LocalDate } from "@/domain/dates";
import { yen, type Yen } from "@/domain/money";
import { expandRecurrence, openingDebtStatement, OPENING_KEY } from "@/domain/planning";
import { computeCard, loadCardContext, paymentPlanLabel } from "../cards";
import type { Executor } from "../executor";
import { loadLoanFlows } from "../loans";
import { loadRules } from "../recurring";
import type { CoreData } from "./dataset";

export interface CardPaymentFlow {
  cardAccountId: string;
  cardName: string;
  statementKey: string;
  statementStart: LocalDate;
  statementEndExclusive: LocalDate;
  closeDate: LocalDate;
  dueDate: LocalDate;
  paymentAccountId: string;
  due: Yen;
  paid: Yen;
  outstanding: Yen;
  closed: boolean;
  overdue: boolean;
  settlement: "nothing_due" | "unpaid" | "partial" | "paid";
  /** Kế hoạch trả thẻ đang `planned` (số tiền đã ghi đè bằng `outstanding`); null nếu là khoản ảo. */
  plannedItemId: string | null;
  /** `true` khi còn phải trả mà chưa có kế hoạch: khoản ảo trong dự báo. */
  virtual: boolean;
}

export interface VirtualOccurrence {
  occurrenceKey: string;
  ruleId: string;
  ruleName: string;
  date: LocalDate;
  originalDate: LocalDate;
  direction: "in" | "out";
  amount: Yen;
  accountId: string;
  categoryId: string | null;
  confirmed: boolean;
}

export interface CashflowPlanning {
  goalReserve: GoalReserve;
  /** D19: số tiền tính khi đọc của kế hoạch trả thẻ đang `planned` (0 = đã trả đủ, rời dự báo). */
  plannedAmountOverrides: Map<string, Yen>;
  /** `plannedFlows` của core sau khi ghi đè trả thẻ + khoản ảo (định kỳ, trả thẻ). */
  plannedFlows: PlannedFlow[];
  cardPayments: CardPaymentFlow[];
  virtualOccurrences: VirtualOccurrence[];
}

/** Ngưỡng hiển thị kỳ sao kê đã qua (để thấy kỳ vừa trả xong). */
const CARD_LOOKBACK_DAYS = 31;

export async function loadCashflowPlanning(
  ex: Executor,
  core: CoreData,
  today: LocalDate,
  horizonEndExclusive: LocalDate,
): Promise<CashflowPlanning> {
  const [spendings, rules, occurrenceKeys, cardIds] = await Promise.all([
    ex
      .select({ goalId: p.goalSpendings.goalId, amount: p.goalSpendings.amount })
      .from(p.goalSpendings),
    loadRules(ex),
    ex.select({ key: p.recurringOccurrences.occurrenceKey }).from(p.recurringOccurrences),
    ex.selectDistinct({ id: p.cardSchedules.cardAccountId }).from(p.cardSchedules),
  ]);
  const goalReserve = computeGoalReserve(core.movements, spendings);

  // --- Định kỳ: lần chưa sinh trong [hôm nay, hết tầm dự báo) ---
  const generated = new Set(occurrenceKeys.map((r) => r.key));
  const virtualOccurrences: VirtualOccurrence[] = [];
  if (horizonEndExclusive > today) {
    for (const loaded of rules) {
      if (loaded.row.archivedAt !== null) continue;
      const occs = expandRecurrence(loaded.rule, {
        start: today,
        endExclusive: horizonEndExclusive,
      });
      for (const occ of occs) {
        if (!occ.active || generated.has(occ.key) || occ.date < today) continue;
        virtualOccurrences.push({
          occurrenceKey: occ.key,
          ruleId: loaded.row.id,
          ruleName: loaded.row.name,
          date: occ.date,
          originalDate: occ.originalDate,
          direction: loaded.row.direction,
          amount: occ.payload.amount,
          accountId: occ.payload.accountId,
          categoryId: occ.payload.categoryId,
          confirmed: loaded.row.direction === "in" && occ.payload.confirmed,
        });
      }
    }
  }

  // --- Trả thẻ theo kỳ sao kê ---
  const cards = cardIds
    .map((c) => core.accountById.get(c.id))
    .filter((a): a is NonNullable<typeof a> => !!a && a.type === "credit_card");
  const contexts = await Promise.all(cards.map((c) => loadCardContext(ex, c.id)));
  const cardPayments: CardPaymentFlow[] = [];
  const overrides = new Map<string, Yen>();
  for (const ctx of contexts) {
    const comp = computeCard(ctx, today);
    if (!comp) continue;
    const statementByClose = new Map(
      ctx.statements.map((x) => [x.statementCloseDate as string, x]),
    );
    for (const o of comp.obligations.obligations) {
      if (!o.statement) {
        // W2-3/D19: dư nợ đầu thuộc kỳ sao kê đầu tiên có ngày chốt ≥ ngày số dư đầu.
        const first = openingDebtStatement(comp.periods, ctx.card.openingDate as LocalDate);
        if (!first || o.outstanding <= 0 || first.paymentDate >= horizonEndExclusive) continue;
        let v0 = ctx.schedules[0]!;
        for (const v of ctx.schedules) if (v.effectiveFrom <= first.closeDate) v0 = v;
        cardPayments.push({
          cardAccountId: ctx.card.id,
          cardName: ctx.card.name,
          statementKey: o.key,
          statementStart: first.range.start,
          statementEndExclusive: first.range.endExclusive,
          closeDate: first.closeDate,
          dueDate: first.paymentDate,
          paymentAccountId: v0.paymentAccountId,
          due: o.due,
          paid: o.paid,
          outstanding: o.outstanding,
          closed: o.closed,
          overdue: first.paymentDate < today,
          settlement: o.settlement,
          plannedItemId: null,
          virtual: true,
        });
        continue;
      }
      const period = o.statement;
      if (period.paymentDate >= horizonEndExclusive) continue;
      const recent = period.paymentDate >= addDays(today, -CARD_LOOKBACK_DAYS);
      if (o.outstanding <= 0 && !recent) continue;
      if (o.due <= 0 && o.outstanding <= 0) continue;
      let version = ctx.schedules[0]!;
      for (const v of ctx.schedules) if (v.effectiveFrom <= period.closeDate) version = v;
      const row = statementByClose.get(period.closeDate);
      const item = row?.plannedItemId
        ? core.plannedRows.find((x) => x.id === row.plannedItemId)
        : undefined;
      const linkedPlanned = item?.status === "planned" ? item : undefined;
      if (linkedPlanned) overrides.set(linkedPlanned.id, o.outstanding);
      cardPayments.push({
        cardAccountId: ctx.card.id,
        cardName: ctx.card.name,
        statementKey: o.key,
        statementStart: period.range.start,
        statementEndExclusive: period.range.endExclusive,
        closeDate: period.closeDate,
        dueDate: (linkedPlanned?.date as LocalDate | undefined) ?? period.paymentDate,
        paymentAccountId: linkedPlanned?.accountId ?? version.paymentAccountId,
        due: o.due,
        paid: o.paid,
        outstanding: o.outstanding,
        closed: o.closed,
        overdue: o.overdue,
        settlement: o.settlement,
        plannedItemId: linkedPlanned?.id ?? null,
        virtual: !linkedPlanned && o.outstanding > 0,
      });
    }
    // Kế hoạch trả thẻ còn `planned` nhưng kỳ đã hết nợ (đã trả đủ từ lần đồng bộ trước): rời dự báo.
    for (const st of ctx.statements) {
      if (!st.plannedItemId || overrides.has(st.plannedItemId)) continue;
      const item = core.plannedRows.find((x) => x.id === st.plannedItemId);
      if (item?.status === "planned") {
        const o = comp.obligations.obligations.find((x) => x.key === st.statementCloseDate);
        overrides.set(item.id, o ? o.outstanding : yen(0));
      }
    }
  }

  const plannedFlows: PlannedFlow[] = [];
  for (const f of core.plannedFlows) {
    const o = overrides.get(f.id);
    if (o === undefined) plannedFlows.push(f);
    else if (o > 0) plannedFlows.push({ ...f, amount: o });
  }
  for (const v of virtualOccurrences) {
    plannedFlows.push({
      id: v.occurrenceKey,
      date: v.date,
      direction: v.direction,
      amount: v.amount,
      accountId: v.accountId,
      categoryId: v.categoryId,
      label: v.ruleName,
      confirmed: v.confirmed,
      status: "planned",
      origin: "recurring",
    });
  }
  for (const c of cardPayments) {
    if (!c.virtual) continue;
    plannedFlows.push({
      id: `card:${c.cardAccountId}:${c.statementKey}`,
      date: c.dueDate,
      direction: "out",
      amount: c.outstanding,
      accountId: c.paymentAccountId,
      categoryId: null,
      label:
        c.statementKey === OPENING_KEY
          ? `Thanh toán ${c.cardName} · dư nợ đầu`
          : paymentPlanLabel(c.cardName, {
              range: { start: c.statementStart, endExclusive: c.statementEndExclusive },
            } as Parameters<typeof paymentPlanLabel>[1]),
      confirmed: false,
      status: "planned",
      origin: "card",
    });
  }
  // D27: lần trả nợ đến hạn (khoản đang nợ) → khoản chi ảo trên tài khoản trả mặc định.
  for (const due of await loadLoanFlows(ex, today, horizonEndExclusive)) {
    plannedFlows.push({
      id: `loan:${due.loanId}:${due.installmentNo ?? 0}`,
      date: due.date,
      direction: "out",
      amount: due.amount,
      accountId: due.accountId,
      categoryId: null,
      label: `Trả nợ ${due.counterpartyName}${due.installmentNo ? ` · kỳ ${due.installmentNo}` : ""}`,
      confirmed: false,
      status: "planned",
      origin: "loan",
    });
  }
  return {
    goalReserve,
    plannedAmountOverrides: overrides,
    plannedFlows,
    cardPayments,
    virtualOccurrences,
  };
}
