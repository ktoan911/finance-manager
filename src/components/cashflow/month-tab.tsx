"use client";

import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, ChevronDown } from "lucide-react";
import type { PeriodFlowSourceVM, PeriodFlowVM, UpcomingRecurringVM } from "@/contracts";
import { useMoney } from "@/components/providers/currency-provider";
import { TextLink } from "@/components/common/text-link";
import { Button } from "@/components/ui/button";
import { rangeToCustom, transactionsHref } from "@/lib/ui/drilldown";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { occurrenceHref } from "./plan-sources";

/**
 * Màn Dòng tiền (D66): bốn câu trả lời của kỳ này, không có gì khác. Tiền vào từ mọi nguồn, đã chi,
 * còn lại, và các khoản định kỳ sắp thu/chi.
 */
export function MonthTab({ vm }: { vm: PeriodFlowVM }) {
  const money = useMoney();
  const { today } = vm;
  const outTotal = vm.spent + vm.otherOut;
  const pct =
    vm.moneyIn > 0
      ? Math.min(100, Math.max(0, Math.round((outTotal / vm.moneyIn) * 100)))
      : outTotal > 0
        ? 100
        : 0;
  const spendingHref = transactionsHref({
    time: rangeToCustom(vm.period),
    type: "expense",
    back: "/dong-tien",
  });

  return (
    <div className="grid items-start gap-5 lg:grid-cols-2 lg:gap-6" data-testid="month-tab">
      <div className="flex min-w-0 flex-col gap-5">
        <section
          aria-labelledby="cf-in-h"
          data-testid="cf-summary"
          className="flex flex-col gap-4 rounded-xl border border-primary/30 bg-accent/40 p-4 lg:p-5"
        >
          <div className="flex flex-col gap-1" data-testid="cf-in">
            <h2 id="cf-in-h" className="text-sm font-semibold text-accent-foreground">
              Tiền vào tháng này
            </h2>
            <p className="num type-kpi font-bold tracking-tight lg:type-kpi-lg">
              {money.format(vm.moneyIn)}
            </p>
            <p className="num text-sm text-muted-foreground">
              Từ tất cả nguồn, kỳ {vm.period.label}
            </p>
          </div>
          <div
            role="img"
            aria-label={`Đã dùng ${pct}% tiền vào`}
            className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className={cn("h-full rounded-full", vm.remaining < 0 ? "bg-negative" : "bg-primary")}
              style={{ width: `${pct}%` }}
            />
          </div>
          <dl className="grid grid-cols-2 gap-3">
            <div className="flex min-w-0 flex-col gap-0.5" data-testid="cf-spent">
              <dt className="type-caption font-semibold text-muted-foreground">Đã chi</dt>
              <dd className="num text-lg font-[650]">{money.format(vm.spent)}</dd>
              <dd>
                <TextLink href={spendingHref}>Xem khoản chi</TextLink>
              </dd>
            </div>
            <div className="flex min-w-0 flex-col gap-0.5" data-testid="cf-remaining">
              <dt className="type-caption font-semibold text-muted-foreground">Còn lại</dt>
              <dd className={cn("num text-lg font-[650]", vm.remaining < 0 && "text-negative")}>
                {money.format(vm.remaining)}
              </dd>
              <dd className="type-caption text-muted-foreground">
                {vm.otherOut > 0 ? "tiền vào − đã chi − ra khác" : "tiền vào − đã chi"}
              </dd>
            </div>
          </dl>
        </section>

        <section
          aria-labelledby="cf-sources-h"
          data-testid="cf-sources"
          className="flex flex-col rounded-xl border border-border bg-card p-4 lg:p-5"
        >
          <h2 id="cf-sources-h" className="type-block font-[650] lg:type-block-lg">
            Tiền vào từ đâu
          </h2>
          {vm.inSources.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">Kỳ này chưa có khoản tiền vào nào.</p>
          ) : (
            vm.inSources.map((g) => <SourceRow key={g.source} group={g} vm={vm} sign={1} />)
          )}
          {vm.otherOutSources.length > 0 ? (
            <div data-testid="cf-other-out">
              <h3 className="mt-4 text-sm font-semibold">Ra khác, không phải chi tiêu</h3>
              {vm.otherOutSources.map((g) => (
                <SourceRow key={g.source} group={g} vm={vm} sign={-1} />
              ))}
            </div>
          ) : null}
        </section>
      </div>

      <section
        aria-labelledby="cf-upcoming-h"
        data-testid="cf-upcoming"
        className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:p-5"
      >
        <div>
          <h2 id="cf-upcoming-h" className="type-block font-[650] lg:type-block-lg">
            Định kỳ sắp tới
          </h2>
          <p className="num type-caption text-muted-foreground">
            Đến hết ngày {fmtDate(vm.upcomingUntil, today)}, chưa tính vào số còn lại
          </p>
        </div>
        <UpcomingGroup title="Sắp chi" direction="out" vm={vm} />
        <UpcomingGroup title="Sắp thu" direction="in" vm={vm} />
        <TextLink href="/dong-tien?tab=ke-hoach" data-testid="cf-other-upcoming">
          {vm.otherUpcomingCount > 0
            ? `${vm.otherUpcomingCount} khoản khác sắp tới (nhập tay, trả thẻ, trả nợ)`
            : "Khoản sắp thu/chi khác"}
        </TextLink>
        <Button asChild variant="outline" className="self-start">
          <Link href="/dong-tien?tab=dinh-ky" data-testid="manage-recurring">
            Quản lý khoản định kỳ
          </Link>
        </Button>
      </section>
    </div>
  );
}

