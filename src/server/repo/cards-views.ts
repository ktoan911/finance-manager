/** View-model thẻ tín dụng: `CardOverviewVM`, `CardStatementVM`, `CardScheduleVM` (tính khi đọc). */
import { inArray } from "drizzle-orm";
import type { PlannedItemRef } from "@/contracts";
import { toDateRangeVM, yearOf } from "@/contracts";
import type { CardOverviewVM, CardScheduleVM, CardStatementVM } from "@/contracts/wave2";
import * as s from "@/db/schema";
import { diffDays, type LocalDate } from "@/domain/dates";
import { yen, type Yen } from "@/domain/money";
import {
  nextStatementPeriods,
  openingDebtStatement,
  type StatementObligation,
  type StatementPeriod,
} from "@/domain/planning";
import type * as p from "@/db/planning-schema";
import type { Executor } from "./executor";
import { computeCard, loadCardContext, type CardContext } from "./cards";
import { domainGuard } from "./recurring";
import { accountRef, categoryRef } from "./views/refs";

/** Chỉ hiện kỳ chốt trong khoảng này (ngày) trước hôm nay, trừ kỳ còn nợ. */
const HISTORY_DAYS = 400;

export interface RefRows {
  accounts: Map<string, s.AccountRow>;
  categories: Map<string, s.CategoryRow>;
  planned: Map<string, s.PlannedItemRow>;
}

export function plannedItemRefOf(
  row: s.PlannedItemRow,
  refs: Pick<RefRows, "accounts" | "categories">,
  today: LocalDate,
): PlannedItemRef {
  const account = refs.accounts.get(row.accountId);
  const category = row.categoryId ? refs.categories.get(row.categoryId) : undefined;
  return {
    id: row.id,
    date: row.date as LocalDate,
    label: row.label,
    direction: row.direction,
    amount: yen(row.amount),
    account: account
      ? accountRef(account)
      : { id: row.accountId, name: "?", type: "bank", archived: true },
    category: category ? categoryRef(category) : null,
    confirmed: row.confirmed,
    overdue: row.status === "planned" && row.date < today,
    daysFromToday: diffDays(today, row.date as LocalDate),
  };
}

async function loadRefRows(ex: Executor, ctx: CardContext): Promise<RefRows> {
  const plannedIds = ctx.statements.map((x) => x.plannedItemId).filter((x): x is string => !!x);
  const [accounts, categories, planned] = await Promise.all([
    ex.select().from(s.accounts),
    ex.select().from(s.categories),
    plannedIds.length
      ? ex.select().from(s.plannedItems).where(inArray(s.plannedItems.id, plannedIds))
      : [],
  ]);
  return {
    accounts: new Map(accounts.map((a) => [a.id, a])),
    categories: new Map(categories.map((c) => [c.id, c])),
    planned: new Map(planned.map((x) => [x.id, x])),
  };
}

function scheduleVM(row: p.CardScheduleRow, refs: RefRows, today: LocalDate): CardScheduleVM {
  const version = {
    closingDay: row.closingDay,
    paymentDay: row.paymentDay,
    paymentMonth: row.paymentMonth,
  };
  const from = row.effectiveFrom > today ? row.effectiveFrom : today;
  const ref = yearOf(today);
  return {
    id: row.id,
    closingDay: row.closingDay,
    paymentDay: row.paymentDay,
    paymentMonth: row.paymentMonth,
    paymentAccount: accountRef(refs.accounts.get(row.paymentAccountId)!),
    effectiveFrom: row.effectiveFrom,
    preview: domainGuard(() => nextStatementPeriods(version, from, 2)).map((x) => ({
      range: toDateRangeVM(x.range, ref),
      closeDate: x.closeDate,
      paymentDate: x.paymentDate,
    })),
  };
}

