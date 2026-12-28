"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Handshake, Plus } from "lucide-react";
import {
  LOAN_DIRECTION_LABELS,
  type LoanCounterpartyGroupVM,
  type LoanDetailVM,
  type LoanDueVM,
  type LoansVM,
  type LoanVM,
} from "@/contracts/loans";
import type { LocalDate } from "@/domain/dates";
import { ChipGroup, SectionHeader, SidePanel, StatusPill } from "@/components/cashflow/w2-ui";
import { KpiCard } from "@/components/common/kpi-card";
import { useMoney } from "@/components/providers/currency-provider";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/states/empty-state";
import { Button } from "@/components/ui/button";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { prefillInt, useAiPrefill, type AiPrefill } from "@/hooks/use-ai-prefill";
import {
  LoanDeleteDialog,
  LoanFormPanel,
  LoanPaymentPanel,
  LoanWriteOffDialog,
  type LoanActions,
  type LoanPrefill,
} from "./loan-forms";

type Panel =
  | { kind: "create"; direction: "lent" | "borrowed"; prefill?: LoanPrefill }
  | { kind: "edit"; loan: LoanVM }
  | { kind: "pay"; loan: LoanVM; mode: "partial" | "settle"; prefill?: LoanPrefill }
  | { kind: "writeoff"; loan: LoanVM }
  | { kind: "delete"; loan: LoanVM }
  | null;

const detailHref = (id: string) => `/vay-no?khoan=${encodeURIComponent(id)}`;

const AI_FORMS = ["loan", "loan_pay"] as const;
const truthy = (v: string | undefined) => v === "1" || v === "true";
const norm = (v: string) => v.normalize("NFKC").trim().toLowerCase();

/** Query điền sẵn (chuỗi) → giá trị ban đầu của form. */
function toLoanPrefill(p: AiPrefill): LoanPrefill {
  return {
    person: p.person ?? p.counterpartyName,
    org: truthy(p.org),
    label: p.label,
    amount: prefillInt(p.amount),
    date: p.date ?? p.startDate,
    accountId: p.accountId,
    dueDate: p.dueDate,
    opening: truthy(p.opening),
    interest: prefillInt(p.interest),
    note: p.note,
  };
}

function dueText(d: LoanDueVM, today: LocalDate, format: (n: number) => string) {
  const inst = d.installmentNo ? ` · kỳ ${d.installmentNo}` : "";
  return `${d.overdue ? "Quá hạn từ" : "Đến hạn"} ${fmtDate(d.date, today)}${inst} · ${format(d.amount)}`;
}

