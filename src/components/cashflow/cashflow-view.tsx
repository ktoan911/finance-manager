"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Clock, Ellipsis, Plus, TriangleAlert } from "lucide-react";
import type {
  AvailableComponentVM,
  CancelPlannedItemInput,
  CashflowVM,
  FormOptionsVM,
  MatchPlannedItemInput,
  PlannedItemRef,
  PlannedItemResult,
  Result,
  TransactionRowVM,
} from "@/contracts";
import { addDays, rangeContains, type DateRange, type LocalDate } from "@/domain/dates";
import { formatYen } from "@/domain/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BalanceChart, BalanceLegend, BalanceTable } from "@/components/charts/balance-chart";
import { ChartFrame } from "@/components/charts/chart-frame";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { KpiCard } from "@/components/common/kpi-card";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { PageHeader } from "@/components/shell/page-header";
import { DataCoverageNotice } from "@/components/states/data-coverage-notice";
import { EmptyState } from "@/components/states/empty-state";
import { Notice } from "@/components/states/notice";
import { buildBalanceRows } from "@/lib/ui/balance-series";
import { fmtDate, fmtRange, shortfallText } from "@/lib/ui/format";
import { TRANSACTION_TYPE_UI } from "@/lib/ui/labels";
import { describeTransaction } from "@/components/transactions/transaction-list";
import { cn } from "@/lib/utils";
import { PlannedFormSheet, type PlannedActions } from "./planned-form";

export interface CashflowActions extends PlannedActions {
  cancelPlannedItem: (input: CancelPlannedItemInput) => Promise<Result<PlannedItemResult>>;
  matchPlannedItem: (input: MatchPlannedItemInput) => Promise<Result<PlannedItemResult>>;
}

const COMPONENT_LABEL: Record<AvailableComponentVM["kind"], string> = {
  current_balance: "Số dư hiện tại",
  confirmed_income: "Thu đã xác nhận",
  planned_expense: "Phải trả",
  reserve: "Dự phòng",
  goal_hold: "Tiền giữ cho quỹ",
};

function plannedStatus(p: PlannedItemRef, today: LocalDate) {
  if (p.overdue) return { text: `Quá hạn từ ${fmtDate(p.date, today)}`, tone: "warn" as const };
  if (p.direction === "in" && !p.confirmed)
    return { text: "Thu chưa xác nhận", tone: "muted" as const };
  if (p.daysFromToday === 0) return { text: "Đến hạn hôm nay", tone: "warn" as const };
  return { text: "Sắp đến hạn", tone: "muted" as const };
}

