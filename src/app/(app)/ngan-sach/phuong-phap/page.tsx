import type { Metadata } from "next";
import { BudgetMethodsView } from "@/components/budget-methods/budget-methods-view";
import { TimeFilterBar } from "@/components/time-filter/time-filter-bar";
import { timeFilterToSearchParams } from "@/contracts";
import { getPageContext, resolvePageFilter, type PageSearchParams } from "@/lib/ui/page-context";
import {
  applyBudgetTemplate,
  previewBudgetTemplate,
  saveBudgetMethodConfig,
} from "@/server/actions/budget-methods";
import { requireOwner } from "@/server/auth/require-owner";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getBudgetMethodConfig } from "@/server/queries/budget-methods";
import { getGoalsList } from "@/server/queries/goals";
import { getFormOptions } from "@/server/queries/reference";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Mẫu ngân sách" };

export default async function BudgetMethodsPage({
  searchParams,
}: {
  searchParams: PageSearchParams;
}) {
  await requireOwner();
  const [params, ctx] = await Promise.all([searchParams, getPageContext()]);
  const { filter } = resolvePageFilter(params, ctx, [ctx.defaultKind]);
  const anchor = filter.kind === "custom" ? filter.start : filter.anchor;
  const [budget, options, goals] = await Promise.all([
    getBudgetPeriod({ anchor }),
    getFormOptions(),
    getGoalsList({ filter: "active" }),
  ]);
  const settings = await getBudgetMethodConfig({ periodStart: budget.period.start });
  const qs = timeFilterToSearchParams(filter, new URLSearchParams()).toString();
  return (
    <BudgetMethodsView
      period={settings.period}
      income={settings.income}
      configs={settings.configs}
      unassigned={budget.unassigned.remaining}
      categories={options.categories}
      goals={goals.goals.map((g) => ({ id: g.id, name: g.name, targetDate: g.targetDate }))}
      baseLimits={Object.fromEntries(budget.lines.map((l) => [l.category.id, l.base]))}
      kakeiboHref={`/ngan-sach/kakeibo?${qs}`}
      budgetHref={`/ngan-sach?${qs}`}
      actions={{ saveBudgetMethodConfig, previewBudgetTemplate, applyBudgetTemplate }}
      filter={
        <TimeFilterBar
          filter={filter}
          range={{ start: budget.period.start, endExclusive: budget.period.endExclusive }}
          today={ctx.today}
          payDay={ctx.payDay}
          kinds={[ctx.defaultKind]}
          key={budget.period.start}
        />
      }
    />
  );
}
