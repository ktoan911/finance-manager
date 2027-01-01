"use client";

import { useMoney, type MoneyApi } from "@/components/providers/currency-provider";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Ellipsis, Plus, TriangleAlert } from "lucide-react";
import type { AccountRef, CategoryRef } from "@/contracts";
import type { RecurringListVM, RecurringOccurrenceVM, RecurringRuleVM } from "@/contracts/wave2";
import { addDays, type DateRange, type LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, NativeSelect } from "@/components/forms/field";
import { EmptyState } from "@/components/states/empty-state";
import { SectionHeader, SidePanel, StatusPill } from "@/components/cashflow/w2-ui";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { KIND_LABEL, RULE_STATUS_LABEL, occurrenceStatus } from "./labels";
import { OccurrencePanel, RuleLifecycleDialog } from "./occurrence-panel";
import { PayOccurrenceDialog } from "./pay-occurrence-dialog";
import { RecurringRulePanel, SeriesEditPanel, type RecurringActions } from "./recurring-form";

type KindFilter = "all" | "out" | "in";
type StatusFilter = "all" | RecurringRuleVM["status"];

const signed = (
  format: MoneyApi["format"],
  r: Pick<RecurringRuleVM, "direction">,
  amount: number,
) =>
  format(r.direction === "out" ? -amount : amount, {
    sign: r.direction === "in" ? "always" : "auto",
  });