/** Trang "Vay & nợ" (D27): tổng hai chiều, sắp đến hạn, theo người, từng khoản. */
export function LoansView({
  vm,
  detail,
  savingsAvailable,
  actions,
}: {
  vm: LoansVM;
  detail: LoanDetailVM | null;
  savingsAvailable: number;
  actions: LoanActions;
}) {
  const money = useMoney();
  const router = useRouter();
  const [panel, setPanel] = useState<Panel>(null);
  const [filter, setFilter] = useState<"open" | "closed">("open");
  const today = vm.today;
  const open = vm.loans.filter((l) => l.status === "open" && !l.archived);
  const closed = vm.loans.filter((l) => l.status === "settled" || l.archived);
  const shown = filter === "open" ? open : closed;
  const byId = new Map(vm.loans.map((l) => [l.id, l]));
  const noAccounts = vm.accounts.length === 0;

  // Thẻ "Mở form" của trợ lý: tạo khoản (form=loan) hoặc ghi trả (form=loan_pay, id hoặc person).
  const onAiPrefill = useCallback(
    (p: AiPrefill) => {
      const prefill = toLoanPrefill(p);
      if (p.form === "loan") {
        setPanel({
          kind: "create",
          direction: p.direction === "borrowed" ? "borrowed" : "lent",
          prefill,
        });
        return;
      }
      const candidates = vm.loans.filter((l) => l.status === "open" && !l.archived);
      const loan =
        candidates.find((l) => l.id === (p.id ?? p.loanId)) ??
        (prefill.person
          ? candidates.find((l) => norm(l.counterparty.name) === norm(prefill.person!))
          : undefined);
      if (!loan) {
        toast.error("Không tìm thấy khoản đang mở để ghi trả.");
        return;
      }
      setPanel({ kind: "pay", loan, mode: truthy(p.settle) ? "settle" : "partial", prefill });
    },
    [vm.loans],
  );
  useAiPrefill(AI_FORMS, onAiPrefill);

  const archive = async (loan: LoanVM, archived: boolean) => {
    const r = await actions.archiveLoan({ id: loan.id, archived });
    if (r.ok) {
      toast.success(archived ? "Đã lưu trữ khoản." : "Đã bỏ lưu trữ.");
      router.refresh();
    } else toast.error(r.error.message);
  };

  const createButtons = (
    <>
      <Button
        type="button"
        onClick={() => setPanel({ kind: "create", direction: "lent" })}
        disabled={noAccounts}
      >
        <Plus aria-hidden="true" />
        Cho vay
      </Button>
      <Button
        type="button"
        variant="outline"
        onClick={() => setPanel({ kind: "create", direction: "borrowed" })}
        disabled={noAccounts}
      >
        <Plus aria-hidden="true" />
        Ghi khoản nợ
      </Button>
    </>
  );

  return (
    <div className="flex flex-col gap-5 lg:gap-6" data-testid="loans-page">
      <PageHeader
        title="Vay & nợ"
        description="Tiền người khác đang nợ bạn và khoản bạn đang nợ."
        actions={vm.loans.length > 0 ? createButtons : null}
        showAdd={false}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:gap-4">
        <KpiCard
          testId="loans-owed-to-me"
          label="Người khác nợ tôi"
          value={<span className="whitespace-nowrap">{money.format(vm.totals.owedToMe)}</span>}
          status={
            vm.totals.overdueToMe > 0 ? (
              <span className="num font-semibold text-warning">
                Quá hạn {money.format(vm.totals.overdueToMe)}
              </span>
            ) : null
          }
          caption="Tiền sẽ về khi được trả. Không tính vào Còn tiêu được."
        />
        <KpiCard
          testId="loans-i-owe"
          label="Tôi đang nợ"
          value={<span className="whitespace-nowrap">{money.format(vm.totals.iOwe)}</span>}
          status={
            vm.totals.overdueIOwe > 0 ? (
              <span className="num font-semibold text-negative">
                Quá hạn {money.format(vm.totals.overdueIOwe)}
              </span>
            ) : null
          }
          caption="Khoản trả đến hạn đã trừ trong dự báo dòng tiền."
        />
      </div>

      {vm.loans.length === 0 ? (
        <EmptyState
          icon={<Handshake aria-hidden="true" />}
          title="Chưa có khoản vay hay nợ nào"
          description={
            noAccounts
              ? "Thêm một tài khoản tiền mặt hoặc ngân hàng trước, rồi quay lại ghi khoản vay."
              : "Ghi lại khi bạn cho ai mượn tiền hoặc đang vay, để nhớ hạn trả và biết còn bao nhiêu."
          }
          action={
            noAccounts ? (
              <Button asChild>
                <Link href="/tai-khoan">Thêm tài khoản</Link>
              </Button>
            ) : (
              createButtons
            )
          }
        />
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-12 lg:gap-6">
          <section
            aria-labelledby="loans-list"
            className="flex min-w-0 flex-col gap-3 lg:col-span-8"
          >
            <SectionHeader
              id="loans-list"
              title="Các khoản"
              actions={
                <ChipGroup
                  label="Lọc khoản"
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: "open", label: `Đang mở (${open.length})` },
                    { value: "closed", label: `Đã tất toán (${closed.length})` },
                  ]}
                />
              }
            />
            {shown.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
                {filter === "open" ? "Không còn khoản nào đang mở." : "Chưa có khoản nào tất toán."}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {shown.map((loan) => (
                  <LoanCard
                    key={loan.id}
                    loan={loan}
                    today={today}
                    onPay={(mode) => setPanel({ kind: "pay", loan, mode })}
                    onEdit={() => setPanel({ kind: "edit", loan })}
                    onArchive={(a) => archive(loan, a)}
                    onWriteOff={() => setPanel({ kind: "writeoff", loan })}
                    onDelete={() => setPanel({ kind: "delete", loan })}
                  />
                ))}
              </ul>
            )}
          </section>

          <aside className="flex min-w-0 flex-col gap-5 lg:col-span-4" aria-label="Tóm tắt">
            <section aria-labelledby="loans-upcoming" className="flex flex-col gap-3">
              <SectionHeader id="loans-upcoming" title="Sắp đến hạn" level={2} />
              {vm.upcoming.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Không có khoản nào đến hạn trong 31 ngày tới.
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
                  {vm.upcoming.map((d) => (
                    <li
                      key={`${d.loanId}:${d.date}`}
                      className="flex flex-wrap items-center gap-2 p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{d.label}</p>
                        <p
                          className={cn(
                            "num type-caption font-medium",
                            d.overdue ? "text-negative" : "text-muted-foreground",
                          )}
                        >
                          {d.direction === "lent" ? "Thu về" : "Phải trả"} ·{" "}
                          {dueText(d, today, money.format)}
                        </p>
                      </div>
                      {byId.get(d.loanId) ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="min-h-11"
                          onClick={() =>
                            setPanel({ kind: "pay", loan: byId.get(d.loanId)!, mode: "partial" })
                          }
                          aria-label={`Ghi trả ${d.label}`}
                        >
                          Ghi trả
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <CounterpartyList groups={vm.byCounterparty} />
          </aside>
        </div>
      )}

      {panel?.kind === "create" || panel?.kind === "edit" ? (
        <LoanFormPanel
          key={panel.kind === "edit" ? panel.loan.id : `new-${panel.direction}`}
          open
          onOpenChange={(o) => (o ? null : setPanel(null))}
          loan={panel.kind === "edit" ? panel.loan : null}
          initialDirection={panel.kind === "create" ? panel.direction : undefined}
          prefill={panel.kind === "create" ? panel.prefill : undefined}
          accounts={vm.accounts}
          people={vm.people}
          today={today}
          savingsAvailable={savingsAvailable}
          actions={actions}
        />
      ) : null}
      {panel?.kind === "pay" ? (
        <LoanPaymentPanel
          key={`${panel.loan.id}-${panel.mode}`}
          open
          onOpenChange={(o) => (o ? null : setPanel(null))}
          loan={panel.loan}
          mode={panel.mode}
          prefill={panel.prefill}
          accounts={vm.accounts}
          today={today}
          actions={actions}
        />
      ) : null}
      {panel?.kind === "writeoff" ? (
        <LoanWriteOffDialog
          key={`wo-${panel.loan.id}`}
          open
          onOpenChange={(o) => (o ? null : setPanel(null))}
          loan={panel.loan}
          today={today}
          actions={actions}
        />
      ) : null}
      {panel?.kind === "delete" ? (
        <LoanDeleteDialog
          key={`del-${panel.loan.id}`}
          open
          onOpenChange={(o) => (o ? null : setPanel(null))}
          loan={panel.loan}
          actions={actions}
        />
      ) : null}
      {detail && !panel ? (
        <LoanDetailPanel
          detail={detail}
          today={today}
          onClose={() => router.push("/vay-no", { scroll: false })}
          onPay={(mode) => setPanel({ kind: "pay", loan: detail, mode })}
        />
      ) : null}
    </div>
  );
}

function LoanCard({
  loan,
  today,
  onPay,
  onEdit,
  onArchive,
  onWriteOff,
  onDelete,
}: {
  loan: LoanVM;
  today: LocalDate;
  onPay: (mode: "partial" | "settle") => void;
  onEdit: () => void;
  onArchive: (archived: boolean) => void;
  onWriteOff: () => void;
  onDelete: () => void;
}) {
  const money = useMoney();
  const pct =
    loan.principal > 0 ? Math.min(100, Math.round((loan.repaid / loan.principal) * 100)) : 0;
  const lent = loan.direction === "lent";
  return (
    <li
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
      data-testid="loan-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate font-semibold">
            <Link
              href={detailHref(loan.id)}
              scroll={false}
              className="underline-offset-4 hover:underline"
            >
              {loan.label}
            </Link>
          </h3>
          <p className="type-caption font-medium text-muted-foreground">
            {LOAN_DIRECTION_LABELS[loan.direction]} · {loan.counterparty.name} · từ{" "}
            {fmtDate(loan.startDate, today)}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <StatusPill tone={lent ? "info" : "warn"}>{lent ? "Họ nợ tôi" : "Tôi nợ"}</StatusPill>
          {loan.outsideMoney ? <StatusPill>Tiền ngoài app</StatusPill> : null}
          {loan.archived ? (
            <StatusPill>Đã lưu trữ</StatusPill>
          ) : loan.status === "settled" ? (
            <StatusPill tone="positive">Đã tất toán</StatusPill>
          ) : loan.overdueAmount > 0 ? (
            <StatusPill tone="negative">Quá hạn</StatusPill>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div>
          <p className="type-caption font-medium text-muted-foreground">
            {lent ? "Còn phải thu" : "Còn phải trả"}
          </p>
          <p className="num text-xl font-bold">{money.format(loan.outstanding)}</p>
        </div>
        <p className="num text-sm text-muted-foreground">
          Đã trả {money.format(loan.repaid)} / {money.format(loan.principal)}
          {loan.writtenOff > 0
            ? ` · ${lent ? "xóa nợ" : "được miễn"} ${money.format(loan.writtenOff)}`
            : ""}
        </p>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      {loan.nextDue ? (
        <p
          className={cn(
            "num text-sm",
            loan.nextDue.overdue ? "text-negative" : "text-muted-foreground",
          )}
        >
          {dueText(loan.nextDue, today, money.format)}
        </p>
      ) : loan.status === "open" ? (
        <p className="text-sm text-muted-foreground">Chưa đặt hạn trả.</p>
      ) : loan.settledOn ? (
        <p className="num text-sm text-muted-foreground">
          Tất toán ngày {fmtDate(loan.settledOn, today)}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {loan.status === "open" && !loan.archived ? (
          <>
            <Button type="button" size="sm" className="min-h-11" onClick={() => onPay("partial")}>
              {lent ? "Ghi được trả" : "Ghi trả nợ"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11"
              onClick={() => onPay("settle")}
            >
              Tất toán
            </Button>
          </>
        ) : null}
        {!loan.archived ? (
          <Button type="button" size="sm" variant="ghost" className="min-h-11" onClick={onEdit}>
            Sửa
          </Button>
        ) : null}
        {loan.status === "open" && !loan.archived ? (
          <Button type="button" size="sm" variant="ghost" className="min-h-11" onClick={onWriteOff}>
            {lent ? "Xóa nợ khó đòi" : "Được miễn nợ"}
          </Button>
        ) : null}
        {!loan.archived && loan.repaid === 0 && loan.writtenOff === 0 ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="min-h-11 text-negative"
            onClick={onDelete}
          >
            Xóa khoản
          </Button>
        ) : null}
        {loan.status === "settled" ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="min-h-11"
            onClick={() => onArchive(!loan.archived)}
          >
            {loan.archived ? "Bỏ lưu trữ" : "Lưu trữ"}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/** Danh sách theo người/tổ chức (dùng cả ở trang Người). */
export function CounterpartyList({
  groups,
  title = "Theo người",
}: {
  groups: LoanCounterpartyGroupVM[];
  title?: string;
}) {
  const money = useMoney();
  return (
    <section aria-labelledby="loans-by-person" className="flex flex-col gap-3">
      <SectionHeader id="loans-by-person" title={title} level={2} />
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">Không còn khoản vay/nợ nào đang mở.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
          {groups.map((g) => (
            <li key={g.key} className="flex items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{g.counterparty.name}</p>
                <p className="num type-caption font-medium text-muted-foreground">
                  {[
                    g.owedToMe > 0 ? `Nợ tôi ${money.format(g.owedToMe)}` : null,
                    g.iOwe > 0 ? `Tôi nợ ${money.format(g.iOwe)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <p
                className={cn(
                  "num shrink-0 text-sm font-semibold",
                  g.net < 0 ? "text-negative" : "text-foreground",
                )}
              >
                {g.net >= 0 ? "+" : ""}
                {money.format(g.net)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function LoanDetailPanel({
  detail,
  today,
  onClose,
  onPay,
}: {
  detail: LoanDetailVM;
  today: LocalDate;
  onClose: () => void;
  onPay: (mode: "partial" | "settle") => void;
}) {
  const money = useMoney();
  const lent = detail.direction === "lent";
  const kindLabel = {
    opening: lent ? "Cho vay bằng tiền ngoài app" : "Số dư đầu (có từ trước)",
    disbursement: lent ? "Đưa tiền vay" : "Nhận tiền vay",
    repayment: lent ? "Được trả" : "Đã trả",
    write_off: lent ? "Xóa nợ khó đòi" : "Được miễn nợ",
  } as const;
  return (
    <SidePanel
      open
      onOpenChange={(o) => (o ? null : onClose())}
      title={detail.label}
      description={`${LOAN_DIRECTION_LABELS[detail.direction]} · ${detail.counterparty.name}`}
      testId="loan-detail"
      wide
    >
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-foreground">{lent ? "Còn phải thu" : "Còn phải trả"}</dt>
          <dd className="num text-lg font-bold">{money.format(detail.outstanding)}</dd>
        </div>
        <div>
          <dt className="text-foreground">Gốc / đã trả</dt>
          <dd className="num font-medium">
            {money.format(detail.principal)} / {money.format(detail.repaid)}
          </dd>
        </div>
        <div>
          <dt className="text-foreground">Tài khoản mặc định</dt>
          <dd className="font-medium">{detail.account.name}</dd>
        </div>
        <div>
          <dt className="text-foreground">Hạn trả</dt>
          <dd className="num font-medium">
            {detail.installment
              ? `${money.format(detail.installment.amount)} mỗi ${detail.installment.intervalMonths === 1 ? "" : `${detail.installment.intervalMonths} `}tháng`
              : detail.dueDate
                ? fmtDate(detail.dueDate, today)
                : "Không có"}
          </dd>
        </div>
      </dl>
      {detail.note ? <p className="text-sm text-foreground">{detail.note}</p> : null}
      {detail.status === "open" && !detail.archived ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" className="min-h-11" onClick={() => onPay("partial")}>
            {lent ? "Ghi được trả" : "Ghi trả nợ"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11"
            onClick={() => onPay("settle")}
          >
            Tất toán
          </Button>
        </div>
      ) : null}
      {detail.schedule.length > 0 ? (
        <section aria-labelledby="loan-schedule" className="flex flex-col gap-2">
          <h3 id="loan-schedule" className="font-semibold">
            Lịch còn lại
          </h3>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {detail.schedule.map((d) => (
              <li key={d.date} className="flex justify-between gap-3 p-2.5 text-sm">
                <span className={cn("num", d.overdue && "text-negative")}>
                  {fmtDate(d.date, today)}
                  {d.installmentNo ? ` · kỳ ${d.installmentNo}` : ""}
                  {d.overdue ? " · quá hạn" : ""}
                </span>
                <span className="num font-medium">{money.format(d.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="loan-history" className="flex flex-col gap-2">
        <h3 id="loan-history" className="font-semibold">
          Lịch sử
        </h3>
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {detail.entries.map((e, i) => (
            <li
              key={e.transactionId ?? `opening-${i}`}
              className="flex justify-between gap-3 p-2.5 text-sm"
            >
              <span className="min-w-0">
                <span className="block font-medium">{kindLabel[e.kind]}</span>
                <span className="num type-caption font-medium text-foreground">
                  {fmtDate(e.date, today)}
                  {e.account ? ` · ${e.account.name}` : ""}
                  {e.note ? ` · ${e.note}` : ""}
                </span>
              </span>
              <span
                className={cn(
                  "num shrink-0 font-medium",
                  e.kind === "repayment" && "text-positive",
                )}
              >
                {e.kind === "repayment" || e.kind === "write_off" ? "−" : "+"}
                {money.format(e.amount)}
              </span>
            </li>
          ))}
        </ul>
        <p className="type-caption font-medium text-foreground">
          Sửa hoặc xóa một lần trả ở trang Giao dịch; số còn lại tự tính lại.
        </p>
      </section>
    </SidePanel>
  );
}
