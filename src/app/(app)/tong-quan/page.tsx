import type { Metadata } from "next";
import Link from "next/link";
import { Info } from "lucide-react";
import { formatMoney } from "@/domain/money";
import { rangeContains } from "@/domain/dates";
import { BudgetBarList, BudgetBarTable } from "@/components/charts/budget-bars";
import { ChartFrame, LegendSwatch } from "@/components/charts/chart-frame";
import { OverviewBalanceChart } from "@/components/overview/balance-chart-card";
import { AlertsBanner } from "@/components/alerts/alerts-banner";
import { AdvanceSummaryLine } from "@/components/budget/budget-panels";
import { KpiCard } from "@/components/common/kpi-card";
import { TextLink } from "@/components/common/text-link";
import { ComparisonCard } from "@/components/overview/comparison-card";
import { UpcomingList } from "@/components/overview/upcoming-list";
import { AddTransactionButton } from "@/components/shell/add-transaction-button";
import { PageHeader } from "@/components/shell/page-header";
import { DataCoverageNotice, hasComparableData } from "@/components/states/data-coverage-notice";
import { EmptyState } from "@/components/states/empty-state";
import { Notice } from "@/components/states/notice";
import { TimeFilterBar } from "@/components/time-filter/time-filter-bar";
import { pageHref, transactionsHref } from "@/lib/ui/drilldown";
import { fmtDate, fmtDateFull, fmtRange, paydayShiftNote, shortfallText } from "@/lib/ui/format";
import { getPageContext, resolvePageFilter, type PageSearchParams } from "@/lib/ui/page-context";
import { sortByUrgency } from "@/lib/ui/budget-status";
import { requireOwner } from "@/server/auth/require-owner";
import { getOverview } from "@/server/queries/overview";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tổng quan" };

