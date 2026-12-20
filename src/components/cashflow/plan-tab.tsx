"use client";

import { useMoney } from "@/components/providers/currency-provider";
import Link from "next/link";
import { useState } from "react";
import { Ellipsis, TriangleAlert } from "lucide-react";
import type { CashflowVM, PlannedItemRef } from "@/contracts";
import { addDays, rangeContains, type DateRange, type LocalDate } from "@/domain/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/states/empty-state";
import { fmtDate, fmtRange } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import {
  PLAN_SOURCE_LABEL,
  cardHref,
  occurrenceHref,
  sourceLabel,
  sourceOf,
  type PlanContext,
  type PlanSource,
  type PlanSourceFilter,
  type VirtualPlan,
} from "./plan-sources";
import { ChipGroup, SectionHeader, StatusPill, linkClass } from "./w2-ui";

function plannedStatus(p: PlannedItemRef, today: LocalDate) {
  if (p.overdue) return { text: `Quá hạn từ ${fmtDate(p.date, today)}`, tone: "warn" as const };
  if (p.direction === "in" && !p.confirmed)
    return { text: "Thu chưa xác nhận", tone: "muted" as const };
  if (p.daysFromToday === 0) return { text: "Đến hạn hôm nay", tone: "warn" as const };
  return { text: "Sắp đến hạn", tone: "muted" as const };
}

