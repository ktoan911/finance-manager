"use client";

import { useMoney } from "@/components/providers/currency-provider";

import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronRight, Filter, ListFilter, X } from "lucide-react";
import {
  transactionQueryToSearchParams,
  type AccountRef,
  type CategoryRef,
  type TimeFilter,
  type TransactionType,
} from "@/contracts";
import {
  REPORT_CARD_PAYMENT_KEY,
  type ComparisonReportVM,
  type ReportRowVM,
} from "@/contracts/wave3";
import { addDays, minDate, type LocalDate } from "@/domain/dates";
import { ChartFrame, LegendSwatch } from "@/components/charts/chart-frame";
import { KpiCard } from "@/components/common/kpi-card";
import { Money } from "@/components/common/money";
import { TextLink } from "@/components/common/text-link";
import { EmptyState } from "@/components/states/empty-state";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { BACK_PARAM } from "@/lib/ui/drilldown";
import { fmtDate, fmtDateFull, fmtRange } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { deltaText, GROUP_LABELS, MEASURE_HINTS, MEASURE_LABELS } from "./report-labels";
import {
  hiddenFields,
  REPORT_GROUP_KEYS,
  reportHref,
  type ReportUrlState,
  type SortBy,
} from "./report-params";

const segment =
  "inline-flex min-h-11 flex-1 items-center justify-center rounded-md px-3 text-sm font-medium sm:flex-none";

