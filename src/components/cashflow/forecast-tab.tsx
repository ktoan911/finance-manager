"use client";

import { useMoney } from "@/components/providers/currency-provider";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { AvailableComponentVM, CashflowVM, PlannedItemRef } from "@/contracts";
import { addDays, diffDays, type LocalDate } from "@/domain/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Notice } from "@/components/states/notice";
import { buildBalanceRows } from "@/lib/ui/balance-series";
import { fmtDate, paydayShiftNote, shortfallText } from "@/lib/ui/format";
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
import type { DebitWarning } from "@/domain/automation";
import { DebitWarningNotices } from "@/components/home/automation-panel";

type Group = "income" | "expense" | "reserve" | "goal";

const GROUP_OF: Record<AvailableComponentVM["kind"], Group | null> = {
  current_balance: null,
  confirmed_income: "income",
  planned_expense: "expense",
  reserve: "reserve",
  goal_hold: "goal",
};

const GROUP_LABEL: Record<Group, string> = {
  income: "Sắp thu (chắc chắn)",
  expense: "Phải trả trước ngày lương",
  reserve: "Để dự phòng",
  goal: "Giữ cho quỹ mục tiêu",
};

const GROUP_HINT: Record<Group, string> = {
  income: "Khoản thu đã xác nhận sẽ về trước ngày lương.",
  expense: "Hóa đơn, trả thẻ, trả nợ, khoản định kỳ… đến hạn từ nay tới ngày lương.",
  reserve: "Khoản giữ lại phòng bất ngờ, đặt ở Cài đặt.",
  goal: "Tiền đang dành cho các quỹ, không đem tiêu.",
};

/**
 * Tab "Tổng quan" của Dòng tiền (D49, làm lại cho người mới). Đọc từ trên xuống:
 * 1. Câu trả lời: đến ngày lương còn tiêu được bao nhiêu, số dư bây giờ, lúc thấp nhất.
 * 2. Cách tính như một phép cộng trừ: số dư − phải trả − dự phòng − quỹ + sắp thu = còn tiêu được;
 *    mỗi nhóm mở ra xem từng khoản (bấm để sửa/xem nguồn).
 * 3. Biểu đồ số dư từng ngày (chọn ngày để xem khoản trong ngày).
 * Bỏ khỏi trang: chọn tài khoản đang xem, dòng khoảng dự báo/lịch sử, mục "Ngoài phép tính"
 * (thay bằng một dòng nhắc khoản thu chưa chắc chắn).
 */
