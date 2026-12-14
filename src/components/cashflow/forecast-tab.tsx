"use client";

import { useMoney } from "@/components/providers/currency-provider";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Field, NativeSelect } from "@/components/forms/field";
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { AvailableComponentVM, CashflowVM, PlannedItemRef } from "@/contracts";
import { addDays, type LocalDate } from "@/domain/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChartFrame } from "@/components/charts/chart-frame";
import { KpiCard } from "@/components/common/kpi-card";
import { Notice } from "@/components/states/notice";
import { buildBalanceRows } from "@/lib/ui/balance-series";
import { fmtDate, fmtRange, paydayShiftNote, shortfallText } from "@/lib/ui/format";
import { DataCoverageNotice } from "@/components/states/data-coverage-notice";
import { cn } from "@/lib/utils";
import {
  DayStepper,
  ForecastChart,
  ForecastLegend,
  ForecastTable,
  type ForecastRow,
} from "./forecast-chart";
import { cardHref, occurrenceHref, type PlanContext } from "./plan-sources";
import { linkClass } from "./w2-ui";

const COMPONENT_LABEL: Record<AvailableComponentVM["kind"], string> = {
  current_balance: "Số dư hiện tại",
  confirmed_income: "Thu đã xác nhận",
  planned_expense: "Phải trả",
  reserve: "Dự phòng",
  goal_hold: "Tiền giữ cho quỹ",
};

