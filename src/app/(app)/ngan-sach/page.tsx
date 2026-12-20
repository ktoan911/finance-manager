import type { Metadata } from "next";
import { AlertsBanner } from "@/components/alerts/alerts-banner";
import { BudgetAdviceHint } from "@/components/advisor/page-hints";
import { BudgetView } from "@/components/budget/budget-view";
import type { FixedSchedules } from "@/components/budget/fixed-costs-dialog";
import { PaydayCard } from "@/components/payday/payday-card";
import { TimeFilterBar } from "@/components/time-filter/time-filter-bar";
import { getPageContext, resolvePageFilter, type PageSearchParams } from "@/lib/ui/page-context";
import {
  adjustBudget,
  advanceBudget,
  closePeriod,
  resolveReviewFlag,
  reverseMovement,
  setBaseAllocations,
  setupBudgetPeriod,
  transferBudget,
} from "@/server/actions/budget";
import { getAdvisorHint } from "@/server/queries/advisor";
import { listJars, transferBetweenJars, undoJarTransfer } from "@/server/actions/jars";
import { previewSavingsEffect } from "@/server/actions/savings-pool";
import { setSpendingGroups } from "@/server/actions/categories";
import { requireOwner } from "@/server/auth/require-owner";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getPaydayStatus } from "@/server/queries/payday";
import { getRecurringList } from "@/server/queries/recurring";
import { getFormOptions } from "@/server/queries/reference";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Ngân sách" };

export default async function BudgetPage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const [params, ctx] = await Promise.all([searchParams, getPageContext()]);
  // Trang Ngân sách thao tác trên đúng một kỳ ngân sách: chỉ dùng đơn vị theo chế độ ngân sách.
  const { filter, range } = resolvePageFilter(params, ctx, [ctx.defaultKind]);
  const [vm, hint, payday, recurring, options] = await Promise.all([
    getBudgetPeriod({ anchor: filter.kind === "custom" ? filter.start : filter.anchor }),
    getAdvisorHint(),
    getPaydayStatus(),
    getRecurringList(),
    getFormOptions(),
  ]);
  // D50: lịch trả đang chạy theo danh mục chi ⇒ khoản cố định nào đã có ngày trả (hiện ở Dòng tiền).
  const fixedSchedules: FixedSchedules = {};
  for (const r of recurring.rules) {
    if (r.status === "ended" || r.direction !== "out" || !r.category) continue;
    (fixedSchedules[r.category.id] ??= []).push({
      name: r.name,
      amount: r.amount,
      frequencyLabel: r.frequencyLabel,
      paused: r.status === "paused",
    });
  }
  // D25b #4: gợi ý tính trực tiếp từ số hiện tại (phương án mặc định), kèm trạng thái đã áp dụng.
  const advice = hint.plan;
  const historyOpen = params["lich-su"] === "1";
  return (
    <BudgetView
      vm={vm}
      payDay={ctx.payDay}
      initialHistoryOpen={historyOpen}
      jarActions={{ listJars, transferBetweenJars, undoJarTransfer }}
      fixedSchedules={fixedSchedules}
      accounts={options.accounts.filter((a) => !a.archived)}
      actions={{
        setupBudgetPeriod,
        setBaseAllocations,
        transferBudget,
        advanceBudget,
        adjustBudget,
        reverseMovement,
        closePeriod,
        resolveReviewFlag,
        previewSavingsEffect,
        setSpendingGroups,
      }}
      filter={
        <>
          <TimeFilterBar
            filter={filter}
            range={{ start: vm.period.start, endExclusive: vm.period.endExclusive }}
            nav={vm.nav}
            today={ctx.today}
            payDay={ctx.payDay}
            kinds={[ctx.defaultKind]}
            key={range.start}
          />
          <AlertsBanner context="budget" />
          <PaydayCard
            due={payday.due}
            done={payday.done}
            className={payday.due ? "" : "self-start"}
          />
          {advice ? <BudgetAdviceHint plan={advice} applied={hint.applied} /> : null}
        </>
      }
    />
  );
}