function statementVM(
  o: StatementObligation,
  ctx: CardContext,
  refs: RefRows,
  today: LocalDate,
  periods: readonly StatementPeriod[] = [],
): CardStatementVM {
  const row = o.statement
    ? ctx.statements.find((x) => x.statementCloseDate === o.statement!.closeDate)
    : undefined;
  const txById = new Map(ctx.transactions.map((t) => [t.id, t]));
  const planned = row?.plannedItemId ? refs.planned.get(row.plannedItemId) : undefined;
  const closedObligation = row?.closedObligation ?? null;
  return {
    id: row?.id ?? null,
    key: o.key,
    closeDate: o.statement?.closeDate ?? null,
    range: o.statement ? toDateRangeVM(o.statement.range, yearOf(today)) : null,
    // W2-3/D19: dư nợ đầu trích vào ngày thanh toán của kỳ đầu tiên chốt sau ngày số dư đầu.
    paymentDate: o.statement
      ? o.statement.paymentDate
      : (openingDebtStatement(periods, ctx.card.openingDate as LocalDate)?.paymentDate ?? null),
    dueDateOverridden: row?.dueDateOverridden ?? false,
    transitional: o.statement?.transitional ?? false,
    purchases: o.purchases,
    refunds: o.refunds,
    net: o.net,
    due: o.due,
    paid: o.paid,
    outstanding: o.outstanding,
    closed: o.closed,
    settlement: o.settlement,
    overdue: o.overdue,
    allocations: o.allocations.map((a) => ({
      paymentId: a.paymentId,
      date: (txById.get(a.paymentId)?.date as LocalDate | undefined) ?? null,
      amount: a.amount,
      manual: a.manual,
    })),
    // D19: số tiền kế hoạch = còn phải trả tính khi đọc (quẹt/trả qua giao dịch thường phản ánh ngay).
    plannedItem:
      planned && planned.status !== "cancelled"
        ? {
            ...plannedItemRefOf(planned, refs, today),
            ...(planned.status === "planned" ? { amount: o.outstanding } : {}),
          }
        : null,
    closedObligation: closedObligation === null ? null : yen(closedObligation),
    changedSinceClose: closedObligation === null ? null : yen(o.due - closedObligation),
  };
}

/** Dư nợ hiện tại: số dư thẻ đến hết hôm nay (âm = nợ), đổi dấu thành "dương = nợ". */
function currentDebt(ctx: CardContext, today: LocalDate): Yen {
  let balance = ctx.card.openingBalance;
  for (const t of ctx.transactions) {
    if (t.date > today || t.date < ctx.card.openingDate) continue;
    if (t.accountId === ctx.card.id) {
      if (t.type === "expense") balance -= t.amount;
      else if (t.type === "income" || t.type === "refund") balance += t.amount;
      else if (t.type === "adjustment") balance += t.amount;
      else if (t.type === "transfer") balance -= t.amount;
    }
    if (t.type === "transfer" && t.toAccountId === ctx.card.id) balance += t.amount;
  }
  return yen(-balance);
}

export async function buildCardOverviewVM(
  ex: Executor,
  cardId: string,
  today: LocalDate,
): Promise<CardOverviewVM> {
  const ctx = await loadCardContext(ex, cardId);
  const refs = await loadRefRows(ex, ctx);
  const comp = computeCard(ctx, today);
  const latest =
    [...ctx.schedules].reverse().find((x) => x.effectiveFrom <= today) ?? ctx.schedules.at(-1);
  const statements = comp
    ? comp.obligations.obligations
        .filter(
          (o) =>
            o.statement === null ||
            o.outstanding > 0 ||
            diffDays(o.statement.closeDate, today) <= HISTORY_DAYS,
        )
        .map((o) => statementVM(o, ctx, refs, today, comp.periods))
    : [];
  const unassigned = comp?.obligations.unassignedCharges ?? [];
  return {
    card: accountRef(ctx.card),
    totalDebt: currentDebt(ctx, today),
    schedule: latest ? scheduleVM(latest, refs, today) : null,
    scheduleHistory: [...ctx.schedules].reverse().map((x) => scheduleVM(x, refs, today)),
    statements,
    unassignedCharges: {
      count: unassigned.length,
      amount: yen(
        unassigned.reduce((sum, c) => sum + (c.kind === "refund" ? -c.amount : c.amount), 0),
      ),
    },
    unallocatedCredit: comp?.obligations.unallocatedCredit ?? yen(0),
  };
}

export async function buildCardStatementVM(
  ex: Executor,
  cardId: string,
  closeDate: LocalDate,
  today: LocalDate,
): Promise<CardStatementVM | null> {
  const ctx = await loadCardContext(ex, cardId);
  const comp = computeCard(ctx, today);
  const o = comp?.obligations.obligations.find((x) => x.statement?.closeDate === closeDate);
  if (!o) return null;
  return statementVM(o, ctx, await loadRefRows(ex, ctx), today, comp!.periods);
}