/** Tab "Định kỳ" của Dòng tiền (wave2-spec §1). Bộ lọc nằm trên URL. */
export function RecurringTab({
  vm,
  range,
  rangeLabel,
  today,
  payDay,
  horizonEndExclusive,
  accounts,
  categories,
  actions,
  createOpen,
  onCreateOpenChange,
  initialOccurrenceKey = null,
  createPrefill,
}: {
  /** UX #14: điền sẵn form tạo lịch từ thẻ của trợ lý. */
  createPrefill?: Record<string, string>;
  initialOccurrenceKey?: string | null;
  vm: RecurringListVM;
  range: DateRange;
  rangeLabel: string;
  today: LocalDate;
  payDay: number;
  horizonEndExclusive: LocalDate;
  accounts: AccountRef[];
  categories: CategoryRef[];
  actions: RecurringActions;
  createOpen: boolean;
  onCreateOpenChange: (o: boolean) => void;
}) {
  const money = useMoney();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const kind = (sp.get("loai") as KindFilter | null) ?? "all";
  const status = (sp.get("tt") as StatusFilter | null) ?? "all";
  const accountFilter = sp.get("tk") ?? "all";
  const setParam = (key: string, value: string, def: string) => {
    const p = new URLSearchParams(sp.toString());
    if (value === def) p.delete(key);
    else p.set(key, value);
    router.replace(`${pathname}?${p.toString()}`, { scroll: false });
  };
  const clearFilters = () => {
    const p = new URLSearchParams(sp.toString());
    ["loai", "tt", "tk"].forEach((k) => p.delete(k));
    router.replace(`${pathname}?${p.toString()}`, { scroll: false });
  };

  const rules = vm.rules.filter(
    (r) =>
      (kind === "all" || r.direction === kind) &&
      (status === "all" || r.status === status) &&
      (accountFilter === "all" || r.account.id === accountFilter),
  );
  const occurrences = useMemo(
    () =>
      rules
        .flatMap((r) =>
          r.upcoming
            .filter((o) => o.date >= range.start && o.date < range.endExclusive)
            .map((o) => ({ rule: r, o })),
        )
        .sort((a, b) => (a.o.date < b.o.date ? -1 : a.o.date > b.o.date ? 1 : 0)),
    [rules, range],
  );

  // D19: `upcoming` chỉ có các lần sắp tới; khi khoảng đang xem đã qua, vẫn cho thao tác lần kế.
  const laterOccurrences = rules
    .flatMap((r) =>
      r.upcoming.filter((o) => o.date >= range.endExclusive).map((o) => ({ rule: r, o })),
    )
    .sort((x, y) => (x.o.date < y.o.date ? -1 : x.o.date > y.o.date ? 1 : 0))
    .slice(0, 8);

  const [detail, setDetail] = useState<RecurringRuleVM | null>(null);
  const [occ, setOcc] = useState<{ rule: RecurringRuleVM; o: RecurringOccurrenceVM } | null>(() => {
    if (!initialOccurrenceKey) return null;
    for (const r of vm.rules) {
      const o = r.upcoming.find((x) => x.key === initialOccurrenceKey);
      if (o) return { rule: r, o };
    }
    return null;
  });
  const [series, setSeries] = useState<{
    rule: RecurringRuleVM;
    o: RecurringOccurrenceVM | null;
  } | null>(null);
  const [lifecycle, setLifecycle] = useState<{
    rule: RecurringRuleVM;
    action: "pause" | "resume" | "end";
  } | null>(null);
  const [panelKey, setPanelKey] = useState(0);
  const open = <T,>(set: (v: T) => void, v: T) => {
    setPanelKey((k) => k + 1);
    set(v);
  };

  const nextOf = (r: RecurringRuleVM) =>
    r.upcoming.find(
      (o) => o.date >= today && (o.status === "scheduled" || o.status === "modified"),
    );
  const ruleMenu = (r: RecurringRuleVM) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Thao tác với lịch ${r.name}`}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem className="min-h-11" onSelect={() => open(setDetail, r)}>
          Chi tiết lịch
        </DropdownMenuItem>
        {r.status !== "ended" ? (
          <DropdownMenuItem
            className="min-h-11"
            onSelect={() => open(setSeries, { rule: r, o: nextOf(r) ?? null })}
          >
            Sửa cả chuỗi
          </DropdownMenuItem>
        ) : null}
        {r.direction === "out" && r.status !== "ended" ? (
          <DropdownMenuItem className="min-h-11" onSelect={() => toggleAutoRecord(r)}>
            {r.autoRecordSince ? "Tắt tự ghi khi đến hạn" : "Bật tự ghi khi đến hạn"}
          </DropdownMenuItem>
        ) : null}
        {r.status === "active" ? (
          <DropdownMenuItem
            className="min-h-11"
            onSelect={() => open(setLifecycle, { rule: r, action: "pause" as const })}
          >
            Tạm dừng lịch
          </DropdownMenuItem>
        ) : null}
        {r.status === "paused" ? (
          <DropdownMenuItem
            className="min-h-11"
            onSelect={() => open(setLifecycle, { rule: r, action: "resume" as const })}
          >
            Tiếp tục lịch
          </DropdownMenuItem>
        ) : null}
        {r.status !== "ended" ? (
          <DropdownMenuItem
            className="min-h-11"
            variant="destructive"
            onSelect={() => open(setLifecycle, { rule: r, action: "end" as const })}
          >
            Kết thúc lịch
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const lacksCategory = (r: RecurringRuleVM) =>
    r.direction === "out" && r.status !== "ended" && !r.category;
  const statusPill = (r: RecurringRuleVM) => {
    const pause = r.pauses.find((p) => p.endExclusive === null);
    return (
      <span className="flex flex-wrap gap-1">
        <StatusPill tone={r.status === "active" ? "positive" : "neutral"}>
          {RULE_STATUS_LABEL[r.status]}
          {r.status === "paused" && pause ? ` từ ${fmtDate(pause.start, today)}` : ""}
          {r.status === "ended" && r.endDate ? ` ${fmtDate(r.endDate, today)}` : ""}
        </StatusPill>
        {r.autoRecordSince ? (
          <StatusPill tone="info">Tự ghi</StatusPill>
        ) : lacksCategory(r) ? (
          <StatusPill tone="warn">Chưa tự ghi: thiếu danh mục</StatusPill>
        ) : null}
      </span>
    );
  };
  // D54: bật/tắt tự ghi.
  const [autoPending, startAuto] = useTransition();
  const toggleAutoRecord = (r: RecurringRuleVM) =>
    startAuto(async () => {
      const on = !r.autoRecordSince;
      if (on && lacksCategory(r)) {
        toast.info("Chọn danh mục cho lịch này, app sẽ tự ghi khi đến hạn.");
        open(setSeries, { rule: r, o: nextOf(r) ?? null });
        return;
      }
      const res = await actions.setRecurringAutoRecord({ ruleId: r.id, on });
      if (!res.ok) {
        toast.error(res.error.message);
        return;
      }
      toast.success(
        on
          ? `${r.name}: đến hạn app tự ghi vào Giao dịch và trừ Ngân sách.`
          : `${r.name}: đã tắt tự ghi.`,
      );
      router.refresh();
    });
  // D54: "Đã trả" một lần đến hạn.
  const [paying, setPaying] = useState<{ rule: RecurringRuleVM; o: RecurringOccurrenceVM } | null>(
    null,
  );
  const canPay = (rule: RecurringRuleVM, o: RecurringOccurrenceVM) =>
    rule.direction === "out" &&
    (o.status === "scheduled" || o.status === "modified") &&
    o.date <= addDays(today, 3);
  const archivedWarning = (r: RecurringRuleVM) =>
    r.account.archived ? (
      <span className="flex items-center gap-1 type-caption font-medium text-warning">
        <TriangleAlert aria-hidden="true" className="size-3.5" />
        Tài khoản {r.account.name} đã lưu trữ. Chọn tài khoản đang dùng để tiếp tục.
      </span>
    ) : null;

  const renderOccList = (
    items: { rule: RecurringRuleVM; o: RecurringOccurrenceVM }[],
    testId: string,
  ) => (
    <ul
      className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
      data-testid={testId}
    >
      {items.map(({ rule, o }) => (
        <li key={o.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1">
          <button
            type="button"
            onClick={() => open(setOcc, { rule, o })}
            className="flex min-h-12 min-w-0 flex-1 flex-col items-start text-left"
            aria-label={`${rule.name} ngày ${fmtDate(o.date, today)}, mở chi tiết`}
          >
            <span className="flex w-full flex-wrap items-baseline justify-between gap-2">
              <span className="font-medium">
                <span className="num">{fmtDate(o.date, today)}</span> · {rule.name}
              </span>
              <span
                className={cn(
                  "num font-semibold",
                  (o.status === "skipped" || o.status === "paused") &&
                    "text-muted-foreground line-through",
                )}
              >
                {signed(money.format, rule, o.amount)}
              </span>
            </span>
            <span className="flex flex-wrap gap-1">
              {occurrenceStatus(o, rule, today).map((s) => (
                <StatusPill key={s.text} tone={s.tone}>
                  {s.text}
                </StatusPill>
              ))}
            </span>
          </button>
          {canPay(rule, o) ? (
            <Button
              type="button"
              size="sm"
              disabled={autoPending}
              onClick={() => setPaying({ rule, o })}
              data-testid="occurrence-pay"
            >
              Đã trả
            </Button>
          ) : null}
          {o.status !== "matched" && o.status !== "cancelled" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => open(setOcc, { rule, o })}
            >
              Sửa lần này
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-4" data-testid="recurring-tab">
      <div
        className="grid grid-cols-1 gap-3 sm:grid-cols-3"
        role="group"
        aria-label="Bộ lọc lịch định kỳ"
      >
        <Field label="Loại">
          {(p) => (
            <NativeSelect
              {...p}
              value={kind}
              onChange={(e) => setParam("loai", e.target.value, "all")}
            >
              <option value="all">Tất cả loại</option>
              <option value="out">Hóa đơn</option>
              <option value="in">Lương thực nhận</option>
            </NativeSelect>
          )}
        </Field>
        <Field label="Trạng thái">
          {(p) => (
            <NativeSelect
              {...p}
              value={status}
              onChange={(e) => setParam("tt", e.target.value, "all")}
            >
              <option value="all">Tất cả trạng thái</option>
              <option value="active">Đang chạy</option>
              <option value="paused">Đã tạm dừng</option>
              <option value="ended">Đã kết thúc</option>
            </NativeSelect>
          )}
        </Field>
        <Field label="Tài khoản">
          {(p) => (
            <NativeSelect
              {...p}
              value={accountFilter}
              onChange={(e) => setParam("tk", e.target.value, "all")}
            >
              <option value="all">Tất cả tài khoản</option>
              {accounts
                .filter((a) => a.type !== "credit_card")
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.archived ? " (đã lưu trữ)" : ""}
                  </option>
                ))}
            </NativeSelect>
          )}
        </Field>
      </div>

      {vm.rules.length === 0 ? (
        <EmptyState
          title="Chưa có lịch định kỳ. Thêm hóa đơn hoặc lương để đưa vào kế hoạch."
          action={
            <Button type="button" onClick={() => onCreateOpenChange(true)}>
              <Plus aria-hidden="true" />
              Thêm khoản định kỳ
            </Button>
          }
        />
      ) : rules.length === 0 ? (
        <EmptyState
          title="Không có lịch khớp bộ lọc."
          action={
            <Button type="button" variant="outline" onClick={clearFilters}>
              Xóa bộ lọc
            </Button>
          }
        />
      ) : (
        <>
          <div
            className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block"
            tabIndex={0}
            role="region"
            aria-label="Bảng lịch định kỳ"
          >
            <table className="w-full text-sm" data-testid="recurring-table">
              <caption className="sr-only">Lịch định kỳ</caption>
              <thead className="bg-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Tên lịch
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Loại
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Lặp lại
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Lần kế tiếp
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
                {rules.map((r) => {
                  const n = nextOf(r);
                  return (
                    <tr key={r.id} className="border-t border-border align-top">
                      <th scope="row" className="px-4 py-1 text-left font-medium">
                        <button
                          type="button"
                          className="min-h-11 text-left underline-offset-4 hover:underline"
                          onClick={() => open(setDetail, r)}
                        >
                          {r.name}
                        </button>
                        {archivedWarning(r)}
                      </th>
                      <td className="px-4 py-3">
                        {r.direction === "in" ? "Thu" : "Chi"} · {KIND_LABEL[r.kind]}
                      </td>
                      <td className="px-4 py-3">{r.frequencyLabel}</td>
                      <td className="num px-4 py-3">{n ? fmtDate(n.date, today) : "—"}</td>
                      <td className="num px-4 py-3 text-right font-semibold">
                        {signed(money.format, r, r.amount)}
                      </td>
                      <td className="px-4 py-3">{statusPill(r)}</td>
                      <td className="px-2 py-1 text-right">{ruleMenu(r)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul
            className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card md:hidden"
            data-testid="recurring-list"
          >
            {rules.map((r) => {
              const n = nextOf(r);
              return (
                <li key={r.id} className="flex items-center gap-2 py-1 pr-1 pl-3">
                  <button
                    type="button"
                    onClick={() => open(setDetail, r)}
                    className="flex min-h-12 min-w-0 flex-1 flex-col items-start py-1 text-left"
                  >
                    <span className="flex w-full items-baseline justify-between gap-2">
                      <span className="truncate font-medium">{r.name}</span>
                      <span className="num font-semibold whitespace-nowrap">
                        {signed(money.format, r, r.amount)}
                      </span>
                    </span>
                    <span className="type-caption font-medium text-muted-foreground">
                      {r.direction === "in" ? "Thu" : "Chi"} · {r.frequencyLabel}
                      {n ? ` · Kế ${fmtDate(n.date, today)}` : ""} · {RULE_STATUS_LABEL[r.status]}
                      {r.autoRecordSince
                        ? " · Tự ghi"
                        : lacksCategory(r)
                          ? " · Chưa tự ghi: thiếu danh mục"
                          : ""}
                    </span>
                    {archivedWarning(r)}
                  </button>
                  {ruleMenu(r)}
                </li>
              );
            })}
          </ul>
        </>
      )}

      <section aria-labelledby="occ-title" className="flex flex-col gap-2">
        <SectionHeader id="occ-title" title="Các lần trong khoảng" />
        <p className="num text-sm text-muted-foreground">{rangeLabel}</p>
        {occurrences.length === 0 ? (
          <EmptyState title="Không có lần đến hạn trong khoảng này." />
        ) : (
          renderOccList(occurrences, "occurrence-list")
        )}
        {laterOccurrences.length > 0 ? (
          <>
            <h3 className="mt-2 font-semibold">Sắp tới</h3>
            {renderOccList(laterOccurrences, "occurrence-later")}
          </>
        ) : null}
      </section>

      {paying ? (
        <PayOccurrenceDialog
          rule={paying.rule}
          occurrence={paying.o}
          today={today}
          record={actions.recordRecurringOccurrence}
          onOpenChange={(o) => !o && setPaying(null)}
        />
      ) : null}
      {createOpen ? (
        <RecurringRulePanel
          key={`new-${panelKey}`}
          open
          onOpenChange={onCreateOpenChange}
          today={today}
          payDay={payDay}
          horizonEndExclusive={horizonEndExclusive}
          accounts={accounts}
          categories={categories}
          createRecurringRule={actions.createRecurringRule}
          prefill={createPrefill}
        />
      ) : null}
      {detail ? (
        <RuleDetailPanel
          key={`d-${panelKey}`}
          rule={detail}
          today={today}
          onOpenChange={(o) => !o && setDetail(null)}
          onOpenOccurrence={(o) => {
            setDetail(null);
            open(setOcc, { rule: detail, o });
          }}
          onSeries={() => {
            setDetail(null);
            open(setSeries, { rule: detail, o: nextOf(detail) ?? null });
          }}
          onLifecycle={(action) => {
            setDetail(null);
            open(setLifecycle, { rule: detail, action });
          }}
        />
      ) : null}
      {occ ? (
        <OccurrencePanel
          key={`o-${panelKey}`}
          open
          onOpenChange={(o) => !o && setOcc(null)}
          rule={occ.rule}
          occurrence={occ.o}
          today={today}
          accounts={accounts}
          actions={actions}
          onEditSeries={() => {
            const cur = occ;
            setOcc(null);
            open(setSeries, { rule: cur.rule, o: cur.o });
          }}
        />
      ) : null}
      {series ? (
        <SeriesEditPanel
          key={`s-${panelKey}`}
          open
          onOpenChange={(o) => !o && setSeries(null)}
          rule={series.rule}
          occurrence={series.o}
          today={today}
          categories={categories}
          actions={actions}
        />
      ) : null}
      {lifecycle ? (
        <RuleLifecycleDialog
          key={`l-${panelKey}`}
          rule={lifecycle.rule}
          action={lifecycle.action}
          onOpenChange={(o) => !o && setLifecycle(null)}
          today={today}
          actions={actions}
        />
      ) : null}
    </div>
  );
}

function RuleDetailPanel({
  rule,
  today,
  onOpenChange,
  onOpenOccurrence,
  onSeries,
  onLifecycle,
}: {
  rule: RecurringRuleVM;
  today: LocalDate;
  onOpenChange: (o: boolean) => void;
  onOpenOccurrence: (o: RecurringOccurrenceVM) => void;
  onSeries: () => void;
  onLifecycle: (a: "pause" | "resume" | "end") => void;
}) {
  const money = useMoney();
  return (
    <SidePanel
      open
      onOpenChange={onOpenChange}
      title={`Chi tiết lịch · ${rule.name}`}
      testId="rule-detail"
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Loại</dt>
        <dd>
          {rule.direction === "in" ? "Thu" : "Chi"} · {KIND_LABEL[rule.kind]}
        </dd>
        <dt className="text-muted-foreground">Số tiền</dt>
        <dd className="num font-semibold">{signed(money.format, rule, rule.amount)}</dd>
        <dt className="text-muted-foreground">Lặp lại</dt>
        <dd>{rule.frequencyLabel}</dd>
        <dt className="text-muted-foreground">Tài khoản</dt>
        <dd>
          {rule.account.name}
          {rule.account.archived ? " (đã lưu trữ)" : ""}
        </dd>
        <dt className="text-muted-foreground">Danh mục</dt>
        <dd>{rule.category?.name ?? "—"}</dd>
        <dt className="text-muted-foreground">Bắt đầu</dt>
        <dd className="num">{fmtDate(rule.startDate, today)}</dd>
        <dt className="text-muted-foreground">Kết thúc</dt>
        <dd className="num">
          {rule.endDate ? fmtDate(rule.endDate, today) : "Không có ngày kết thúc"}
        </dd>
        <dt className="text-muted-foreground">Trạng thái</dt>
        <dd>{RULE_STATUS_LABEL[rule.status]}</dd>
        {rule.direction === "in" ? (
          <>
            <dt className="text-muted-foreground">Xác nhận</dt>
            <dd>
              {rule.autoConfirm ? "Tự xác nhận số tiền theo lịch" : "Xác nhận lương theo từng lần"}
            </dd>
          </>
        ) : null}
      </dl>
      {rule.pauses.length > 0 ? (
        <p className="num text-sm text-muted-foreground">
          Tạm dừng:{" "}
          {rule.pauses
            .map(
              (p) =>
                `${fmtDate(p.start, today)}${p.endExclusive ? `–trước ${fmtDate(p.endExclusive, today)}` : " trở đi"}`,
            )
            .join("; ")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {rule.status !== "ended" ? (
          <Button type="button" variant="outline" onClick={onSeries}>
            Sửa cả chuỗi
          </Button>
        ) : null}
        {rule.status === "active" ? (
          <Button type="button" variant="outline" onClick={() => onLifecycle("pause")}>
            Tạm dừng lịch
          </Button>
        ) : null}
        {rule.status === "paused" ? (
          <Button type="button" variant="outline" onClick={() => onLifecycle("resume")}>
            Tiếp tục lịch
          </Button>
        ) : null}
        {rule.status !== "ended" ? (
          <Button type="button" variant="destructive" onClick={() => onLifecycle("end")}>
            Kết thúc lịch
          </Button>
        ) : null}
      </div>
      <section aria-labelledby="rule-occ" className="flex flex-col gap-2">
        <h3 id="rule-occ" className="font-semibold">
          Các lần đến hạn
        </h3>
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {rule.upcoming.map((o) => (
            <li key={o.key}>
              <button
                type="button"
                onClick={() => onOpenOccurrence(o)}
                className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 px-3 py-1 text-left text-sm"
              >
                <span className="num font-medium">{fmtDate(o.date, today)}</span>
                <span className="flex flex-wrap gap-1">
                  {occurrenceStatus(o, rule, today).map((s) => (
                    <StatusPill key={s.text} tone={s.tone}>
                      {s.text}
                    </StatusPill>
                  ))}
                </span>
                <span className="num">{signed(money.format, rule, o.amount)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </SidePanel>
  );
}