function Segmented({
  label,
  items,
}: {
  label: string;
  items: { href: string; label: string; active: boolean; testId?: string }[];
}) {
  return (
    <nav aria-label={label} className="flex rounded-lg bg-muted p-[3px]">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          scroll={false}
          aria-current={i.active ? "true" : undefined}
          data-testid={i.testId}
          className={cn(
            segment,
            i.active
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

/** Khoảng thực dùng của kỳ này (cắt đến hết ngày dữ liệu khi kỳ đang dở). */
function usedRange(vm: ComparisonReportVM) {
  return {
    start: vm.range.start,
    endExclusive: minDate(vm.range.endExclusive, addDays(vm.generatedFor, 1)),
  };
}

/** Có dữ liệu ghi sổ trong khoảng (UI3-4). VM cũ chưa có `dataStart` → coi như có. */
function hasDataIn(vm: ComparisonReportVM, r: { endExclusive: LocalDate }): boolean {
  if (vm.dataStart === undefined) return true;
  return vm.dataStart !== null && vm.dataStart < r.endExclusive;
}

const isCardRow = (r: ReportRowVM) => r.key === REPORT_CARD_PAYMENT_KEY;

function txHref(opts: {
  range: { start: LocalDate; endExclusive: LocalDate };
  categoryId?: string;
  accountId?: string;
  q?: string;
  type?: TransactionType;
  back: string;
}): string {
  const time: TimeFilter = {
    kind: "custom",
    start: opts.range.start,
    endExclusive: opts.range.endExclusive,
  };
  const p = transactionQueryToSearchParams({
    time,
    categoryId: opts.categoryId,
    accountId: opts.accountId,
    q: opts.q,
    type: opts.type,
  });
  p.set(BACK_PARAM, opts.back);
  return `/giao-dich?${p.toString()}`;
}

function rowTxHref(
  vm: ComparisonReportVM,
  row: ReportRowVM,
  state: ReportUrlState,
  back: string,
  range = usedRange(vm),
): string | null {
  const scope = { range, accountId: state.accountId, back };
  if (isCardRow(row)) return txHref({ ...scope, type: "transfer" });
  if (vm.query.breakdown === "category") return txHref({ ...scope, categoryId: row.key });
  if (vm.query.breakdown === "merchant") {
    return row.key ? txHref({ ...scope, q: row.key, categoryId: state.categoryId }) : null;
  }
  return null;
}

export function ReportView({
  vm,
  state,
  today,
  accounts,
  categories,
}: {
  vm: ComparisonReportVM;
  state: ReportUrlState;
  today: LocalDate;
  accounts: AccountRef[];
  categories: CategoryRef[];
}) {
  const money = useMoney();
  const back = reportHref(state);
  const t = vm.totals;
  const isAvg = state.compare === "avg";
  const range = usedRange(vm);
  const lastDataDay = addDays(range.endExclusive, -1);
  const hasFilters = Boolean(state.accountId || state.categoryId || state.merchant || state.group);
  // UI3-4: kỳ trước ngày có dữ liệu đầu tiên là "thiếu dữ liệu" (—), khác kỳ đủ phạm vi mà tổng bằng ¥0.
  const currentMissing = !hasDataIn(vm, range);
  const prevMissing = !isAvg && !hasDataIn(vm, t.previousRange);
  const comparison = isAvg ? t.average : prevMissing ? null : t.previousSamePoint;
  const noCurrentData =
    currentMissing ||
    (hasFilters && vm.rows.length === 0 && vm.purchaseCount === 0 && t.current === 0);
  const usedLabel = fmtRange(range, today);
  const isWallet = vm.measure === "wallet";
  const sampleCount = t.averagePeriods.length;

  const compareCaption = isAvg ? (
    sampleCount === 0 ? (
      "Chưa có kỳ hoàn tất đủ dữ liệu để tính trung bình."
    ) : t.partialPeriod ? (
      <>
        Đang so kỳ chưa kết thúc với trung bình trọn kỳ của {sampleCount} kỳ (
        {t.partialPeriod.daysElapsed}/{t.partialPeriod.daysTotal} ngày đã qua).
      </>
    ) : (
      <>Trung bình của {sampleCount} kỳ đã hoàn tất.</>
    )
  ) : (
    <>So với {t.previousRange.label}.</>
  );

  return (
    <div className="flex flex-col gap-5 lg:gap-6">
      {/* Mốc so sánh + thước đo */}
      <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center">
        <Segmented
          label="Mốc so sánh"
          items={[
            {
              href: reportHref(state, { compare: "prev" }),
              label: "Kỳ trước cùng mốc",
              active: !isAvg,
            },
            {
              href: reportHref(state, { compare: "avg" }),
              label: "Trung bình các kỳ đã hoàn tất",
              active: isAvg,
              testId: "compare-average",
            },
          ]}
        />
        <Segmented
          label="Thước đo"
          items={[
            {
              href: reportHref(state, { measure: "wallet" }),
              label: MEASURE_LABELS.wallet,
              active: isWallet,
              testId: "measure-wallet",
            },
            {
              href: reportHref(state, { measure: "my_cost" }),
              label: MEASURE_LABELS.my_cost,
              active: !isWallet,
            },
          ]}
        />
        {isAvg ? (
          <form method="get" action="/bao-cao" className="flex items-end gap-2">
            {hiddenFields(state, ["avg"]).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <div className="flex flex-col gap-1">
              <label htmlFor="report-avg" className="text-sm font-medium">
                Số kỳ lấy trung bình
              </label>
              <input
                id="report-avg"
                name="avg"
                type="number"
                inputMode="numeric"
                min={1}
                max={12}
                defaultValue={state.averageCount}
                aria-describedby="report-avg-hint"
                className="num h-11 w-24 rounded-lg border border-input bg-card px-3 text-base"
              />
            </div>
            <Button type="submit" variant="outline">
              Áp dụng
            </Button>
            <p id="report-avg-hint" className="sr-only">
              Nhập số kỳ từ 1 đến 12.
            </p>
          </form>
        ) : null}
      </div>

      <ReportFilters state={state} accounts={accounts} categories={categories} />

      <div className="flex flex-col gap-1 text-sm">
        <p className="font-medium">
          {MEASURE_LABELS[vm.measure]} ·{" "}
          <span className="font-normal text-muted-foreground">{MEASURE_HINTS[vm.measure]}</span>
        </p>
        <p className="num text-muted-foreground" data-testid="report-compare-caption">
          Số liệu kỳ này đến hết {fmtDateFull(lastDataDay)}. {compareCaption}
          {isAvg && sampleCount > 0
            ? ` Số tiền trung bình được làm tròn đến ${money.unitWord}.`
            : ""}
        </p>
        {t.spendingGap ? (
          // #31: giải thích vì sao khác "Đã chi" ở Giao dịch (D31: Tổng quan đã gộp).
          <p className="num text-muted-foreground" data-testid="report-spending-gap">
            Tổng chi trừ hoàn tiền cùng khoảng là {money.format(t.spendingGap.spending)} (con số
            &ldquo;Chi&rdquo; ở Giao dịch). Chênh {money.format(t.spendingGap.difference)} là phần
            người khác chịu và hoàn tiền được tính vào ngày mua gốc.
          </p>
        ) : null}
      </div>

      {noCurrentData ? (
        hasFilters ? (
          <EmptyState
            title="Không có kết quả khớp bộ lọc."
            action={
              <Button asChild variant="outline">
                <Link
                  href={reportHref(state, {
                    accountId: undefined,
                    categoryId: undefined,
                    merchant: undefined,
                    group: undefined,
                  })}
                >
                  Xóa bộ lọc
                </Link>
              </Button>
            }
          />
        ) : (
          <EmptyState
            title="Chưa có dữ liệu kỳ này."
            description="Mốc so sánh vẫn được giữ. Xem khoảng khác hoặc nhập giao dịch từ sao kê."
            action={
              <>
                <Button asChild variant="outline">
                  <Link href="/giao-dich/nhap">Nhập CSV</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href={reportHref(state, { time: { kind: "payPeriod", anchor: today } })}>
                    Về kỳ hiện tại
                  </Link>
                </Button>
              </>
            }
          />
        )
      ) : null}

      {/* KPI: Kỳ này · Kỳ so sánh · Chênh lệch */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-4" data-testid="report-kpis">
        <KpiCard
          className="col-span-2 lg:col-span-1"
          label={isWallet ? "Chi ròng từ ví · Kỳ này" : "Kỳ này"}
          value={
            noCurrentData ? (
              "—"
            ) : (
              <Link
                href={txHref({ range, accountId: state.accountId, back })}
                className="underline-offset-4 hover:underline focus-visible:underline"
              >
                <Money value={t.current} tone={isWallet ? "flow" : "signed"} />
              </Link>
            )
          }
          caption={
            <span className="num">
              {usedLabel}
              {isWallet
                ? ". Chi từ tài khoản thanh khoản trừ hoàn tiền và khoản nhận lại, cộng trả thẻ."
                : ""}
            </span>
          }
          status={
            !isWallet && t.current < 0 ? (
              <span className="text-muted-foreground">Tổng chi ròng âm do có hoàn tiền.</span>
            ) : null
          }
        />
        <KpiCard
          label={isWallet ? "Chi ròng từ ví · Kỳ so sánh" : "Kỳ so sánh"}
          value={
            comparison === null ? (
              "—"
            ) : isAvg ? (
              <Money value={comparison} tone={isWallet ? "flow" : "plain"} />
            ) : (
              <Link
                href={txHref({
                  range: {
                    start: t.previousRange.start,
                    endExclusive: t.previousRange.endExclusive,
                  },
                  accountId: state.accountId,
                  back,
                })}
                className="underline-offset-4 hover:underline focus-visible:underline"
              >
                <Money value={comparison} tone={isWallet ? "flow" : "plain"} />
              </Link>
            )
          }
          caption={
            <span className="num">
              {isAvg
                ? sampleCount > 0
                  ? `Trung bình ${sampleCount} kỳ`
                  : "Chưa có kỳ hoàn tất đủ dữ liệu"
                : t.previousRange.label}
            </span>
          }
        />
        <KpiCard
          label="Chênh lệch"
          value={
            comparison === null || noCurrentData ? (
              "—"
            ) : (
              <Money value={t.current - comparison} sign="always" />
            )
          }
          status={
            comparison === null || noCurrentData ? null : (
              <span className="num text-muted-foreground">
                {deltaText(
                  t.current,
                  comparison,
                  isAvg ? `Bằng trung bình ${sampleCount} kỳ` : "Bằng kỳ trước",
                  money.currency,
                )}
              </span>
            )
          }
          caption={
            comparison === 0 && !noCurrentData ? (
              "Không có mẫu số để tính tỷ lệ."
            ) : comparison === null ? (
              isAvg ? (
                "Chưa có kỳ hoàn tất đủ dữ liệu để tính trung bình."
              ) : (
                <>Chưa có dữ liệu kỳ trước cho {t.previousRange.label}.</>
              )
            ) : undefined
          }
        />
      </div>

      {vm.wallet ? (
        <dl
          className="grid grid-cols-3 gap-3 rounded-xl border border-border bg-card p-4 text-sm"
          data-testid="wallet-flows"
        >
          <div>
            <dt className="text-muted-foreground">Tiền vào</dt>
            <dd className="text-kpi-2 font-[650]">
              <Money value={vm.wallet.inflow} sign="always" tone="flow" />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Tiền ra</dt>
            <dd className="text-kpi-2 font-[650]">
              <Money value={-vm.wallet.outflow} tone="flow" />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Thay đổi ròng</dt>
            <dd className="text-kpi-2 font-[650]">
              <Money value={vm.wallet.net} sign="always" tone="flow" />
            </dd>
          </div>
          <p className="col-span-3 text-caption font-medium text-muted-foreground">
            Mua bằng thẻ phản ánh vào ví khi trả thẻ. Chuyển giữa hai tài khoản đang xem có tác động
            ròng {money.format(0)}.
          </p>
        </dl>
      ) : (
        <p className="text-sm">
          <TextLink href="/nguoi">Xem phần chi hộ và khoản đã nhận lại</TextLink>
        </p>
      )}

      {isAvg ? <AveragePeriods vm={vm} /> : null}

      <div className="grid items-start gap-4 lg:grid-cols-12 desk:gap-6">
        <SeriesChart
          vm={vm}
          state={state}
          back={back}
          isAvg={isAvg}
          usedLabel={usedLabel}
          currentMissing={currentMissing}
          className="lg:col-span-7"
        />
        <GroupsCard vm={vm} state={state} missing={currentMissing} className="lg:col-span-5" />
      </div>

      <BreakdownTable vm={vm} state={state} back={back} isAvg={isAvg} />
    </div>
  );
}

function ReportFilters({
  state,
  accounts,
  categories,
}: {
  state: ReportUrlState;
  accounts: AccountRef[];
  categories: CategoryRef[];
}) {
  const account = accounts.find((a) => a.id === state.accountId);
  const category = categories.find((c) => c.id === state.categoryId);
  const chips: { label: string; href: string }[] = [];
  if (account)
    chips.push({ label: account.name, href: reportHref(state, { accountId: undefined }) });
  if (category)
    chips.push({ label: category.name, href: reportHref(state, { categoryId: undefined }) });
  if (state.merchant)
    chips.push({ label: state.merchant, href: reportHref(state, { merchant: undefined }) });
  if (state.group)
    chips.push({
      label: GROUP_LABELS[state.group] ?? state.group,
      href: reportHref(state, { group: undefined }),
    });
  const omit = ["account", "category", "merchant", "group"];
  return (
    <div className="flex flex-col gap-2">
      <details className="group rounded-xl border border-border bg-card" open={false}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium">
          <Filter aria-hidden="true" className="size-4" />
          Bộ lọc
          {chips.length ? (
            <span className="num text-muted-foreground">({chips.length})</span>
          ) : null}
          <ChevronRight
            aria-hidden="true"
            className="ml-auto size-4 transition-transform group-open:rotate-90"
          />
        </summary>
        <form
          method="get"
          action="/bao-cao"
          aria-label="Bộ lọc báo cáo"
          className="grid gap-3 border-t border-border p-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end"
        >
          {hiddenFields(state, omit).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          <FilterSelect
            id="rf-account"
            name="account"
            label="Tài khoản"
            value={state.accountId}
            options={accounts
              .filter((a) => !a.archived)
              .map((a) => ({ value: a.id, label: a.name }))}
          />
          <FilterSelect
            id="rf-category"
            name="category"
            label="Danh mục"
            value={state.categoryId}
            options={categories
              .filter((c) => c.kind === "expense" && !c.archived)
              .map((c) => ({ value: c.id, label: c.name }))}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rf-merchant" className="text-sm font-medium">
              Cửa hàng
            </label>
            <input
              id="rf-merchant"
              name="merchant"
              defaultValue={state.merchant ?? ""}
              maxLength={100}
              className="h-11 rounded-lg border border-input bg-card px-3 text-base"
            />
          </div>
          <FilterSelect
            id="rf-group"
            name="group"
            label="Nhóm khoản chi"
            value={state.group}
            options={REPORT_GROUP_KEYS.map((g) => ({ value: g, label: GROUP_LABELS[g] ?? g }))}
          />
          <Button type="submit">
            <ListFilter aria-hidden="true" />
            Áp dụng
          </Button>
        </form>
      </details>
      {chips.length ? (
        <div className="flex flex-wrap items-center gap-2" aria-label="Bộ lọc đang áp dụng">
          {chips.map((c) => (
            <Link
              key={c.label}
              href={c.href}
              className="inline-flex min-h-11 items-center gap-1 rounded-full border border-border bg-card px-3 text-sm"
              aria-label={`Gỡ bộ lọc ${c.label}`}
            >
              {c.label}
              <X aria-hidden="true" className="size-4" />
            </Link>
          ))}
          <TextLink
            href={reportHref(state, {
              accountId: undefined,
              categoryId: undefined,
              merchant: undefined,
              group: undefined,
            })}
          >
            Xóa bộ lọc
          </TextLink>
        </div>
      ) : null}
    </div>
  );
}

function FilterSelect({
  id,
  name,
  label,
  value,
  options,
}: {
  id: string;
  name: string;
  label: string;
  value?: string;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select
        id={id}
        name={name}
        defaultValue={value ?? ""}
        className="h-11 rounded-lg border border-input bg-card px-3 text-base"
      >
        <option value="">Tất cả</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function AveragePeriods({ vm }: { vm: ComparisonReportVM }) {
  const t = vm.totals;
  return (
    <details className="rounded-xl border border-border bg-card" data-testid="average-periods">
      <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium">
        Xem các kỳ được dùng · {t.averagePeriods.length} kỳ được dùng
        {t.excludedPeriods.length ? ` · ${t.excludedPeriods.length} kỳ bị loại` : ""}
      </summary>
      <div className="flex flex-col gap-2 border-t border-border p-4 text-sm">
        {t.averagePeriods.length === 0 ? (
          <p>Chưa có kỳ hoàn tất đủ dữ liệu để tính trung bình.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {t.averagePeriods.map((p) => (
              <li key={p.start} className="num">
                {p.label}
              </li>
            ))}
          </ul>
        )}
        {t.excludedPeriods.length ? (
          <ul className="flex flex-col gap-1 text-muted-foreground">
            {t.excludedPeriods.map((p) => (
              <li key={p.range.start} className="num">
                {p.range.label} chưa đủ dữ liệu và được loại khỏi trung bình ({p.reason}).
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </details>
  );
}

function SeriesChart({
  vm,
  state,
  back,
  isAvg,
  usedLabel,
  currentMissing,
  className,
}: {
  vm: ComparisonReportVM;
  state: ReportUrlState;
  back: string;
  isAvg: boolean;
  usedLabel: string;
  currentMissing: boolean;
  className?: string;
}) {
  const money = useMoney();
  const labelOf = (s: ComparisonReportVM["series"][number]) =>
    s.isPartial ? usedLabel : s.range.label;
  const missing = (s: ComparisonReportVM["series"][number], i: number) =>
    i === vm.series.length - 1 ? currentMissing : !hasDataIn(vm, s.range);
  const max = Math.max(1, ...vm.series.map((s) => Math.abs(s.total)));
  const hasNegative = vm.series.some((s) => s.total < 0);
  const avg = vm.totals.average;
  const linkFor = (s: ComparisonReportVM["series"][number]) =>
    txHref({
      range: {
        start: s.range.start,
        endExclusive: s.isPartial ? addDays(vm.generatedFor, 1) : s.range.endExclusive,
      },
      accountId: state.accountId,
      back,
    });
  return (
    <ChartFrame
      title="Xu hướng theo kỳ"
      className={className}
      summary={
        <span className="num">
          {MEASURE_LABELS[vm.measure]}. Các kỳ trước tính trọn kỳ; kỳ này tính {usedLabel}.
          {isAvg && avg !== null ? ` Trung bình ${money.format(avg)}.` : ""}
        </span>
      }
      legend={
        <>
          <LegendSwatch label="Kỳ này" color="var(--chart-1)" shape="bar" />
          <LegendSwatch label="Các kỳ trước" color="var(--chart-2)" shape="bar-outline" />
          {hasNegative ? <LegendSwatch label="Đường 0" color="var(--input)" shape="vline" /> : null}
        </>
      }
      table={
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <caption className="sr-only">Tổng theo kỳ</caption>
            <thead className="bg-muted">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-semibold">
                  Khoảng
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  Tổng
                </th>
              </tr>
            </thead>
            <tbody>
              {vm.series.map((s, i) => (
                <tr key={s.range.start} className="border-t border-border">
                  <th scope="row" className="num px-3 py-2 text-left font-medium">
                    {labelOf(s)}
                    {s.isPartial ? " · đang dở" : ""}
                  </th>
                  <td className="num px-3 py-2 text-right">
                    {missing(s, i) ? "— · Chưa có dữ liệu" : money.format(s.total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      }
    >
      <ul className="flex flex-col gap-2.5" data-testid="report-series">
        {vm.series.map((s, i) => {
          const isCurrent = i === vm.series.length - 1;
          if (missing(s, i)) {
            return (
              <li key={s.range.start} className="grid grid-cols-[9.5rem_1fr] items-center gap-2">
                <span className="num text-caption font-medium text-muted-foreground">
                  {labelOf(s)}
                </span>
                <span className="text-sm text-muted-foreground">— · Chưa có dữ liệu</span>
              </li>
            );
          }
          const width = `${(Math.abs(s.total) / max) * (hasNegative ? 50 : 100)}%`;
          const style = hasNegative
            ? s.total < 0
              ? { width, right: "50%" }
              : { width, left: "50%" }
            : { width, left: 0 };
          return (
            <li key={s.range.start} className="grid grid-cols-[9.5rem_1fr_auto] items-center gap-2">
              <span className="num text-caption font-medium text-muted-foreground">
                {labelOf(s)}
                {s.isPartial ? <span className="block">Đang dở</span> : null}
              </span>
              <div className="relative h-3 w-full" aria-hidden="true">
                {hasNegative ? (
                  <div className="absolute inset-y-[-2px] left-1/2 w-px bg-input" />
                ) : null}
                <div
                  className={cn(
                    "absolute inset-y-0 rounded-full",
                    isCurrent
                      ? "bg-chart-1"
                      : "border-[1.5px] border-dashed border-chart-2 bg-chart-2/25",
                  )}
                  style={style}
                />
              </div>
              <Link
                href={linkFor(s)}
                className="num inline-flex min-h-11 items-center justify-end text-sm underline-offset-4 hover:underline"
                aria-label={`${labelOf(s)}: ${money.format(s.total)}, xem giao dịch gốc`}
              >
                {money.format(s.total)}
              </Link>
            </li>
          );
        })}
      </ul>
    </ChartFrame>
  );
}

function GroupsCard({
  vm,
  state,
  missing,
  className,
}: {
  vm: ComparisonReportVM;
  state: ReportUrlState;
  missing: boolean;
  className?: string;
}) {
  const money = useMoney();
  const total = vm.byGroup.reduce((s, g) => s + g.total, 0);
  return (
    <section
      aria-labelledby="groups-heading"
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:p-5",
        className,
      )}
      data-testid="report-groups"
    >
      <h2 id="groups-heading" className="text-block font-[650] lg:text-block-lg">
        Nhóm khoản chi
      </h2>
      <ul className="flex flex-col divide-y divide-border">
        {vm.byGroup.map((g) => {
          const filterable = g.group !== "card_payment" && !missing;
          return (
            <li key={g.group} className="flex items-center justify-between gap-3 py-1">
              <span className="font-medium">{GROUP_LABELS[g.group] ?? g.group}</span>
              <span className="flex items-center gap-2">
                {missing ? (
                  <span className="font-semibold">—</span>
                ) : (
                  <Money value={g.total} tone="signed" className="font-semibold" />
                )}
                {filterable ? (
                  <Link
                    href={reportHref(state, { group: g.group as ReportUrlState["group"] })}
                    className="inline-flex min-h-11 items-center gap-0.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
                    aria-label={`Xem nhóm ${GROUP_LABELS[g.group]}`}
                  >
                    Xem
                    <ChevronRight aria-hidden="true" className="size-4" />
                  </Link>
                ) : g.group === "card_payment" ? (
                  <span className="inline-flex min-h-11 items-center text-caption text-muted-foreground">
                    Xem kỳ sao kê
                  </span>
                ) : (
                  <span className="inline-flex min-h-11 items-center" aria-hidden="true" />
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="num text-caption font-medium text-muted-foreground">
        Tổng các nhóm {money.format(total)}. Dòng chưa gán nhóm nằm ở Chưa phân nhóm để tổng không
        hụt.
      </p>
    </section>
  );
}

const SORT_LABELS: Record<SortBy, string> = {
  name: "Tên",
  count: "Số lần mua",
  average: "Chi trung bình mỗi lần",
  total: "Tổng chi",
};

function BreakdownTable({
  vm,
  state,
  back,
  isAvg,
}: {
  vm: ComparisonReportVM;
  state: ReportUrlState;
  back: string;
  isAvg: boolean;
}) {
  const money = useMoney();
  const by = vm.query.breakdown;
  const nameLabel = by === "merchant" ? "Cửa hàng" : by === "group" ? "Nhóm" : "Danh mục";
  const sortHeader = (key: SortBy, align: "left" | "right") => {
    const active = state.sort.by === key;
    const nextDir = active && state.sort.dir === "desc" ? "asc" : "desc";
    const label = key === "name" ? nameLabel : SORT_LABELS[key];
    return (
      <th
        scope="col"
        aria-sort={active ? (state.sort.dir === "asc" ? "ascending" : "descending") : undefined}
        className={cn("px-4 py-1 font-semibold", align === "right" ? "text-right" : "text-left")}
      >
        <Link
          href={reportHref(state, { sort: { by: key, dir: nextDir } })}
          scroll={false}
          className={cn(
            "inline-flex min-h-11 items-center gap-1 underline-offset-4 hover:underline",
            align === "right" && "justify-end",
          )}
        >
          {label}
          <span className="sr-only">, sắp xếp theo {label}</span>
          {active ? (
            state.sort.dir === "asc" ? (
              <ArrowUp aria-hidden="true" className="size-4" />
            ) : (
              <ArrowDown aria-hidden="true" className="size-4" />
            )
          ) : null}
        </Link>
      </th>
    );
  };
  // D46 (BUG-05): kỳ so sánh chưa có dữ liệu (trước ngày bắt đầu ghi) ⇒ "—", không coi là 0.
  const prevMissing = !isAvg && !hasDataIn(vm, vm.totals.previousRange);
  const avgMissing = isAvg && vm.totals.averagePeriods.length === 0;
  const cmpOf = (r: ReportRowVM) =>
    prevMissing || avgMissing
      ? null
      : isAvg
        ? r.comparison.average
        : r.comparison.previousSamePoint;
  const equalText = isAvg
    ? `Bằng trung bình ${vm.totals.averagePeriods.length} kỳ`
    : "Bằng kỳ trước";
  const sum = vm.rows.reduce((s, r) => s + r.total, 0);

  return (
    <section aria-labelledby="breakdown-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="breakdown-heading" className="text-block font-[650] lg:text-block-lg">
          Theo {nameLabel.toLowerCase()}
        </h2>
        <nav aria-label="Phân tích theo" className="flex rounded-lg bg-muted p-[3px]">
          {(
            [
              ["merchant", "Theo cửa hàng"],
              ["category", "Theo danh mục"],
            ] as const
          ).map(([key, label]) => (
            <Link
              key={key}
              href={reportHref(state, { breakdown: key })}
              scroll={false}
              aria-current={by === key ? "true" : undefined}
              className={cn(
                segment,
                by === key
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </Link>
          ))}
        </nav>
      </div>
      <p className="num text-sm text-muted-foreground" data-testid="breakdown-summary">
        {vm.purchaseCount} lần mua · Tổng {money.format(sum)}
      </p>
      {vm.measure === "wallet" ? (
        <Notice>
          Khoản trả thẻ chưa quy theo từng cửa hàng và không tính là lần mua. Mở hàng Trả thẻ để xem
          các khoản trả.
        </Notice>
      ) : null}
      {vm.rows.length === 0 ? (
        <EmptyState title="Chưa có dữ liệu kỳ này." />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block">
            <table className="w-full text-sm" data-testid="breakdown-table">
              <caption className="sr-only">
                {MEASURE_LABELS[vm.measure]} theo {nameLabel.toLowerCase()}, {vm.range.label}
              </caption>
              <thead className="bg-muted">
                <tr>
                  {sortHeader("name", "left")}
                  {sortHeader("count", "right")}
                  {sortHeader("average", "right")}
                  {sortHeader("total", "right")}
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    {isAvg ? "Trung bình kỳ" : "Kỳ so sánh"}
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    <span className="sr-only">Giao dịch gốc</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {vm.rows.map((r) => {
                  const href = rowTxHref(vm, r, state, back);
                  const cmp = cmpOf(r);
                  return (
                    <tr key={r.key || "none"} className="border-t border-border">
                      <th scope="row" className="px-4 py-1 text-left font-medium">
                        {r.label}
                      </th>
                      <td className="num px-4 py-1 text-right">
                        {isCardRow(r) ? (
                          <span title="Trả thẻ không phải lần mua.">—</span>
                        ) : (
                          r.count
                        )}
                      </td>
                      <td className="num px-4 py-1 text-right">
                        {r.averagePerPurchase === null ? (
                          <span title="Không có lần mua để tính trung bình.">—</span>
                        ) : (
                          money.format(r.averagePerPurchase)
                        )}
                      </td>
                      <td className="num px-4 py-1 text-right font-semibold">
                        <Money value={r.total} tone="signed" />
                      </td>
                      <td className="num px-4 py-1 text-right text-muted-foreground">
                        {cmp === null ? "—" : money.format(cmp)}
                        <span className="block text-caption">
                          {deltaText(r.total, cmp, equalText, money.currency)}
                        </span>
                      </td>
                      <td className="px-4 py-1 text-right">
                        {href ? (
                          <TextLink href={href} aria-label={`Xem giao dịch gốc của ${r.label}`}>
                            Giao dịch
                          </TextLink>
                        ) : by === "group" ? (
                          <TextLink
                            href={reportHref(state, {
                              group: r.key as ReportUrlState["group"],
                              breakdown: "category",
                            })}
                          >
                            Xem
                          </TextLink>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul
            className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card md:hidden"
            data-testid="breakdown-list"
          >
            {vm.rows.map((r) => {
              const href = rowTxHref(vm, r, state, back);
              return (
                <li key={r.key || "none"} className="flex flex-col gap-0.5 px-4 py-2">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-medium">{r.label}</span>
                    <Money value={r.total} tone="signed" className="font-semibold" />
                  </span>
                  <span className="num text-caption font-medium text-muted-foreground">
                    {isCardRow(r) ? "Không tính là lần mua" : `${r.count} lần`} ·{" "}
                    {r.averagePerPurchase === null
                      ? "—"
                      : `${money.format(r.averagePerPurchase)} / lần`}{" "}
                    · {deltaText(r.total, cmpOf(r), equalText, money.currency)}
                  </span>
                  {href ? (
                    <TextLink href={href} className="self-start">
                      Xem giao dịch
                    </TextLink>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <p className="text-caption font-medium text-muted-foreground">
        Một giao dịch mua được tính một lần trong mỗi hàng phù hợp. Chi trung bình mỗi lần = Tổng
        chi chia số lần mua. Tiền được trả lại cho một lần mua (nếu có) trừ vào chính lần mua đó.
        {vm.generatedFor ? ` Cập nhật đến ${fmtDate(vm.generatedFor, vm.generatedFor)}.` : ""}
      </p>
    </section>
  );
}
