import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { BalanceWarnings } from "@/components/accounts/balance-warnings";
import { AlertsBanner } from "@/components/alerts/alerts-banner";
import { AdvisorActionsLog } from "@/components/advisor/advisor-actions-log";
import { MonthlyReviewCard } from "@/components/advisor/monthly-review-card";
import { PeriodPlanCard } from "@/components/advisor/period-plan-card";
import { TextLink } from "@/components/common/text-link";
import { HomeAskBox } from "@/components/home/home-ask-box";
import { HomeNumbers } from "@/components/home/home-numbers";
import { LoanRemindersCard } from "@/components/loans/loan-reminders-card";
import { StartChecklist } from "@/components/home/start-checklist";
import { JarTransferButton } from "@/components/jars/jar-transfer-dialog";
import { UpcomingList } from "@/components/overview/upcoming-list";
import { PageHeader } from "@/components/shell/page-header";
import { hasTimeFilterParams, pageHref } from "@/lib/ui/drilldown";
import { fmtDate, fmtRange, paydayShiftNote } from "@/lib/ui/format";
import { getPageContext, type PageSearchParams } from "@/lib/ui/page-context";
import {
  applyAllocationPlan,
  dismissMonthlyReview,
  ensureMonthlyReview,
  planAllocation,
  regenerateMonthlyReview,
  savePeriodPlan,
  undoAdvisorAction,
} from "@/server/actions/advisor";
import { listJars, transferBetweenJars, undoJarTransfer } from "@/server/actions/jars";
import {
  getLatestMonthlyReview,
  getPeriodPlan,
  listAdvisorActions,
} from "@/server/queries/advisor";
import { getFormOptions } from "@/server/queries/reference";
import { getLoanReminders } from "@/server/queries/loans";
import { requireOwner } from "@/server/auth/require-owner";
import { getOverview } from "@/server/queries/overview";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Trang chủ" };

/** Chuyển `searchParams` của Next sang URLSearchParams (giữ mọi giá trị lặp). */
function toSearchParams(params: Record<string, string | string[] | undefined>): URLSearchParams {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      out.append(key, v);
    }
  }
  return out;
}

/**
 * Trang chủ = trung tâm AI (D26 §6): ô hỏi lớn + gợi ý nhanh, đánh giá tháng + phân bổ đề xuất
 * (thu gọn), số chính (≈ ¥X/ngày, ngân sách còn, tiền khả dụng đến kỳ lương), sắp tới, cảnh báo. Tổng quan chi tiết
 * cũ ở `/tong-quan`; URL cũ "/?range=…" (bộ lọc thời gian của Tổng quan) chuyển hướng sang đó.
 */
export default async function HomePage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const query = toSearchParams(await searchParams);
  if (hasTimeFilterParams(query)) redirect(`/tong-quan?${query.toString()}`);

  const [ctx, vm, review, periodPlan, autoActions, options, loanReminders] = await Promise.all([
    getPageContext(),
    getOverview(),
    getLatestMonthlyReview(),
    getPeriodPlan(),
    listAdvisorActions({ limit: 5 }),
    getFormOptions(),
    getLoanReminders(),
  ]);
  const currency = ctx.settings.settings.currency;
  const today = vm.today;
  const budget = vm.budget;
  const budgetHref = pageHref("/ngan-sach", {
    kind: ctx.defaultKind,
    anchor: budget.period.start,
  });

  // UX #6: mobile xếp số chính → cảnh báo → kế hoạch tháng → ô hỏi → đánh giá (thu gọn) → sắp tới
  // → AI đã làm. Desktop hai cột (trái: kế hoạch tháng, ô hỏi, đánh giá, sắp tới; phải: số chính,
  // cảnh báo, AI đã làm). Hai cột dùng `contents` dưới
  // 1024 px để các khối con xếp chung một cột theo `order`, không lặp DOM.
  return (
    <div className="flex flex-col gap-5 lg:gap-6">
      <PageHeader
        title="Trang chủ"
        description={
          <span className="num">
            Kỳ {fmtRange(vm.period, today)} · còn {vm.daysUntilPayday} ngày đến ngày lương{" "}
            {fmtDate(vm.nextPayday, today)}
            {paydayShiftNote(vm.paydayShiftedFrom, today)}
          </span>
        }
      />

      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-12 lg:items-start lg:gap-6">
        <div className="contents lg:col-span-8 lg:flex lg:min-w-0 lg:flex-col lg:gap-6">
          {vm.isEmpty ? <StartChecklist className="order-first lg:order-none" /> : null}
          {periodPlan ? (
            <PeriodPlanCard
              plan={periodPlan}
              today={today}
              categories={options.categories}
              save={savePeriodPlan}
              undo={undoAdvisorAction}
              className="order-3 lg:order-none"
            />
          ) : null}
          <div className="order-4 lg:order-none">
            <HomeAskBox />
          </div>
          <div className="order-5 min-w-0 lg:order-none" id="danh-gia">
            <MonthlyReviewCard
              initialReview={review}
              actions={{
                ensure: ensureMonthlyReview,
                regenerate: regenerateMonthlyReview,
                dismiss: dismissMonthlyReview,
                plan: planAllocation,
                apply: applyAllocationPlan,
              }}
            />
          </div>
          <section
            aria-labelledby="home-upcoming-h"
            className="order-6 flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:order-none lg:p-5"
          >
            <div className="flex items-baseline justify-between gap-2">
              <h2 id="home-upcoming-h" className="text-sm font-semibold text-muted-foreground">
                Sắp tới
              </h2>
              <TextLink href="/dong-tien">Xem dòng tiền</TextLink>
            </div>
            <UpcomingList items={vm.upcoming.slice(0, 4)} today={today} currency={currency} />
          </section>
        </div>

        <div className="contents lg:col-span-4 lg:flex lg:min-w-0 lg:flex-col lg:gap-4">
          <HomeNumbers
            vm={vm}
            currency={currency}
            budgetHref={budgetHref}
            className="order-1 lg:order-none"
          />
          <div className="order-2 flex flex-col gap-4 empty:hidden lg:order-none">
            <BalanceWarnings warnings={vm.accountWarnings} />
            {/* D27: khoản vay/nợ quá hạn hoặc đến hạn trong 7 ngày (ẩn khi không có). */}
            <LoanRemindersCard vm={loanReminders} currency={currency} />
            <AlertsBanner context="overview" />
          </div>
          {/* D29: chuyển giữa hạn mức danh mục, tiết kiệm và quỹ mục tiêu ngay từ trang chủ. */}
          <JarTransferButton
            actions={{ listJars, transferBetweenJars, undoJarTransfer }}
            today={today}
            className="order-2 w-full lg:order-none"
          />
          <AdvisorActionsLog
            actions={autoActions}
            undo={undoAdvisorAction}
            className="order-7 lg:order-none"
          />
          <TextLink
            href="/tong-quan"
            className="order-8 self-start lg:order-none"
            data-testid="home-overview-link"
          >
            Xem Tổng quan chi tiết
            <ArrowRight aria-hidden="true" className="size-4" />
          </TextLink>
        </div>
      </div>
    </div>
  );
}