export default async function OverviewDetailPage({
  searchParams,
}: {
  searchParams: PageSearchParams;
}) {
  await requireOwner();
  const [params, ctx] = await Promise.all([searchParams, getPageContext()]);
  // D18: Server Component định dạng tiền theo đơn vị trong settings.
  const currency = ctx.settings.settings.currency;
  const fmtMoney = (amount: number) => formatMoney(amount, currency);
  const { filter } = resolvePageFilter(params, ctx);
  const vm = await getOverview({ time: filter });
  const today = vm.today;
  const back = pageHref("/tong-quan", filter);
  const viewingPast = !rangeContains(vm.filter.range, today);
  const available = vm.headline.availableUntilPayday;
  const wideKpis =
    currency === "VND" ||
    [vm.headline.currentBalance, vm.spending.thisPeriod.current].some(
      (amount) => fmtMoney(amount).length > 9,
    );
  const secondaryKpi = cn("lg:col-span-3", wideKpis ? "col-span-2 sm:col-span-1" : "col-span-1");
  const moneyValue = "whitespace-nowrap max-sm:text-[clamp(1.125rem,6vw,1.5rem)]";
  const spendTime = {
    kind: "custom" as const,
    start: vm.spending.range.start,
    endExclusive: vm.spending.range.endExclusive,
  };
  // FE-5: kỳ tương lai có khoảng "đã trôi qua" rỗng [start, start) → không in khoảng ngược.
  const notStarted = vm.spending.range.endExclusive <= vm.spending.range.start;
  // FE-4: khoảng trước ngày bắt đầu ghi sổ → không hiện ¥0 như thể không chi.
  const noData = vm.filter.nav?.periodHasData === "none";
  const noSpend = notStarted || noData;
  const comparable = hasComparableData(vm.filter.nav);
  // UI-15: không vẽ số dư "thực tế" trước ngày bắt đầu ghi sổ (không có căn cứ); kỳ không có dữ
  // liệu thì chỉ còn đường dự báo từ hôm nay, kèm lời giải thích.
  const dataStart = vm.filter.nav?.dataStartDate ?? null;
  const chartSeries = vm.cashflowSeries.filter(
    (p) =>
      p.kind !== "actual" ||
      p.date === today ||
      (!noData && (dataStart === null || p.date >= dataStart)),
  );
  const noActual = noData;
  const budgetTime = {
    kind: "custom" as const,
    start: vm.budget.period.start,
    endExclusive: vm.budget.period.endExclusive,
  };
  const budgetLines = sortByUrgency(vm.budget.lines);

  return (
    <div className="flex flex-col gap-5 lg:gap-6">
      <PageHeader title="Tổng quan" />
      <TimeFilterBar
        filter={vm.filter.time}
        range={vm.filter.range}
        today={today}
        payDay={ctx.payDay}
        nav={vm.filter.nav}
      />
      <DataCoverageNotice nav={vm.filter.nav} today={today} />
      <AlertsBanner context="overview" />

      {vm.isEmpty ? (
        <EmptyState
          title="Chưa có giao dịch trong khoảng này."
          description="Thêm giao dịch đầu tiên để Sổ Tiền tính chi tiêu và dòng tiền."
          action={<AddTransactionButton />}
        />
      ) : null}

      {/* KPI: 6/3/3 cột desktop; mobile: chính nguyên hàng, hai phụ cạnh nhau */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-12 lg:gap-4 desk:gap-6">
        <KpiCard
          primary
          testId="kpi-available"
          className="col-span-2 lg:col-span-6"
          label="Còn tiêu được đến kỳ lương"
          value={
            <span
              className={cn(
                "whitespace-nowrap max-sm:text-[clamp(1.125rem,8.5vw,2.25rem)]",
                available < 0 && "text-negative",
              )}
            >
              {fmtMoney(available)}
            </span>
          }
          status={
            vm.shortfall ? (
              <span className="num font-semibold text-negative">
                {shortfallText(vm.shortfall, today, currency)}
                {vm.shortfall.causes[0] ? (
                  <span className="block font-medium text-foreground">
                    {vm.shortfall.causes[0].label} đến hạn ngày{" "}
                    {fmtDate(vm.shortfall.causes[0].date, today)}, cần trả{" "}
                    {fmtMoney(Math.abs(vm.shortfall.causes[0].amount))}.
                  </span>
                ) : null}
              </span>
            ) : null
          }
          caption={
            <span className="num">
              Đến trước ngày lương {fmtDate(vm.nextPayday, today)}
              {paydayShiftNote(vm.paydayShiftedFrom, today)} · còn {vm.daysUntilPayday} ngày
              {viewingPast ? " · tính đến hôm nay" : ""}
            </span>
          }
          action={
            <TextLink href="/dong-tien#cau-thanh">
              <Info aria-hidden="true" className="size-4" />
              Xem cách tính
            </TextLink>
          }
        />
        <KpiCard
          testId="kpi-balance"
          className={secondaryKpi}
          label="Số dư hiện tại"
          value={<span className={moneyValue}>{fmtMoney(vm.headline.currentBalance)}</span>}
          caption={
            <span className="num">
              Tính đến {fmtDate(today, today)}
              <span className="hidden lg:inline">
                , trên các tài khoản đang dùng được chọn tính vào dòng tiền
              </span>
              .
            </span>
          }
          action={<TextLink href="/tai-khoan">Xem số dư theo tài khoản</TextLink>}
        />
        <KpiCard
          testId="kpi-spent"
          className={secondaryKpi}
          label="Đã chi trong kỳ"
          value={
            noSpend ? (
              "—"
            ) : (
              <Link
                href={transactionsHref({ time: spendTime, back })}
                className={cn(
                  moneyValue,
                  "underline-offset-4 hover:underline focus-visible:underline",
                )}
              >
                {fmtMoney(vm.spending.thisPeriod.current)}
              </Link>
            )
          }
          status={
            <span className="num text-muted-foreground">
              {notStarted
                ? "Kỳ này chưa bắt đầu"
                : noData
                  ? "Chưa có dữ liệu cho kỳ này"
                  : !comparable
                    ? `Chưa có dữ liệu kỳ trước cho ${fmtRange(vm.spending.previousPeriod, today)}.`
                    : vm.spending.thisPeriod.delta === 0
                      ? "Bằng kỳ trước"
                      : `${vm.spending.thisPeriod.delta > 0 ? "Tăng" : "Giảm"} ${fmtMoney(Math.abs(vm.spending.thisPeriod.delta))} so với cùng mốc kỳ trước`}
            </span>
          }
          caption={
            noSpend ? (
              <span className="num">
                {notStarted
                  ? `Kỳ ${fmtRange(vm.filter.range, today)} bắt đầu từ ${fmtDate(vm.filter.range.start, today)}. Chưa có chi tiêu để tính.`
                  : `Kỳ ${fmtRange(vm.filter.range, today)} nằm trước ngày bắt đầu ghi sổ.`}
              </span>
            ) : (
              <span className="num">
                Tổng chi trừ hoàn tiền trong {fmtRange(vm.spending.range, today)}.
                <span className="hidden lg:inline">
                  {" "}
                  Khoản trả thẻ và chuyển nội bộ không tính vào chi tiêu.
                </span>
              </span>
            )
          }
          action={
            noSpend ? undefined : (
              <TextLink href={transactionsHref({ time: spendTime, back })}>Xem giao dịch</TextLink>
            )
          }
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-12 desk:gap-6">
        <OverviewBalanceChart
          currency={currency}
          series={chartSeries}
          today={today}
          nextPayday={vm.nextPayday}
          lowest={vm.headline.lowestProjected}
          rangeNote={
            noActual
              ? `Chưa có số dư thực tế cho kỳ này. Dự báo từ hôm nay ${fmtDateFull(today)} đến ngày lương ${fmtDateFull(vm.nextPayday)}.`
              : viewingPast
                ? `Thực tế ${fmtRange(vm.filter.range, today)} · Dự báo từ hôm nay đến ngày lương ${fmtDate(vm.nextPayday, today)}`
                : undefined
          }
        />
        <div className="flex flex-col gap-4 lg:col-span-4 desk:gap-6">
          <ChartFrame
            title="Ngân sách theo danh mục"
            summary={
              <span className="num">
                Kỳ {fmtRange(vm.budget.period, today)}
                {vm.budget.overspentCount > 0 ? ` · ${vm.budget.overspentCount} danh mục vượt` : ""}
              </span>
            }
            legend={
              <>
                <LegendSwatch label="Đã chi" color="var(--chart-1)" shape="bar" />
                <LegendSwatch label="Vượt" color="var(--over-budget)" shape="bar" />
              </>
            }
            table={<BudgetBarTable lines={budgetLines} currency={currency} />}
          >
            {vm.budget.isPreview ? (
              <EmptyState
                className="p-4"
                title={`Chưa có ngân sách cho ${fmtRange(vm.budget.period, today)}.`}
                action={
                  <TextLink
                    href={pageHref("/ngan-sach", {
                      kind: ctx.defaultKind,
                      anchor: vm.budget.period.start,
                    })}
                  >
                    Thiết lập ngân sách
                  </TextLink>
                }
              />
            ) : (
              <>
                {/* UI-4: chỉ 4 danh mục cần chú ý nhất (vượt/sắp hết lên đầu); bảng số liệu vẫn đủ. */}
                <BudgetBarList
                  currency={currency}
                  lines={budgetLines.slice(0, 4)}
                  spentHref={(id) => transactionsHref({ time: budgetTime, categoryId: id, back })}
                />
                <TextLink
                  href={pageHref("/ngan-sach", {
                    kind: ctx.defaultKind,
                    anchor: vm.budget.period.start,
                  })}
                >
                  Xem toàn bộ ngân sách
                  {budgetLines.length > 4 ? ` (${budgetLines.length} danh mục)` : ""}
                </TextLink>
              </>
            )}
          </ChartFrame>
          {vm.advanceSummary ? (
            <AdvanceSummaryLine
              summary={vm.advanceSummary}
              today={today}
              historyHref={`${pageHref("/ngan-sach", { kind: ctx.defaultKind, anchor: vm.budget.period.start })}&lich-su=1`}
            />
          ) : null}
        </div>
      </div>

      {vm.shortfall ? (
        <Notice
          tone="negative"
          title={shortfallText(vm.shortfall, today, currency)}
          action={
            vm.shortfall.causes[0]?.plannedItemId ? (
              <TextLink href={`/dong-tien?khoan=${vm.shortfall.causes[0].plannedItemId}`}>
                Xem {vm.shortfall.causes[0].label.toLowerCase()}
              </TextLink>
            ) : undefined
          }
        >
          {vm.shortfall.causes.map((c) => (
            <span key={`${c.label}-${c.date}`} className="num block">
              {c.label} đến hạn ngày {fmtDate(c.date, today)}, cần trả{" "}
              {fmtMoney(Math.abs(c.amount))}.
            </span>
          ))}
        </Notice>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-12 desk:gap-6">
        <section
          aria-label="Sắp đến hạn"
          className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:col-span-5 lg:p-5"
        >
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="type-block font-[650] lg:type-block-lg">Sắp đến hạn</h2>
            <TextLink href="/dong-tien">Xem dòng tiền</TextLink>
          </div>
          <UpcomingList items={vm.upcoming} today={today} currency={currency} />
        </section>
        {noSpend ? (
          <section
            aria-label="Chi theo danh mục · So với kỳ trước"
            className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 lg:col-span-7 lg:p-5"
          >
            <h2 className="type-block font-[650] lg:type-block-lg">
              Chi theo danh mục · So với kỳ trước
            </h2>
            <p className="text-sm text-muted-foreground">
              {notStarted
                ? "Kỳ này chưa bắt đầu. So sánh sẽ có khi kỳ có chi tiêu."
                : "Chưa có dữ liệu cho kỳ này nên chưa so sánh được."}
            </p>
          </section>
        ) : (
          <ComparisonCard
            className="lg:col-span-7"
            items={vm.spending.byCategory}
            thisRange={vm.spending.range}
            prevRange={vm.spending.previousPeriod}
            back={back}
            today={today}
            previousMissing={!comparable}
          />
        )}
      </div>
    </div>
  );
}