function SourceRow({
  group,
  vm,
  sign,
}: {
  group: PeriodFlowSourceVM;
  vm: PeriodFlowVM;
  sign: 1 | -1;
}) {
  const money = useMoney();
  const signed = (n: number) => money.format(sign * n, { sign: "always" });
  return (
    <details className="group/s border-b border-border last:border-b-0">
      <summary className="num flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-1.5 font-medium">
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open/s:rotate-180"
          />
          <span className="min-w-0">
            {group.source}
            <span className="font-normal text-muted-foreground"> · {group.items.length} khoản</span>
          </span>
        </span>
        <span className={cn("shrink-0 font-semibold", sign > 0 && "text-positive")}>
          {signed(group.total)}
        </span>
      </summary>
      <ul className="flex flex-col gap-2 pb-3 pl-5.5">
        {group.items.map((i) => (
          <li
            key={i.transactionId}
            className="num flex items-baseline justify-between gap-2 text-sm"
          >
            <span className="min-w-0">
              {i.label}
              <span className="block type-caption text-muted-foreground">
                {fmtDate(i.date, vm.today)} · {i.accountName}
              </span>
            </span>
            <span className="shrink-0">{signed(i.amount)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function UpcomingGroup({
  title,
  direction,
  vm,
}: {
  title: string;
  direction: UpcomingRecurringVM["direction"];
  vm: PeriodFlowVM;
}) {
  const money = useMoney();
  const items = vm.upcoming.filter((u) => u.direction === direction);
  const total = items.reduce((s, u) => s + u.amount, 0);
  const signed = (n: number) =>
    money.format(direction === "out" ? -n : n, { sign: direction === "in" ? "always" : "auto" });
  const Icon = direction === "out" ? ArrowUpRight : ArrowDownLeft;
  return (
    <div data-testid={`cf-upcoming-${direction}`}>
      <h3 className="num flex items-center justify-between gap-2 border-b border-border pb-2 text-sm font-semibold">
        <span className="flex items-center gap-1.5">
          <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
          {title}
        </span>
        {items.length > 0 ? (
          <span className={cn(direction === "in" && "text-positive")}>{signed(total)}</span>
        ) : null}
      </h3>
      {items.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">Không có khoản nào.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {items.map((u) => (
            <li key={u.occurrenceKey}>
              <Link
                href={
                  // Lần quá hạn không nằm trong danh sách "sắp tới" của lịch; xử lý ở mục Quá hạn.
                  u.overdue ? "/dong-tien?tab=ke-hoach" : occurrenceHref(u.occurrenceKey)
                }
                className="num flex min-h-12 items-center justify-between gap-2 py-1.5 text-sm hover:bg-muted/50"
              >
                <span className="min-w-0">
                  <span className="font-medium">{u.label}</span>
                  <span
                    className={cn(
                      "block type-caption",
                      u.overdue ? "font-medium text-warning" : "text-muted-foreground",
                    )}
                  >
                    {u.overdue ? "Quá hạn từ " : ""}
                    {fmtDate(u.date, vm.today)} · {u.accountName}
                  </span>
                </span>
                <span className="shrink-0 font-semibold">{signed(u.amount)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