/** Tab "Kế hoạch": khoản nhập tay + sinh từ lịch định kỳ/lịch thẻ, lọc theo nguồn, khớp/bỏ khớp. */
export function PlanTab({
  vm,
  plan,
  onEdit,
  onMatch,
  onCancel,
  onUnmatch,
  onMatchVirtual,
  virtualPending,
  onAdd,
  initialSource,
  range,
}: {
  range: DateRange;
  initialSource: PlanSourceFilter;
  vm: CashflowVM;
  plan: PlanContext;
  onEdit: (p: PlannedItemRef) => void;
  onMatch: (p: PlannedItemRef) => void;
  onCancel: (p: PlannedItemRef) => void;
  onUnmatch: (m: PlanContext["matched"][number]) => void;
  onMatchVirtual: (v: VirtualPlan) => void;
  virtualPending: string | null;
  onAdd: () => void;
}) {
  const money = useMoney();
  const signedAmount = (p: PlannedItemRef) =>
    money.format(p.direction === "out" ? -p.amount : p.amount, {
      sign: p.direction === "in" ? "always" : "auto",
    });
  const today = vm.today;
  const [source, setSourceState] = useState<PlanSourceFilter>(initialSource);
  const setSource = (v: PlanSourceFilter) => {
    setSourceState(v);
    const url = new URL(window.location.href);
    if (v === "all") url.searchParams.delete("nguon");
    else url.searchParams.set("nguon", v);
    window.history.replaceState(window.history.state, "", url.toString());
  };
  const items = vm.plannedItems.filter(
    (p) => source === "all" || sourceOf(plan, p).kind === source,
  );
  const unconfirmed = vm.plannedItems.filter((p) => p.direction === "in" && !p.confirmed);

  const sourceCell = (s: PlanSource) =>
    s.kind === "card" ? (
      <Link
        href={`/tai-khoan/${encodeURIComponent(s.cardAccountId)}/the?ky=${s.closeDate}`}
        className={linkClass}
      >
        {sourceLabel(s)}
      </Link>
    ) : s.kind === "recurring" ? (
      <Link
        href={`/dong-tien?tab=dinh-ky&lan=${encodeURIComponent(`${s.ruleId}:${s.originalDate}`)}`}
        className={linkClass}
      >
        {sourceLabel(s)}
      </Link>
    ) : (
      <span>{sourceLabel(s)}</span>
    );

  const menu = (p: PlannedItemRef) => {
    const s = sourceOf(plan, p);
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={`Thao tác với ${p.label}`}>
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {s.kind === "manual" ? (
            <DropdownMenuItem className="min-h-11" onSelect={() => onEdit(p)}>
              Sửa kế hoạch
            </DropdownMenuItem>
          ) : s.kind === "recurring" ? (
            <DropdownMenuItem className="min-h-11" asChild>
              <Link
                href={`/dong-tien?tab=dinh-ky&lan=${encodeURIComponent(`${s.ruleId}:${s.originalDate}`)}`}
              >
                Sửa lần này
              </Link>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem className="min-h-11" asChild>
              <Link
                href={`/tai-khoan/${encodeURIComponent(s.cardAccountId)}/the?ky=${s.closeDate}`}
              >
                Xem kỳ sao kê
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className="min-h-11" onSelect={() => onMatch(p)}>
            Khớp với giao dịch
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-11" variant="destructive" onSelect={() => onCancel(p)}>
            Hủy kế hoạch
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const renderList = (items: PlannedItemRef[], caption: string, testId: string) => (
    <>
      <div
        className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block"
        tabIndex={0}
        role="region"
        aria-label="Bảng khoản kế hoạch"
      >
        <table className="w-full text-sm" data-testid={testId}>
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-muted">
            <tr>
              <th scope="col" className="px-4 py-3 text-left font-semibold">
                Ngày
              </th>
              <th scope="col" className="px-4 py-3 text-left font-semibold">
                Khoản
              </th>
              <th scope="col" className="px-4 py-3 text-left font-semibold">
                Nguồn
              </th>
              <th scope="col" className="px-4 py-3 text-left font-semibold">
                Tài khoản
              </th>
              <th scope="col" className="px-4 py-3 text-right font-semibold">
                Số tiền
              </th>
              <th scope="col" className="px-4 py-3 text-left font-semibold">
                Trạng thái
              </th>
              <th scope="col" className="w-14 px-2 py-3">
                <span className="sr-only">Thao tác</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((p) => {
              const st = plannedStatus(p, today);
              return (
                <tr key={p.id} className="border-t border-border">
                  <td className="num px-4 py-1">{fmtDate(p.date, today)}</td>
                  <th scope="row" className="px-4 py-1 text-left font-medium">
                    <button
                      type="button"
                      className="min-h-11 text-left underline-offset-4 hover:underline"
                      onClick={() => onMatch(p)}
                    >
                      {p.label}
                    </button>
                  </th>
                  <td className="px-4 py-1">{sourceCell(sourceOf(plan, p))}</td>
                  <td className="px-4 py-1">{p.account.name}</td>
                  <td className="num px-4 py-1 text-right font-semibold">{signedAmount(p)}</td>
                  <td
                    className={cn(
                      "px-4 py-1",
                      st.tone === "warn" ? "font-medium text-warning" : "text-muted-foreground",
                    )}
                  >
                    {st.text}
                  </td>
                  <td className="px-2 py-1 text-right">{menu(p)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card md:hidden">
        {items.map((p) => {
          const st = plannedStatus(p, today);
          return (
            <li key={p.id} className="flex items-center gap-2 py-1 pr-1 pl-3">
              <button
                type="button"
                onClick={() => onMatch(p)}
                className="flex min-h-12 min-w-0 flex-1 flex-col items-start text-left"
              >
                <span className="flex w-full items-baseline justify-between gap-2">
                  <span className="truncate font-medium">
                    {p.label} · <span className="num">{fmtDate(p.date, today)}</span>
                  </span>
                  <span className="num font-semibold whitespace-nowrap">{signedAmount(p)}</span>
                </span>
                <span
                  className={cn(
                    "type-caption font-medium",
                    st.tone === "warn" ? "text-warning" : "text-muted-foreground",
                  )}
                >
                  {sourceLabel(sourceOf(plan, p))} · {p.account.name} · {st.text}
                </span>
              </button>
              {menu(p)}
            </li>
          );
        })}
      </ul>
    </>
  );
  // UI-2 (Đợt 1): danh sách theo đúng khoảng của bộ lọc; khoản quá hạn tách nhóm riêng.
  const overdueItems = items.filter((p) => p.overdue);
  const rangeItems = items.filter((p) => !p.overdue && rangeContains(range, p.date));
  const laterItems = items.filter((p) => !p.overdue && p.date >= range.endExclusive);

  return (
    <div className="flex flex-col gap-4" data-testid="plan-tab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ChipGroup
          label="Nguồn kế hoạch"
          value={source}
          onChange={setSource}
          options={[
            { value: "all", label: "Tất cả nguồn" },
            { value: "manual", label: PLAN_SOURCE_LABEL.manual },
            { value: "recurring", label: PLAN_SOURCE_LABEL.recurring },
            { value: "card", label: PLAN_SOURCE_LABEL.card },
          ]}
        />
        {vm.overdueCount > 0 ? (
          <Badge variant="outline" className="gap-1 border-warning/50 text-warning">
            <TriangleAlert aria-hidden="true" className="size-3" />
            {vm.overdueCount} khoản quá hạn
          </Badge>
        ) : null}
      </div>

      {vm.plannedItems.length === 0 ? (
        <EmptyState
          title="Chưa có khoản đến hạn trong khoảng này."
          action={
            <Button type="button" onClick={onAdd}>
              Thêm khoản sắp thu/chi
            </Button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="Không có khoản khớp bộ lọc."
          action={
            <Button type="button" variant="outline" onClick={() => setSource("all")}>
              Xóa bộ lọc
            </Button>
          }
        />
      ) : (
        <>
          {overdueItems.length > 0 ? (
            <div className="flex flex-col gap-2">
              <h3 className="font-semibold text-warning">Quá hạn</h3>
              {renderList(overdueItems, "Khoản kế hoạch quá hạn", "planned-overdue")}
            </div>
          ) : null}
          <div className="flex flex-col gap-2">
            <h3 className="num font-semibold">Trong khoảng {fmtRange(range, today)}</h3>
            {rangeItems.length === 0 ? (
              <EmptyState
                title="Chưa có khoản đến hạn trong khoảng này."
                action={
                  <Button type="button" onClick={onAdd}>
                    Thêm khoản sắp thu/chi
                  </Button>
                }
              />
            ) : (
              renderList(rangeItems, "Khoản kế hoạch trong khoảng đã chọn", "planned-table")
            )}
            {laterItems.length > 0 ? (
              <details className="rounded-lg border border-border p-3 text-sm">
                <summary className="min-h-11 cursor-pointer content-center font-medium text-primary">
                  {laterItems.length} khoản sau {fmtDate(addDays(range.endExclusive, -1), today)}{" "}
                  trong tầm dự báo
                </summary>
                <div className="mt-2">
                  {renderList(laterItems, "Khoản kế hoạch sau khoảng đã chọn", "planned-later")}
                </div>
              </details>
            ) : null}
          </div>
        </>
      )}

      {(source === "all" || source === "recurring" || source === "card") &&
      plan.virtualOccurrences.length + plan.virtualCards.length > 0 ? (
        <section
          aria-labelledby="virtual-title"
          className="flex flex-col gap-2"
          data-testid="virtual-list"
        >
          <SectionHeader id="virtual-title" title="Từ lịch, chưa ghi thành kế hoạch" />
          <p className="text-sm text-muted-foreground">
            Các lần này được tính vào dự báo từ lịch. Chỉ ghi thành khoản kế hoạch khi bạn sửa, bỏ
            qua hoặc khớp.
          </p>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
            {source !== "card"
              ? plan.virtualOccurrences.map((v) => (
                  <li
                    key={v.occurrenceKey}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-1">
                      <span className="num">{fmtDate(v.date, today)}</span> · {v.label} ·{" "}
                      {v.account.name}
                      <StatusPill tone="info">Từ lịch định kỳ</StatusPill>
                      {v.direction === "in" && !v.confirmed ? (
                        <StatusPill>Thu chưa xác nhận</StatusPill>
                      ) : null}
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="num font-semibold">
                        {money.format(v.direction === "out" ? -v.amount : v.amount, {
                          sign: v.direction === "in" ? "always" : "auto",
                        })}
                      </span>
                      <Link href={occurrenceHref(v.occurrenceKey)} className={linkClass}>
                        Sửa lần này
                      </Link>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={virtualPending === v.occurrenceKey}
                        onClick={() => onMatchVirtual(v)}
                      >
                        {virtualPending === v.occurrenceKey ? "Đang mở…" : "Khớp với giao dịch"}
                      </Button>
                    </span>
                  </li>
                ))
              : null}
            {source !== "recurring"
              ? plan.virtualCards.map((c) => (
                  <li
                    key={`${c.card.id}:${c.statementKey}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-1">
                      <span className="num">{fmtDate(c.dueDate, today)}</span> · Trả thẻ{" "}
                      {c.card.name}
                      {c.paymentAccount ? ` · ${c.paymentAccount.name}` : ""}
                      <StatusPill tone="info">Từ lịch thẻ</StatusPill>
                      {c.closed ? null : <StatusPill>Dự kiến</StatusPill>}
                      {c.overdue ? (
                        <StatusPill tone="warn">Quá hạn từ {fmtDate(c.dueDate, today)}</StatusPill>
                      ) : null}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="num font-semibold">{money.format(-c.outstanding)}</span>
                      <Link href={cardHref(c.card.id, c.statementKey)} className={linkClass}>
                        Xem kỳ sao kê
                      </Link>
                    </span>
                  </li>
                ))
              : null}
          </ul>
        </section>
      ) : null}

      <section
        id="ngoai"
        aria-labelledby="ngoai-title"
        className="flex scroll-mt-24 flex-col gap-2"
      >
        <SectionHeader id="ngoai-title" title="Ngoài phép tính dự báo" />
        <p className="text-sm text-muted-foreground">
          Thu chưa xác nhận, khoản đã khớp, đã bỏ qua và bản xem trước không cộng vào dự báo.
        </p>
        <ul
          className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
          data-testid="outside-list"
        >
          {unconfirmed.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
            >
              <span className="min-w-0">
                <span className="num">{fmtDate(p.date, today)}</span> · {p.label}{" "}
                <StatusPill>Thu chưa xác nhận</StatusPill>
              </span>
              <span className="flex items-center gap-2">
                <span className="num font-semibold">{signedAmount(p)}</span>
                {sourceOf(plan, p).kind === "manual" ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => onEdit(p)}>
                    Xác nhận
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
          {plan.matched.map((m) => (
            <li
              key={m.plannedItemId}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
            >
              <span className="min-w-0">
                <span className="num">{fmtDate(m.date, today)}</span> · {m.label}{" "}
                <StatusPill tone="positive">Đã khớp</StatusPill>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <span className="num font-semibold">{money.format(-m.amount)}</span>
                {m.href ? (
                  <Link href={m.href} className={linkClass}>
                    Xem giao dịch đã khớp
                  </Link>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onUnmatch(m)}
                  data-testid="unmatch"
                >
                  Bỏ khớp
                </Button>
              </span>
            </li>
          ))}
          {plan.occurrencesOutside
            .filter(
              (o) =>
                o.status !== "matched" ||
                !plan.matched.some((m) => m.plannedItemId === o.plannedItemId),
            )
            .map((o) => (
              <li
                key={o.key}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <span className="min-w-0">
                  <span className="num">{fmtDate(o.date, today)}</span> · {o.ruleName}{" "}
                  <StatusPill tone={o.status === "matched" ? "positive" : "neutral"}>
                    {o.status === "matched"
                      ? "Đã khớp"
                      : o.status === "skipped"
                        ? "Đã bỏ qua"
                        : !o.confirmed && o.plannedItemId
                          ? "Thu chưa xác nhận"
                          : "Chưa ghi thành kế hoạch"}
                  </StatusPill>
                </span>
                <span className="flex items-center gap-2">
                  <span className="num">{money.format(o.amount)}</span>
                  <Link href={occurrenceHref(o.key)} className={linkClass}>
                    Chi tiết
                  </Link>
                </span>
              </li>
            ))}
          {unconfirmed.length + plan.matched.length + plan.occurrencesOutside.length === 0 ? (
            <li className="px-3 py-3 text-sm text-muted-foreground">
              Không có khoản ngoài phép tính.
            </li>
          ) : null}
        </ul>
      </section>
    </div>
  );
}