export function ForecastTab({
  vm,
  plan,
  initialDay,
  onOpenPlanned,
  onAddPlanned,
  debitWarnings = [],
}: {
  debitWarnings?: DebitWarning[];
  vm: CashflowVM;
  plan: PlanContext;
  initialDay: LocalDate | null;
  onOpenPlanned: (p: PlannedItemRef) => void;
  onAddPlanned: () => void;
}) {
  const money = useMoney();
  const today = vm.today;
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
    const url = new URL(window.location.href);
    url.searchParams.set("ngay", d);
    window.history.replaceState(window.history.state, "", url.toString());
  };
  const selRow = forecastRows.find((r) => r.date === selected) ?? forecastRows[0];
  const lastForecast =
    forecastRows[forecastRows.length - 1]?.date ?? addDays(vm.horizonEndExclusive, -1);
  const hasEvents = vm.components.some((c) => c.kind !== "current_balance");
  const unconfirmed = vm.plannedItems.filter((p) => p.direction === "in" && !p.confirmed);
  const daysToPayday = Math.max(0, diffDays(today, vm.nextPayday));
  const available = vm.availableUntilPayday;

  const groups = (["expense", "reserve", "goal", "income"] as const)
    .map((g) => {
      const items = vm.components.filter((c) => GROUP_OF[c.kind] === g);
      return { group: g, items, total: items.reduce((s, c) => s + c.amount, 0) };
    })
    .filter((g) => g.items.length > 0);
  const balance = vm.components.find((c) => c.kind === "current_balance")?.amount ?? 0;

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
    if (c.kind === "reserve") return { href: "/cai-dat" };
    if (c.kind === "goal_hold") return { href: "/quy-muc-tieu" };
    return {};
  };

  const itemName = (c: AvailableComponentVM) => {
    const link = componentLink(c);
    const name = (
      <>
        {c.label || GROUP_LABEL[GROUP_OF[c.kind] ?? "expense"]}
        {c.overdue ? (
          <Badge variant="outline" className="ml-1 border-warning/50 text-warning">
            Quá hạn
          </Badge>
        ) : null}
      </>
    );
    const cls = "inline-flex min-h-11 items-center text-left underline-offset-4 hover:underline";
    if (link.href)
      return (
        <Link href={link.href} className={cls}>
          {name}
        </Link>
      );
    if (link.onClick)
      return (
        <button type="button" onClick={link.onClick} className={cls}>
          {name}
        </button>
      );
    return <span className="inline-flex min-h-11 items-center">{name}</span>;
  };

  return (
    <div className="flex flex-col gap-5 lg:gap-6" data-testid="forecast-tab">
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

      <DebitWarningNotices warnings={debitWarnings} today={today} />

      {/* 1. Câu trả lời */}
      <section
        aria-labelledby="cf-answer-h"
        data-testid="cf-summary"
        className="flex flex-col gap-4 rounded-xl border border-primary/30 bg-accent/40 p-4 lg:p-5"
      >
        <div className="flex flex-col gap-1" data-testid="cf-available">
          <h2 id="cf-answer-h" className="text-sm font-semibold text-accent-foreground">
            Còn tiêu được đến kỳ lương
          </h2>
          <p
            className={cn(
              "num type-kpi font-bold tracking-tight lg:type-kpi-lg",
              available < 0 && "text-negative",
            )}
          >
            {money.format(available)}
          </p>
          <p className="num text-sm text-muted-foreground">
            Ngày lương {fmtDate(vm.nextPayday, today)}
            {paydayShiftNote(vm.paydayShiftedFrom, today)} · còn {daysToPayday} ngày. Là tiền bây
            giờ sau khi trừ các khoản phải trả, dự phòng và quỹ (xem cách tính bên dưới).
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-3 border-t border-primary/20 pt-3">
          <div className="flex min-w-0 flex-col gap-0.5" data-testid="cf-balance">
            <dt className="type-caption font-semibold text-muted-foreground">Số dư hiện tại</dt>
            <dd className="num text-base font-[650]">{money.format(vm.currentBalance)}</dd>
            <dd className="type-caption text-muted-foreground">
              <Link href="/tai-khoan" className={cn(linkClass, "min-h-0")}>
                Theo từng tài khoản
              </Link>
            </dd>
          </div>
          <div className="flex min-w-0 flex-col gap-0.5" data-testid="cf-lowest">
            <dt className="type-caption font-semibold text-muted-foreground">
              Lúc thấp nhất sắp tới
            </dt>
            <dd
              className={cn(
                "num text-base font-[650]",
                vm.lowestPoint.balance < 0 && "text-negative",
              )}
            >
              {money.format(vm.lowestPoint.balance)}
            </dd>
            <dd className="num type-caption text-muted-foreground">
              ngày {fmtDate(vm.lowestPoint.date, today)}
            </dd>
          </div>
        </dl>
      </section>

      {!hasEvents ? (
        <Notice
          tone="info"
          title="Chưa có khoản nào sắp thu hoặc sắp chi."
          action={
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={onAddPlanned}>
                Thêm khoản sắp chi
              </Button>
              <Button asChild variant="outline">
                <Link href="/dong-tien?tab=dinh-ky">Thêm khoản định kỳ</Link>
              </Button>
            </div>
          }
        >
          Thêm tiền nhà, hóa đơn, lương… để app biết trước tiền sẽ ra vào lúc nào.
        </Notice>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-12 lg:gap-6">
        {/* 2. Cách tính */}
        <section
          id="cau-thanh"
          aria-labelledby="cf-how-h"
          data-testid="components-table"
          className="flex scroll-mt-24 flex-col gap-2 rounded-xl border border-border bg-card p-4 lg:col-span-5 lg:p-5"
        >
          <h2 id="cf-how-h" className="type-block font-[650] lg:type-block-lg">
            Cách tính
          </h2>
          <div className="num flex items-center justify-between gap-2 border-b border-border py-2 text-sm">
            <span className="font-medium">Số dư hiện tại</span>
            <span className="font-semibold">{money.format(balance)}</span>
          </div>
          {groups.map(({ group, items, total }) => (
            <details
              key={group}
              className="group/g border-b border-border"
              open={group === "expense" && items.length <= 6}
              data-testid={`cf-group-${group}`}
            >
              <summary className="num flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-1.5 font-medium">
                  <ChevronDown
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground transition-transform group-open/g:rotate-180"
                  />
                  {GROUP_LABEL[group]}
                  {items.length > 1 ? (
                    <span className="font-normal text-muted-foreground">
                      · {items.length} khoản
                    </span>
                  ) : null}
                </span>
                <span
                  className={cn("font-semibold", total < 0 ? "text-foreground" : "text-positive")}
                >
                  {money.format(total, { sign: "always" })}
                </span>
              </summary>
              <p className="pb-1 pl-5.5 type-caption text-muted-foreground">{GROUP_HINT[group]}</p>
              <ul className="flex flex-col pb-2 pl-5.5">
                {items.map((c, i) => (
                  <li key={i} className="num flex items-center justify-between gap-2 text-sm">
                    <span className="flex min-w-0 items-center gap-2">
                      {c.date ? (
                        <span className="w-12 shrink-0 text-muted-foreground">
                          {fmtDate(c.date, today)}
                        </span>
                      ) : null}
                      <span className="min-w-0">{itemName(c)}</span>
                    </span>
                    <span className="shrink-0">{money.format(c.amount, { sign: "always" })}</span>
                  </li>
                ))}
              </ul>
            </details>
          ))}
          <div className="num flex items-center justify-between gap-2 pt-1 text-sm">
            <span className="font-semibold">= Tổng còn tiêu được</span>
            <span className={cn("text-base font-bold", available < 0 && "text-negative")}>
              {money.format(available)}
            </span>
          </div>
          {unconfirmed.length > 0 ? (
            <p className="mt-1 type-caption text-muted-foreground" data-testid="cf-unconfirmed">
              {unconfirmed.length} khoản thu chưa chắc chắn chưa được cộng vào.{" "}
              <Link href="/dong-tien?tab=ke-hoach" className={cn(linkClass, "min-h-0")}>
                Xem và xác nhận
              </Link>
            </p>
          ) : null}
        </section>

        {/* 3. Biểu đồ */}
        <div className="flex min-w-0 flex-col gap-3 lg:col-span-7">
          <ChartFrame
            title="Số dư từng ngày"
            summary={
              <span className="num">
                Đường liền là số dư đã qua, đường đứt là dự kiến đến {fmtDate(lastForecast, today)}.
                Chạm vào một ngày để xem khoản trong ngày.{" "}
                <Link href="/cai-dat" className={cn(linkClass, "min-h-0")}>
                  Đổi số ngày dự báo
                </Link>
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
                Chưa đủ số liệu để vẽ biểu đồ.
              </p>
            )}
            {selRow ? (
              <div className="rounded-lg border border-border p-3 text-sm" data-testid="day-items">
                <p className="num font-medium">
                  Ngày {fmtDate(selRow.date, today)}
                  {selRow.forecast !== null ? (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      · cuối ngày còn {money.format(selRow.forecast)}
                    </span>
                  ) : null}
                </p>
                {selRow.events.length === 0 && !selRow.cardPayments?.length ? (
                  <p className="mt-1 text-muted-foreground">Không có khoản thu/chi dự kiến.</p>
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
                              {e.label} · định kỳ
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
              </div>
            ) : null}
          </ChartFrame>
        </div>
      </div>
    </div>
  );
}
