/**
 * View-model quỹ mục tiêu (danh sách, chi tiết, kết quả nạp/rút). Mọi số đi qua src/domain.
 * Không import `server-only` để test dùng được; query gọi qua `requireOwner()`.
 */
import { toDateRangeVM, yearOf } from "@/contracts";
import type {
  GoalDetailVM,
  GoalLedgerEntryVM,
  GoalsListVM,
  GoalSummaryVM,
} from "@/contracts/wave2";
import type * as s from "@/db/schema";
import { goalBalances, goalLedger, goalProgress, type GoalSpending } from "@/domain/budget";
import type { DateRange, LocalDate } from "@/domain/dates";
import { yen, type Yen } from "@/domain/money";
import { previewSinkingFunds } from "@/domain/planning";
import type { TemplateContext } from "./budget-methods";
import { cashflowCore, categoryRef, type DataSet } from "./views";

export interface GoalViewInput {
  ctx: TemplateContext;
  spendings: readonly GoalSpending[];
  templateMovementIds: ReadonlySet<string>;
  today: LocalDate;
}

const range = (r: DateRange, today: LocalDate) => toDateRangeVM(r, yearOf(today));

export function goalSummaryVM(input: GoalViewInput, goal: s.GoalRow, held?: Yen): GoalSummaryVM {
  const { ctx, today } = input;
  const h = held ?? goalBalances(ctx.ds.movements, input.spendings).get(goal.id)?.held ?? yen(0);
  const target = goal.targetAmount === null ? null : yen(goal.targetAmount);
  const targetDate = (goal.targetDate as LocalDate | null) ?? null;
  const progress = goalProgress({ targetAmount: target, targetDate }, h, today);
  let contributionPlan: GoalSummaryVM["contributionPlan"] = [];
  const periods = ctx.goalPeriods.get(goal.id);
  if (goal.archivedAt === null && periods && ctx.state.goals.some((g) => g.goalId === goal.id)) {
    const fund = previewSinkingFunds(ctx.state, { funds: [{ goalId: goal.id, periods }] }).details
      .funds[0];
    contributionPlan = (fund?.schedule ?? []).map((x) => ({
      period: range(x.period, today),
      amount: x.amount,
    }));
  }
  return {
    id: goal.id,
    name: goal.name,
    targetAmount: target,
    targetDate,
    note: goal.note,
    held: h,
    progressPct: progress.progressPct,
    remainingToTarget: progress.remainingToTarget,
    achieved: progress.achieved,
    overdueShortfall: progress.overdueShortfall,
    archived: goal.archivedAt !== null,
    contributionPlan,
  };
}

export function goalsListVM(input: GoalViewInput, filter: "active" | "archived"): GoalsListVM {
  const balances = goalBalances(input.ctx.ds.movements, input.spendings);
  const goals = input.ctx.ds.goals.filter((g) =>
    filter === "active" ? g.archivedAt === null : g.archivedAt !== null,
  );
  const vms = goals.map((g) => goalSummaryVM(input, g, balances.get(g.id)?.held ?? yen(0)));
  let total = 0;
  for (const g of input.ctx.ds.goals) {
    if (g.archivedAt === null) total += balances.get(g.id)?.held ?? 0;
  }
  return { filter, goals: vms, totalHeld: yen(total) };
}

/** "Còn tiêu được đến kỳ lương" hiện tại (D7). */
export function availableNow(ds: DataSet, today: LocalDate): Yen {
  return cashflowCore(ds, today).available.amount;
}

export function goalDetailVM(
  input: GoalViewInput,
  goal: s.GoalRow,
  rolloverSources: readonly s.CategoryRow[],
): GoalDetailVM {
  const { ctx, today } = input;
  const ds = ctx.ds;
  const ledger = goalLedger(goal.id, ds.movements, input.spendings, input.templateMovementIds);
  const history: GoalLedgerEntryVM[] = ledger
    .map((e) => {
      const m = e.movement;
      const periodId = m
        ? e.amount >= 0
          ? m.kind === "reversal"
            ? (m.toPeriodId ?? m.fromPeriodId)
            : m.fromPeriodId
          : (m.toPeriodId ?? m.fromPeriodId)
        : null;
      const periodRow = periodId ? ds.periodById.get(periodId) : undefined;
      const categoryId = m ? (m.fromCategoryId ?? m.toCategoryId) : null;
      const cat = categoryId ? ds.categoryById.get(categoryId) : undefined;
      return {
        id: e.id,
        kind: e.kind,
        amount: e.amount,
        heldAfter: e.heldAfter,
        period: periodRow
          ? range(
              {
                start: periodRow.start as LocalDate,
                endExclusive: periodRow.endExclusive as LocalDate,
              },
              today,
            )
          : null,
        category: cat ? categoryRef(cat) : null,
        reason: m ? m.reason : e.spending ? "Chi tiêu bằng tiền quỹ" : "",
        movementId: m?.id ?? null,
        transactionId: e.spending?.transactionId ?? null,
        createdAt: e.createdAt,
      };
    })
    .reverse();
  return {
    goal: goalSummaryVM(input, goal),
    history,
    rolloverSourceCategories: rolloverSources.map(categoryRef),
    availableUntilPayday: availableNow(ds, today),
  };
}
