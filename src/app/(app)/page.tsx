import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { formatMoney } from "@/domain/money";
import { AlertsBanner } from "@/components/alerts/alerts-banner";
import { MonthlyReviewCard } from "@/components/advisor/monthly-review-card";
import { ApproxVnd } from "@/components/common/approx-vnd";
import { KpiCard } from "@/components/common/kpi-card";
import { TextLink } from "@/components/common/text-link";
import { HomeAskBox } from "@/components/home/home-ask-box";
import { HomeReminders } from "@/components/home/home-reminders";
import { UpcomingList } from "@/components/overview/upcoming-list";
import { PageHeader } from "@/components/shell/page-header";
import { hasTimeFilterParams, pageHref } from "@/lib/ui/drilldown";
import { fmtDate, fmtRange, shortfallText } from "@/lib/ui/format";
import { getPageContext, type PageSearchParams } from "@/lib/ui/page-context";
import { cn } from "@/lib/utils";
import {
  applyAllocationPlan,
  dismissMonthlyReview,
  ensureMonthlyReview,
  planAllocation,
  regenerateMonthlyReview,
} from "@/server/actions/advisor";
import { getLatestMonthlyReview } from "@/server/queries/advisor";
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
 * Trang chủ = trung tâm AI (D26 §6): ô hỏi lớn + gợi ý nhanh, đánh giá tháng + phân bổ đề xuất,
 * cột số chính (còn tiêu được đến kỳ lương, ngân sách còn, sắp tới, cảnh báo). Tổng quan chi tiết
 * cũ ở `/tong-quan`; URL cũ "/?range=…" (bộ lọc thời gian của Tổng quan) chuyển hướng sang đó.
 */
export default async function HomePage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const query = toSearchParams(await searchParams);
  if (hasTimeFilterParams(query)) redirect(`/tong-quan?${query.toString()}`);

  const [ctx, vm, review] = await Promise.all([
    getPageContext(),
    getOverview(),
    getLatestMonthlyReview(),
  ]);
  const currency = ctx.settings.settings.currency;
  const fmtMoney = (amount: number) => formatMoney(amount, currency);
  const today = vm.today;
  const available = vm.headline.availableUntilPayday;
  const budget = vm.budget;
  const budgetHref = pageHref("/ngan-sach", {
    kind: ctx.defaultKind,
    anchor: budget.period.start,
  });

  return (
    <div className="flex flex-col gap-5 lg:gap-6">
      <PageHeader
        title="Trang chủ"
        description={
          <span className="num">
            {/* Mobile: số chính nằm dưới đánh giá tháng, nên nhắc con số ưu tiên ngay đầu trang. */}
            <span className="lg:hidden">
              Còn tiêu được{" "}
              <span
                className={cn("font-semibold text-foreground", available < 0 && "text-negative")}
              >
                {fmtMoney(available)}
              </span>{" "}
              ·{" "}
            </span>
            Kỳ {fmtRange(vm.period, today)} · còn {vm.daysUntilPayday} ngày đến ngày lương{" "}
            {fmtDate(vm.nextPayday, today)}
          </span>
        }
      />

      <HomeAskBox />

      <div className="grid items-start gap-5 lg:grid-cols-12 lg:gap-6">
        <div className="min-w-0 lg:col-span-8" id="danh-gia">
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

        <aside aria-label="Số chính" className="flex min-w-0 flex-col gap-4 lg:col-span-4">
          <KpiCard
            primary
            testId="kpi-available"
            label="Còn tiêu được đến kỳ lương"
            value={
              <span
                className={cn(
                  "whitespace-nowrap max-sm:text-[clamp(1.125rem,8.5vw,2.25rem)] lg:type-kpi",
                  available < 0 && "text-negative",
                )}
              >
                {fmtMoney(available)}
                <ApproxVnd value={available} className="block" testId="approx-vnd-available" />
              </span>
            }
            status={
              vm.shortfall ? (
                <span className="num font-semibold text-negative">
                  {shortfallText(vm.shortfall, today, currency)}
                </span>
              ) : null
            }
            caption={
              <span className="num">
                Đến trước ngày lương {fmtDate(vm.nextPayday, today)} · còn {vm.daysUntilPayday} ngày
              </span>
            }
            action={<TextLink href="/dong-tien#cau-thanh">Xem cách tính</TextLink>}
          />

          <KpiCard
            testId="kpi-budget-left"
            label="Ngân sách còn"
            value={
              budget.isPreview ? (
                "—"
              ) : (
                <span
                  className={cn(
                    "whitespace-nowrap",
                    budget.totals.remaining < 0 && "text-negative",
                  )}
                >
                  {fmtMoney(budget.totals.remaining)}
                  <ApproxVnd
                    value={budget.totals.remaining}
                    className="block"
                    testId="approx-vnd-budget-left"
                  />
                </span>
              )
            }
            status={
              !budget.isPreview && budget.overspentCount > 0 ? (
                <span className="font-semibold text-over-budget">
                  {budget.overspentCount} danh mục vượt hạn mức
                </span>
              ) : null
            }
            caption={
              budget.isPreview ? (
                `Chưa có ngân sách cho ${fmtRange(budget.period, today)}.`
              ) : (
                <span className="num">
                  Đã chi {fmtMoney(budget.totals.spent)} / hạn mức{" "}
                  {fmtMoney(budget.totals.adjustedLimit)} · kỳ {fmtRange(budget.period, today)}
                </span>
              )
            }
            action={
              <TextLink href={budgetHref}>
                {budget.isPreview ? "Thiết lập ngân sách" : "Xem ngân sách"}
              </TextLink>
            }
          />

          <section
            aria-labelledby="home-upcoming-h"
            className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:p-5"
          >
            <div className="flex items-baseline justify-between gap-2">
              <h2 id="home-upcoming-h" className="text-sm font-semibold text-muted-foreground">
                Sắp tới
              </h2>
              <TextLink href="/dong-tien">Xem dòng tiền</TextLink>
            </div>
            <UpcomingList items={vm.upcoming.slice(0, 4)} today={today} currency={currency} />
          </section>

          <AlertsBanner context="overview" />

          <HomeReminders currency={currency} />

          <TextLink href="/tong-quan" className="self-start" data-testid="home-overview-link">
            Xem Tổng quan chi tiết
            <ArrowRight aria-hidden="true" className="size-4" />
          </TextLink>
        </aside>
      </div>
    </div>
  );
}