/** Màn Dòng tiền (client): ba chỉ số, biểu đồ có chọn ngày, dòng cấu thành, kế hoạch nhập tay. */
export function CashflowView({
  vm,
  options,
  candidates,
  actions,
  filter,
  range,
}: {
  vm: CashflowVM;
  options: FormOptionsVM;
  candidates: TransactionRowVM[];
  actions: CashflowActions;
  filter: React.ReactNode;
  /** Khoảng của bộ lọc (nửa mở). */
  range: DateRange;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const today = vm.today;
  const rows = useMemo(
    () =>
      buildBalanceRows(vm.series, {
        today,
        nextPayday: vm.nextPayday,
        lowestDate: vm.lowestPoint.date,
        milestones: vm.milestones,
      }),
    [vm, today],
  );
  const forecastRows = rows.filter((r) => r.forecast !== null);
  const [selected, setSelected] = useState<LocalDate>(vm.lowestPoint.date);
  const selIndex = Math.max(
    0,
    forecastRows.findIndex((r) => r.date === selected),
  );
  const selRow = forecastRows[selIndex];

  const openParam = searchParams.get("khoan");
  const [editing, setEditing] = useState<PlannedItemRef | "new" | null>(() => {
    if (searchParams.get("them") === "1") return "new";
    return vm.plannedItems.find((p) => p.id === openParam) ?? null;
  });
  const [formKey, setFormKey] = useState(0);
  const [cancelling, setCancelling] = useState<PlannedItemRef | null>(null);
  const [cancelPending, setCancelPending] = useState(false);
  const [matching, setMatching] = useState<PlannedItemRef | null>(null);
  const [matchTx, setMatchTx] = useState("");
  const [matchPending, setMatchPending] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);

  const openForm = (p: PlannedItemRef | "new") => {
    setFormKey((k) => k + 1);
    setEditing(p);
  };
  const closeForm = (o: boolean) => {
    if (o) return;
    setEditing(null);
    if (searchParams.has("them") || searchParams.has("khoan")) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("them");
      params.delete("khoan");
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    }
  };

  const step = (d: number) => {
    const next = forecastRows[selIndex + d];
    if (next) setSelected(next.date);
  };

  const componentHref = (c: AvailableComponentVM): { href?: string; onClick?: () => void } => {
    if (c.plannedItemId) {
      const p = vm.plannedItems.find((x) => x.id === c.plannedItemId);
      if (p) return { onClick: () => openForm(p) };
    }
    if (c.kind === "current_balance") return { href: "/tai-khoan" };
    if (c.kind === "reserve") return { href: "/cai-dat" };
    return {};
  };

  const cancel = async () => {
    if (!cancelling) return;
    setCancelPending(true);
    try {
      const r = await actions.cancelPlannedItem({ id: cancelling.id });
      if (r.ok) {
        toast.success("Đã hủy kế hoạch.");
        setCancelling(null);
        router.refresh();
      } else toast.error(r.error.message);
    } catch {
      toast.error("Chưa lưu được. Thử lại nhé.");
    } finally {
      setCancelPending(false);
    }
  };

  const match = async () => {
    if (!matching || !matchTx) {
      setMatchError("Chọn giao dịch để khớp.");
      return;
    }
    setMatchPending(true);
    setMatchError(null);
    try {
      const r = await actions.matchPlannedItem({
        plannedItemId: matching.id,
        transactionId: matchTx,
      });
      if (r.ok) {
        toast.success("Đã khớp kế hoạch với giao dịch.");
        setMatching(null);
        router.refresh();
      } else setMatchError(r.error.message);
    } catch {
      setMatchError("Chưa xác nhận được kết quả. Thử lại để lấy trạng thái thao tác.");
    } finally {
      setMatchPending(false);
    }
  };

  const plannedMenu = (p: PlannedItemRef) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Thao tác với ${p.label}`}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem className="min-h-11" onSelect={() => openForm(p)}>
          Sửa kế hoạch
        </DropdownMenuItem>
        <DropdownMenuItem
          className="min-h-11"
          onSelect={() => {
            setMatchTx("");
            setMatchError(null);
            setMatching(p);
          }}
        >
          Khớp với giao dịch
        </DropdownMenuItem>
        <DropdownMenuItem
          className="min-h-11"
          variant="destructive"
          onSelect={() => setCancelling(p)}
        >
          Hủy kế hoạch
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const matchCandidates = matching
    ? candidates.filter(
        (t) =>
          (matching.direction === "out"
            ? t.type === "expense" || t.type === "transfer"
            : t.type === "income") && !t.matchedPlannedItemId,
      )
    : [];

  // UI-2: danh sách theo đúng khoảng của bộ lọc; khoản quá hạn tách nhóm riêng (kể cả ngoài khoảng).
  const overdueItems = vm.plannedItems.filter((p) => p.overdue);
  const rangeItems = vm.plannedItems.filter((p) => !p.overdue && rangeContains(range, p.date));
  const laterCount = vm.plannedItems.filter(
    (p) => !p.overdue && p.date >= range.endExclusive,
  ).length;

  const plannedList = (items: PlannedItemRef[], caption: string, testId: string) => (
    <>
      <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block">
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
                Tài khoản
              </th>
              <th scope="col" className="px-4 py-3 text-left font-semibold">
                Thu/chi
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
                      onClick={() => openForm(p)}
                    >
                      {p.label}
                    </button>
                  </th>
                  <td className="px-4 py-1">{p.account.name}</td>
                  <td className="px-4 py-1">{p.direction === "in" ? "Thu" : "Chi"}</td>
                  <td className="num px-4 py-1 text-right font-semibold">
                    {formatYen(p.direction === "out" ? -p.amount : p.amount, {
                      sign: p.direction === "in" ? "always" : "auto",
                    })}
                  </td>
                  <td
                    className={cn(
                      "px-4 py-1",
                      st.tone === "warn" ? "font-medium text-warning" : "text-muted-foreground",
                    )}
                  >
                    {st.text}
                  </td>
                  <td className="px-2 py-1 text-right">{plannedMenu(p)}</td>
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
                onClick={() => openForm(p)}
                className="flex min-h-12 min-w-0 flex-1 flex-col items-start text-left"
              >
                <span className="flex w-full items-baseline justify-between gap-2">
                  <span className="truncate font-medium">
                    {p.label} · <span className="num">{fmtDate(p.date, today)}</span>
                  </span>
                  <span className="num font-semibold whitespace-nowrap">
                    {formatYen(p.direction === "out" ? -p.amount : p.amount, {
                      sign: p.direction === "in" ? "always" : "auto",
                    })}
                  </span>
                </span>
                <span
                  className={cn(
                    "type-caption font-medium",
                    st.tone === "warn" ? "text-warning" : "text-muted-foreground",
                  )}
                >
                  {p.account.name} · {st.text}
                </span>
              </button>
              {plannedMenu(p)}
            </li>
          );
        })}
      </ul>
    </>
  );

  return (
    <div className="flex flex-col gap-5 lg:gap-6">
      <PageHeader
        title="Dòng tiền"
        actions={
          <Button type="button" onClick={() => openForm("new")} data-testid="add-planned">
            <Plus aria-hidden="true" />
            Thêm kế hoạch
          </Button>
        }
      />
      {filter}
      <DataCoverageNotice nav={vm.historyNav} today={vm.today} />

      <div className="grid gap-3 sm:grid-cols-3 lg:gap-4">
        <KpiCard
          label="Số dư hiện tại"
          testId="cf-balance"
          value={formatYen(vm.currentBalance)}
          caption={
            <span className="num">
              Tính đến {fmtDate(today, today)} · {vm.liquidAccounts.length} tài khoản tính vào dòng
              tiền
            </span>
          }
          action={
            <Link
              href="/tai-khoan"
              className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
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
                {formatYen(selRow.forecast)}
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
              "Chưa đủ số liệu để dự báo số dư."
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
              <span className="num min-w-14 text-center font-semibold" aria-live="polite">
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
              {formatYen(vm.availableUntilPayday)}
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
            <span className="num">Đến trước ngày lương {fmtDate(vm.nextPayday, today)}.</span>
          }
          action={
            <a
              href="#cau-thanh"
              className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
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
              {formatYen(Math.abs(c.amount))}.
            </span>
          ))}
        </Notice>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-12 desk:gap-6">
        <ChartFrame
          title="Dự báo số dư theo ngày"
          className="lg:col-span-8"
          summary={
            <span className="num">
              Thực tế {fmtRange(vm.historyRange, today)} · Dự báo từ hôm nay đến{" "}
              {fmtDate(vm.nextPayday, today)}
              {vm.horizonEndExclusive > vm.nextPayday
                ? ` và thêm đến ${fmtDate(rows[rows.length - 1]?.date ?? vm.nextPayday, today)}`
                : ""}
              . Thấp nhất {fmtDate(vm.lowestPoint.date, today)} ·{" "}
              {formatYen(vm.lowestPoint.balance)}.
            </span>
          }
          legend={<BalanceLegend />}
          table={
            <BalanceTable
              rows={rows}
              today={today}
              onSelect={setSelected}
              selectedDate={selected}
            />
          }
        >
          {rows.length > 0 ? (
            <BalanceChart
              rows={rows}
              today={today}
              nextPayday={vm.nextPayday}
              lowest={vm.lowestPoint}
              selectedDate={selected}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Chưa đủ số liệu để dự báo số dư.</p>
          )}
        </ChartFrame>

        <section
          id="cau-thanh"
          aria-label="Dòng cấu thành"
          className="flex scroll-mt-24 flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:col-span-4 lg:p-5"
        >
          <h2 className="type-block font-[650] lg:type-block-lg">Dòng cấu thành</h2>
          <p className="type-caption font-medium text-muted-foreground">
            Còn tiêu được = Số dư hiện tại + khoản thu đã xác nhận − khoản phải trả − dự phòng.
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
                const link = componentHref(c);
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
                      {formatYen(c.amount, {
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
                  {formatYen(vm.availableUntilPayday)}
                </td>
              </tr>
            </tfoot>
          </table>
        </section>
      </div>

      <section aria-label="Kế hoạch nhập tay" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="type-block font-[650] lg:type-block-lg">Kế hoạch nhập tay</h2>
          {vm.overdueCount > 0 ? (
            <Badge variant="outline" className="gap-1 border-warning/50 text-warning">
              <TriangleAlert aria-hidden="true" className="size-3" />
              {vm.overdueCount} khoản quá hạn
            </Badge>
          ) : null}
        </div>
        {overdueItems.length > 0 ? (
          <div className="flex flex-col gap-2">
            <h3 className="font-semibold text-warning">Quá hạn</h3>
            {plannedList(overdueItems, "Khoản kế hoạch quá hạn", "planned-overdue")}
          </div>
        ) : null}
        <div className="flex flex-col gap-2">
          <h3 className="num font-semibold">Trong khoảng {fmtRange(range, today)}</h3>
          {rangeItems.length === 0 ? (
            <EmptyState
              title="Chưa có khoản đến hạn trong khoảng này."
              action={
                <Button type="button" onClick={() => openForm("new")}>
                  Thêm kế hoạch
                </Button>
              }
            />
          ) : (
            plannedList(rangeItems, "Khoản kế hoạch trong khoảng đã chọn", "planned-table")
          )}
          {laterCount > 0 ? (
            <p className="type-caption font-medium text-muted-foreground">
              {laterCount} khoản sau {fmtDate(addDays(range.endExclusive, -1), today)} nằm trong
              bảng số liệu của biểu đồ dự báo.
            </p>
          ) : null}
        </div>
        <Notice tone="info" title="Khoản định kỳ · Sắp có">
          <span className="inline-flex items-center gap-1">
            <Clock aria-hidden="true" className="size-4" />
            Lập lịch hóa đơn và ngày trả thẻ ở Đợt 2. Trong lúc chờ, dùng Thêm kế hoạch nhập tay.
          </span>
        </Notice>
      </section>

      {editing ? (
        <PlannedFormSheet
          key={formKey}
          open
          onOpenChange={closeForm}
          initial={editing === "new" ? undefined : editing}
          today={today}
          accounts={options.accounts}
          categories={options.categories}
          actions={actions}
        />
      ) : null}

      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={`Hủy kế hoạch ${cancelling?.label ?? ""}?`}
        cancelLabel="Quay lại"
        confirmLabel="Hủy kế hoạch"
        pending={cancelPending}
        destructive
        onConfirm={cancel}
      >
        {cancelling ? (
          <p className="num">
            {formatYen(cancelling.amount)} vào ngày {fmtDate(cancelling.date, today)} sẽ rời dự báo.
          </p>
        ) : null}
      </ConfirmDialog>

      <ResponsiveDialog
        open={matching !== null}
        onOpenChange={(o) => !o && setMatching(null)}
        title={`Khớp ${matching?.label ?? ""} với giao dịch`}
        description="Khoản dự kiến sẽ rời dự báo để số liệu không tính lặp."
      >
        <Field label="Giao dịch thực tế">
          {(p) => (
            <NativeSelect {...p} value={matchTx} onChange={(e) => setMatchTx(e.target.value)}>
              <option value="">Chọn giao dịch</option>
              {matchCandidates.map((t) => (
                <option key={t.id} value={t.id}>
                  {fmtDate(t.date, today)} · {describeTransaction(t)} ·{" "}
                  {t.toAccount ? `${t.account.name} → ${t.toAccount.name}` : t.account.name} ·{" "}
                  {TRANSACTION_TYPE_UI[t.type].label} · {formatYen(t.amount)}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        {matchCandidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Chưa tìm thấy giao dịch phù hợp trong danh sách gần đây. Kiểm tra hoặc thêm giao dịch
            trong Giao dịch rồi thử lại.
          </p>
        ) : null}
        <FormError message={matchError} />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={() => setMatching(null)}
            disabled={matchPending}
          >
            Hủy
          </Button>
          <Button type="button" onClick={match} disabled={matchPending}>
            {matchPending ? "Đang xác nhận…" : "Khớp giao dịch"}
          </Button>
        </div>
      </ResponsiveDialog>
    </div>
  );
}
