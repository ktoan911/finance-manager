import type { Metadata } from "next";
import { AlertsBanner } from "@/components/alerts/alerts-banner";
import { BudgetAdviceHint } from "@/components/advisor/page-hints";
import { BudgetView } from "@/components/budget/budget-view";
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
import { requireOwner } from "@/server/auth/require-owner";
import { getBudgetPeriod } from "@/server/queries/budget";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Ngân sách" };

export default async function BudgetPage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const [params, ctx] = await Promise.all([searchParams, getPageContext()]);
  // Trang Ngân sách thao tác trên đúng một kỳ ngân sách: chỉ dùng đơn vị theo chế độ ngân sách.
  const { filter, range } = resolvePageFilter(params, ctx, [ctx.defaultKind]);
  const [vm, hint] = await Promise.all([
    getBudgetPeriod({ anchor: filter.kind === "custom" ? filter.start : filter.anchor }),
    getAdvisorHint(),
  ]);
  // D25b #4: gợi ý tính trực tiếp từ số hiện tại (phương án mặc định), kèm trạng thái đã áp dụng.
  const advice = hint.plan;
  const historyOpen = params["lich-su"] === "1";
  return (
    <BudgetView
      vm={vm}
      payDay={ctx.payDay}
      initialHistoryOpen={historyOpen}
      jarActions={{ listJars, transferBetweenJars, undoJarTransfer }}
      actions={{
        setupBudgetPeriod,
        setBaseAllocations,
        transferBudget,
        advanceBudget,
        adjustBudget,
        reverseMovement,
        closePeriod,
        resolveReviewFlag,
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
          {advice ? <BudgetAdviceHint plan={advice} applied={hint.applied} /> : null}
        </>
      }
    />
  );
}