/** Tab "Dự báo" (wave2-spec §5): KPI, biểu đồ thực tế/dự báo có mốc trả thẻ, bảng ngày, cấu thành. */
export function ForecastTab({
  vm,
  plan,
  initialDay,
  onOpenPlanned,
  onAddPlanned,
}: {
  vm: CashflowVM;
  plan: PlanContext;
  initialDay: LocalDate | null;
  onOpenPlanned: (p: PlannedItemRef) => void;
  onAddPlanned: () => void;
}) {
  const money = useMoney();
  const today = vm.today;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const scopeName = vm.accountScope?.length
    ? vm.liquidAccounts
        .filter((a) => vm.accountScope!.includes(a.id))
        .map((a) => a.name)
        .join(", ")
    : null;
  const rows: ForecastRow[] = useMemo(() => {
    const base = buildBalanceRows(vm.series, {
      today,
      nextPayday: vm.nextPayday,
      lowestDate: vm.lowestPoint.date,
      milestones: vm.milestones,
    });
    return base.map((r) => {
      const cards = plan.cardPayments.filter((c) => c.date === r.date);
      if (!cards.length) return r;
      // Khoản trả thẻ hiện bằng mốc riêng (ô vuông), không lặp lại trong danh sách sự kiện.
      const events = r.events.filter(
        (e) =>
          e.source !== "card" &&
          !(e.plannedItemId && plan.sources[e.plannedItemId]?.kind === "card"),
      );
      return { ...r, events, cardPayments: cards };
    });
  }, [vm, today, plan.cardPayments, plan.sources]);
  const forecastRows = rows.filter((r) => r.forecast !== null);
  const [selected, setSelectedState] = useState<LocalDate>(() => {
    const d = initialDay;
    return d && forecastRows.some((r) => r.date === d) ? d : vm.lowestPoint.date;
  });
  const setSelected = (d: LocalDate) => {
    setSelectedState(d);
    // Giữ ngày đang chọn trên URL mà không tải lại trang.
    const url = new URL(window.location.href);
    url.searchParams.set("ngay", d);
    window.history.replaceState(window.history.state, "", url.toString());
  };
  const selIndex = Math.max(
    0,
    forecastRows.findIndex((r) => r.date === selected),
  );
  const selRow = forecastRows[selIndex];
  const step = (d: number) => {
    const next = forecastRows[selIndex + d];
    if (next) setSelected(next.date);
  };
  const lastForecast =
    forecastRows[forecastRows.length - 1]?.date ?? addDays(vm.horizonEndExclusive, -1);
  const hasEvents = forecastRows.some(
    (r) => r.events.length > 0 || (r.cardPayments?.length ?? 0) > 0,
  );
  const unconfirmed = vm.plannedItems.filter((p) => p.direction === "in" && !p.confirmed);

  const componentLink = (c: AvailableComponentVM): { href?: string; onClick?: () => void } => {
    if (c.source === "recurring" && c.occurrenceKey)
      return { href: occurrenceHref(c.occurrenceKey) };
    if (c.source === "card") {
      const card = (vm.cardPayments ?? []).find(
        (x) => x.dueDate === c.date && (!c.accountId || x.paymentAccount?.id === c.accountId),
      );
      if (card) return { href: cardHref(card.card.id, card.statementKey) };
    }
    if (c.source === "loan") return { href: "/vay-no" };
    if (c.plannedItemId) {
      const p = vm.plannedItems.find((x) => x.id === c.plannedItemId);
      if (p) return { onClick: () => onOpenPlanned(p) };
    }
    if (c.kind === "current_balance") return { href: "/tai-khoan" };
    if (c.kind === "reserve") return { href: "/cai-dat" };
    if (c.kind === "goal_hold") return { href: "/quy-muc-tieu" };
    return {};
  };

  return (
    <div className="flex flex-col gap-5 lg:gap-6" data-testid="forecast-tab">
      <DataCoverageNotice nav={vm.historyNav} today={today} />
      <div className="grid gap-3 sm:grid-cols-3 lg:gap-4">
        <KpiCard
          label="Số dư hiện tại"
          testId="cf-balance"
          value={money.format(vm.currentBalance)}
          caption={
            <span className="num">
              Tính đến {fmtDate(today, today)} ·{" "}
              {scopeName ?? `${vm.liquidAccounts.length} tài khoản thanh khoản`}
            </span>
          }
          action={
            <Link href="/tai-khoan" className={linkClass}>
              Xem số dư theo tài khoản
            </Link>
          }
        />
        <KpiCard
          label="Số dư dự kiến theo ngày"
          testId="cf-projected"
          value={
            selRow?.forecast != null ? (
              <span className={cn(selRow.forecast < 0 && "text-negative")}>
                {money.format(selRow.forecast)}
              </span>
            ) : (
              "—"
            )
          }
          caption={
            selRow ? (
              <span className="num">
                Dự kiến cuối ngày {fmtDate(selRow.date, today)}, sau các khoản trong ngày.
              </span>
            ) : (
              "Chưa tải được dự báo."
            )
          }
          action={
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Ngày trước"
                onClick={() => step(-1)}
                disabled={selIndex <= 0}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
              <span className="num min-w-14 text-center font-semibold">
                {selRow ? fmtDate(selRow.date, today) : "—"}
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Ngày sau"
                onClick={() => step(1)}
                disabled={selIndex >= forecastRows.length - 1}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          }
        />
        <KpiCard
          label="Còn tiêu được đến kỳ lương"
          testId="cf-available"
          primary
          value={
            <span className={cn(vm.availableUntilPayday < 0 && "text-negative")}>
              {money.format(vm.availableUntilPayday)}
            </span>
          }
          status={
            vm.shortfall ? (
              <span className="num font-semibold text-negative">
                {shortfallText(vm.shortfall, today)}
              </span>
            ) : null
          }
          caption={
            <span className="num">
              Tất cả tài khoản thanh khoản · đến trước ngày lương {fmtDate(vm.nextPayday, today)}
              {paydayShiftNote(vm.paydayShiftedFrom, today)}.
            </span>
          }
          action={
            <a href="#cau-thanh" className={linkClass}>
              Xem cách tính
            </a>
          }
          className="[&_.type-kpi]:type-kpi-2 lg:[&_.type-kpi]:type-kpi-2-lg"
        />
      </div>

      {vm.shortfall ? (
        <Notice tone="negative" title={shortfallText(vm.shortfall, today)}>
          {vm.shortfall.causes.map((c) => (
            <span key={`${c.label}-${c.date}`} className="num block">
              {c.label} đến hạn ngày {fmtDate(c.date, today)}, cần trả{" "}
              {money.format(Math.abs(c.amount))}.
            </span>
          ))}
        </Notice>
      ) : null}

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Tài khoản đang xem" className="w-full sm:w-72">
          {(p) => (
            <NativeSelect
              {...p}
              value={vm.accountScope?.[0] ?? ""}
              onChange={(e) => {
                const params = new URLSearchParams(searchParams.toString());
                if (e.target.value) params.set("xem", e.target.value);
                else params.delete("xem");
                router.replace(`${pathname}?${params.toString()}`, { scroll: false });
              }}
              data-testid="account-scope"
            >
              <option value="">Tất cả tài khoản thanh khoản</option>
              {vm.liquidAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        {scopeName ? (
          <p className="pb-3 text-sm text-muted-foreground">
            Số dư, biểu đồ và ngày thấp nhất chỉ tính {scopeName}. Còn tiêu được vẫn tính toàn bộ
            thanh khoản.
          </p>
        ) : null}
      </div>

      <p
        className="num flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground"
        data-testid="forecast-range"
      >
        <span>
          Dự báo {fmtRange({ start: today, endExclusive: addDays(lastForecast, 1) }, today)} · Lịch
          sử {vm.historyRange.label}
        </span>
        <Link href="/cai-dat" className={linkClass}>
          Đổi số ngày dự báo
        </Link>
      </p>

      {!hasEvents ? (
        <Notice
          tone="info"
          title="Chưa có khoản đã xác nhận trong phạm vi này."
          action={
            <Button type="button" variant="outline" onClick={onAddPlanned}>
              Thêm kế hoạch
            </Button>
          }
        />
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-12 desk:gap-6">
        <ChartFrame
          title="Dự báo số dư theo ngày"
          className="lg:col-span-8"
          summary={
            <span className="num">
              Thấp nhất {fmtDate(vm.lowestPoint.date, today)} ·{" "}
              {money.format(vm.lowestPoint.balance)} · Ngày lương {fmtDate(vm.nextPayday, today)}
              {plan.cardPayments.length > 0
                ? ` · Trả thẻ ${plan.cardPayments.map((c) => fmtDate(c.date, today)).join(", ")}`
                : ""}
              .
            </span>
          }
          legend={<ForecastLegend />}
          table={
            <ForecastTable
              rows={rows}
              today={today}
              onSelect={setSelected}
              selectedDate={selected}
            />
          }
        >
          {rows.length > 0 ? (
            <DayStepper rows={rows} selected={selected} onSelect={setSelected} today={today}>
              <ForecastChart
                rows={rows}
                today={today}
                nextPayday={vm.nextPayday}
                lowest={vm.lowestPoint}
                selectedDate={selected}
              />
            </DayStepper>
          ) : (
            <p className="flex h-60 items-center text-sm text-muted-foreground lg:h-80">
              Chưa tải được dự báo.
            </p>
          )}
          {selRow ? (
            <details
              className="rounded-lg border border-border p-3 text-sm"
              data-testid="day-items"
            >
              <summary className="min-h-11 cursor-pointer content-center font-medium text-primary">
                Xem khoản trong ngày {fmtDate(selRow.date, today)}
              </summary>
              {selRow.events.length === 0 && !selRow.cardPayments?.length ? (
                <p className="mt-1 text-muted-foreground">Không có khoản đến hạn trong ngày này.</p>
              ) : (
                <ul className="mt-1 flex flex-col">
                  {(selRow.cardPayments ?? []).map((c) => (
                    <li key={c.href} className="flex items-center justify-between gap-2">
                      <Link href={c.href} className={linkClass}>
                        {c.label}
                      </Link>
                      <span className="num">{money.format(-Math.abs(c.amount))}</span>
                    </li>
                  ))}
                  {selRow.events.map((e, i) => {
                    const p = e.plannedItemId
                      ? vm.plannedItems.find((x) => x.id === e.plannedItemId)
                      : undefined;
                    return (
                      <li key={i} className="flex items-center justify-between gap-2">
                        {p ? (
                          <button
                            type="button"
                            className={cn(linkClass, "text-left")}
                            onClick={() => onOpenPlanned(p)}
                          >
                            {e.label}
                          </button>
                        ) : e.occurrenceKey ? (
                          <Link href={occurrenceHref(e.occurrenceKey)} className={linkClass}>
                            {e.label} · Từ lịch định kỳ
                          </Link>
                        ) : (
                          <span className="inline-flex min-h-11 items-center">{e.label}</span>
                        )}
                        <span className="num">
                          {money.format(e.amount, { sign: "always" })}
                          {e.overdue ? " · Quá hạn" : ""}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </details>
          ) : null}
        </ChartFrame>

        <section
          id="cau-thanh"
          aria-label="Dòng cấu thành"
          className="flex scroll-mt-24 flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:col-span-4 lg:p-5"
        >
          <h2 className="type-block font-[650] lg:type-block-lg">Dòng cấu thành</h2>
          <p className="type-caption font-medium text-muted-foreground">
            Còn tiêu được = Số dư hiện tại + thu đã xác nhận − khoản phải trả − dự phòng − tiền giữ
            cho quỹ. Tính cho toàn bộ thanh khoản.
          </p>
          <table className="w-full text-sm" data-testid="components-table">
            <caption className="sr-only">Các dòng tạo nên số còn tiêu được đến kỳ lương</caption>
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="py-2 text-left font-medium">
                  Ngày
                </th>
                <th scope="col" className="py-2 text-left font-medium">
                  Khoản
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  Tiền
                </th>
              </tr>
            </thead>
            <tbody>
              {vm.components.map((c, i) => {
                const link = componentLink(c);
                const name = (
                  <>
                    {c.label || COMPONENT_LABEL[c.kind]}
                    {c.overdue ? (
                      <Badge variant="outline" className="ml-1 border-warning/50 text-warning">
                        Quá hạn
                      </Badge>
                    ) : null}
                  </>
                );
                return (
                  <tr key={i} className="border-b border-border">
                    <td className="num py-1 text-muted-foreground">
                      {c.date ? fmtDate(c.date, today) : "—"}
                    </td>
                    <th scope="row" className="py-1 text-left font-medium">
                      {link.href ? (
                        <Link
                          href={link.href}
                          className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
                        >
                          {name}
                        </Link>
                      ) : link.onClick ? (
                        <button
                          type="button"
                          onClick={link.onClick}
                          className="inline-flex min-h-11 items-center text-left underline-offset-4 hover:underline"
                        >
                          {name}
                        </button>
                      ) : (
                        <span className="inline-flex min-h-11 items-center">{name}</span>
                      )}
                    </th>
                    <td className="num py-1 text-right font-medium">
                      {money.format(c.amount, {
                        sign: c.kind === "current_balance" ? "auto" : "always",
                      })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={2} className="py-2 text-left font-semibold">
                  Tổng còn tiêu được
                </th>
                <td
                  className={cn(
                    "num py-2 text-right font-bold",
                    vm.availableUntilPayday < 0 && "text-negative",
                  )}
                >
                  {money.format(vm.availableUntilPayday)}
                </td>
              </tr>
            </tfoot>
          </table>
        </section>
      </div>

      <section
        aria-labelledby="outside-title"
        className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 lg:p-5"
      >
        <h2 id="outside-title" className="type-block font-[650] lg:type-block-lg">
          Ngoài phép tính
        </h2>
        <ul className="flex flex-col gap-1 text-sm">
          <li className="flex flex-wrap items-center justify-between gap-2">
            <span>Thu chưa xác nhận · {unconfirmed.length} khoản</span>
            <Link href="/dong-tien?tab=ke-hoach#ngoai" className={linkClass}>
              Xem khoản thu chưa xác nhận
            </Link>
          </li>
          <li className="flex flex-wrap items-center justify-between gap-2">
            <span>Khoản đã khớp · {plan.matched.length} khoản</span>
            <Link href="/dong-tien?tab=ke-hoach#ngoai" className={linkClass}>
              Xem kế hoạch
            </Link>
          </li>
          {vm.goalReserve && vm.goalReserve.total > 0 ? (
            <li className="flex flex-col gap-1" data-testid="goal-reserve">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="num">
                  Tiền giữ cho quỹ {money.format(vm.goalReserve.total)} · đã trừ một lần trong còn
                  tiêu được, dự báo số dư không trừ
                </span>
                <Link href="/quy-muc-tieu" className={linkClass}>
                  Quỹ mục tiêu
                </Link>
              </span>
              <ul className="num flex flex-wrap gap-x-4 text-muted-foreground">
                {vm.goalReserve.byGoal.map((g) => (
                  <li key={g.goal.id}>
                    <Link
                      href={`/quy-muc-tieu/${encodeURIComponent(g.goal.id)}`}
                      className={linkClass}
                    >
                      {g.goal.name} {money.format(g.amount)}
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          ) : null}
        </ul>
      </section>
    </div>
  );
}
