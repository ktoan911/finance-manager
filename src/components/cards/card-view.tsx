"use client";

import { useMoney } from "@/components/providers/currency-provider";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, ChevronLeft, ChevronRight, Settings2 } from "lucide-react";
import type {
  AccountRef,
  CreateTransferInput,
  MatchPlannedItemInput,
  PlannedItemRef,
  PlannedItemResult,
  Result,
  TransactionResult,
  TransactionRowVM,
  UnmatchPlannedItemInput,
} from "@/contracts";
import type {
  CardOverviewVM,
  CardStatementVM,
  LinkStatementPlannedItemInput,
  MatchCandidatesQuery,
  MatchCandidatesVM,
  OverrideStatementDueDateInput,
  SetCardScheduleInput,
} from "@/contracts/wave2";
import { diffDays, isLocalDate, type LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { KpiCard } from "@/components/common/kpi-card";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { EmptyState } from "@/components/states/empty-state";
import { Notice } from "@/components/states/notice";
import { describeTransaction } from "@/components/transactions/transaction-list";
import { LinkTabs, SectionHeader, StatusPill, linkClass } from "@/components/cashflow/w2-ui";
import { MatchPanel } from "@/components/matching/match-panel";
import { useActionForm } from "@/hooks/use-action-form";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { CardScheduleForm } from "./card-schedule-form";

export interface CardActions {
  setCardSchedule: (i: SetCardScheduleInput) => Promise<Result<CardOverviewVM>>;
  overrideStatementDueDate: (i: OverrideStatementDueDateInput) => Promise<Result<CardOverviewVM>>;
  linkStatementPlannedItem: (i: LinkStatementPlannedItemInput) => Promise<Result<CardOverviewVM>>;
  createTransfer: (i: CreateTransferInput) => Promise<Result<TransactionResult>>;
  findMatchCandidates: (q: MatchCandidatesQuery) => Promise<Result<MatchCandidatesVM>>;
  matchPlannedItem: (i: MatchPlannedItemInput) => Promise<Result<PlannedItemResult>>;
  unmatchPlannedItem: (i: UnmatchPlannedItemInput) => Promise<Result<PlannedItemResult>>;
}

function statementStatus(s: CardStatementVM, today: LocalDate) {
  const out: { text: string; tone: "neutral" | "info" | "warn" | "negative" | "positive" }[] = [];
  out.push(s.closed ? { text: "Đã chốt", tone: "neutral" } : { text: "Dự kiến", tone: "info" });
  if (s.settlement === "paid") out.push({ text: "Đã trả đủ", tone: "positive" });
  else if (s.settlement === "partial") out.push({ text: "Đã trả một phần", tone: "warn" });
  if (s.overdue && s.paymentDate)
    out.push({ text: `Quá hạn từ ${fmtDate(s.paymentDate, today)}`, tone: "negative" });
  return out;
}

/** Tài khoản → Thẻ tín dụng → Kỳ sao kê (wave2-spec §3). Kỳ đang xem nằm trên URL (`?ky=`). */
export function CardView({
  overview,
  selectedKey,
  charges,
  plannedCandidates,
  accounts,
  today,
  actions,
}: {
  overview: CardOverviewVM;
  selectedKey: string | null;
  charges: TransactionRowVM[];
  /** Kế hoạch nhập tay trên tài khoản trả, gần ngày trích (để liên kết thay vì sinh dòng thứ hai). */
  plannedCandidates: PlannedItemRef[];
  accounts: AccountRef[];
  today: LocalDate;
  actions: CardActions;
}) {
  const money = useMoney();
  const router = useRouter();
  const card = overview.card;
  const base = `/tai-khoan/${encodeURIComponent(card.id)}/the`;
  const periods = overview.statements.filter((s) => s.closeDate !== null);
  const opening = overview.statements.find((s) => s.closeDate === null) ?? null;
  const idx = Math.max(
    0,
    selectedKey
      ? periods.findIndex((s) => s.key === selectedKey)
      : periods.findIndex((s) => !s.closed),
  );
  const st = periods[idx] ?? null;
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [dueOpen, setDueOpen] = useState(false);
  const [matching, setMatching] = useState(false);
  const [linkPending, setLinkPending] = useState(false);
  const debt = overview.totalDebt;
  const candidate =
    st && !st.plannedItem && st.paymentDate
      ? plannedCandidates.find((p) => Math.abs(diffDays(p.date, st.paymentDate!)) <= 10)
      : undefined;

  const linkExisting = async () => {
    if (!st?.id || !candidate) return;
    setLinkPending(true);
    try {
      const r = await actions.linkStatementPlannedItem({
        statementId: st.id,
        plannedItemId: candidate.id,
      });
      if (r.ok) {
        toast.success("Đã dùng kế hoạch hiện có cho kỳ sao kê.");
        router.refresh();
      } else toast.error(r.error.message);
    } catch {
      toast.error("Chưa xác nhận được kết quả. Thử lại để kiểm tra trạng thái thao tác.");
    } finally {
      setLinkPending(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 lg:gap-6" data-testid="card-view">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Button asChild variant="ghost" size="icon" aria-label="Quay lại Tài khoản">
            <Link href="/tai-khoan">
              <ArrowLeft aria-hidden="true" />
            </Link>
          </Button>
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">Tài khoản / Thẻ tín dụng</p>
            <h1 className="truncate type-page font-bold tracking-tight lg:type-page-lg">
              {card.name}
            </h1>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => setScheduleOpen(true)}
          data-testid="open-card-schedule"
        >
          <Settings2 aria-hidden="true" />
          Cài lịch thẻ
        </Button>
      </header>
      <LinkTabs
        label="Phần của thẻ"
        items={[
          {
            href: `/giao-dich?account=${encodeURIComponent(card.id)}`,
            label: "Giao dịch",
            active: false,
          },
          { href: base, label: "Kỳ sao kê", active: true },
        ]}
      />

      {!overview.schedule ? (
        <>
          <KpiCard
            label={debt < 0 ? "Số dư có" : "Dư nợ hiện tại"}
            value={money.format(Math.abs(debt))}
            testId="card-debt"
          />
          <EmptyState
            title="Chưa cài lịch thẻ. Đặt ngày chốt và ngày trích để xem kỳ sao kê và khoản trả dự kiến."
            action={
              <Button type="button" onClick={() => setScheduleOpen(true)}>
                Cài lịch thẻ
              </Button>
            }
          />
        </>
      ) : !st ? (
        <EmptyState
          title="Chưa có kỳ sao kê trong khoảng này."
          action={
            <Button type="button" onClick={() => setScheduleOpen(true)}>
              Cài lịch thẻ
            </Button>
          }
        />
      ) : (
        <>
          <nav aria-label="Chọn kỳ sao kê" className="flex items-center gap-2">
            {idx > 0 ? (
              <Button asChild variant="outline" size="icon" aria-label="Kỳ sao kê trước">
                <Link href={`${base}?ky=${periods[idx - 1]!.key}`} scroll={false}>
                  <ChevronLeft aria-hidden="true" />
                </Link>
              </Button>
            ) : (
              <Button variant="outline" size="icon" aria-label="Kỳ sao kê trước" disabled>
                <ChevronLeft aria-hidden="true" />
              </Button>
            )}
            <p
              className="num min-w-0 flex-1 text-center font-semibold sm:flex-none"
              data-testid="statement-range"
            >
              Sao kê {st.range?.label}
            </p>
            {idx < periods.length - 1 ? (
              <Button asChild variant="outline" size="icon" aria-label="Kỳ sao kê sau">
                <Link href={`${base}?ky=${periods[idx + 1]!.key}`} scroll={false}>
                  <ChevronRight aria-hidden="true" />
                </Link>
              </Button>
            ) : (
              <Button variant="outline" size="icon" aria-label="Kỳ sao kê sau" disabled>
                <ChevronRight aria-hidden="true" />
              </Button>
            )}
            <span className="hidden flex-wrap gap-1 sm:flex">
              {statementStatus(st, today).map((x) => (
                <StatusPill key={x.text} tone={x.tone}>
                  {x.text}
                </StatusPill>
              ))}
            </span>
          </nav>
          <div className="flex flex-wrap gap-1 sm:hidden">
            {statementStatus(st, today).map((x) => (
              <StatusPill key={x.text} tone={x.tone}>
                {x.text}
              </StatusPill>
            ))}
          </div>

          {/* UI2-7: "Còn phải trả" kèm ngày trích và tài khoản trả đứng trước; mobile gộp hai số phụ. */}
          <div className="grid gap-3 sm:grid-cols-3">
            <KpiCard
              label="Còn phải trả"
              primary
              value={
                <span className={cn(st.overdue && "text-negative")}>
                  {money.format(st.outstanding)}
                </span>
              }
              status={
                <span className="num font-medium" data-testid="statement-dates">
                  Trích {st.paymentDate ? fmtDate(st.paymentDate, today) : "—"}
                  {st.dueDateOverridden ? " (đã sửa mốc)" : ""} · Tài khoản trả:{" "}
                  {overview.schedule.paymentAccount.name}
                </span>
              }
              caption={
                <span className="num">
                  {st.closed ? "Đã chốt" : "Dự kiến"} · Chốt{" "}
                  {st.closeDate ? fmtDate(st.closeDate, today) : "—"}
                  {st.paid > 0 ? ` · Đã trả ${money.format(st.paid)}` : ""}
                </span>
              }
              action={
                <>
                  <Link href="/dong-tien?tab=ke-hoach&nguon=card" className={linkClass}>
                    Xem kế hoạch
                  </Link>
                  {st.id ? (
                    <button type="button" className={linkClass} onClick={() => setDueOpen(true)}>
                      Sửa ngày trích kỳ này
                    </button>
                  ) : null}
                </>
              }
              className="[&_.type-kpi]:type-kpi-2 lg:[&_.type-kpi]:type-kpi-2-lg sm:order-last"
              testId="card-outstanding"
            />
            <KpiCard
              label={debt < 0 ? "Số dư có" : "Dư nợ hiện tại"}
              value={money.format(Math.abs(debt))}
              caption="Toàn thẻ, gồm mọi kỳ."
              testId="card-debt"
              className="hidden sm:flex"
            />
            <KpiCard
              label="Số phải trả kỳ sao kê"
              value={money.format(st.due)}
              caption={st.closed ? "Đã chốt" : "Dự kiến"}
              testId="card-due"
              className="hidden sm:flex"
            />
            <dl className="num grid gap-1 rounded-xl border border-border bg-card p-3 text-sm sm:hidden">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">
                  {debt < 0 ? "Số dư có" : "Dư nợ hiện tại"}
                </dt>
                <dd className="font-semibold">{money.format(Math.abs(debt))}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">
                  Số phải trả kỳ sao kê · {st.closed ? "Đã chốt" : "Dự kiến"}
                </dt>
                <dd className="font-semibold">{money.format(st.due)}</dd>
              </div>
            </dl>
          </div>

          {st.closed && st.changedSinceClose ? (
            <Notice
              tone="warning"
              title={`Phát sinh sau chốt ${money.format(st.changedSinceClose, { sign: "always" })}`}
            >
              Số đã chốt {money.format(st.closedObligation ?? 0)}. Đối chiếu các giao dịch thay đổi
              sau ngày chốt.
            </Notice>
          ) : null}
          {st.overdue && st.paymentDate ? (
            <Notice
              tone="negative"
              title={`Quá hạn từ ${fmtDate(st.paymentDate, today)}. Còn phải trả ${money.format(st.outstanding)}.`}
              action={
                <Link href="/dong-tien?tab=ke-hoach&nguon=card" className={linkClass}>
                  Xem khoản sắp trả
                </Link>
              }
            />
          ) : null}
          {candidate ? (
            <Notice
              tone="forecast"
              title={`Đã có khoản kế hoạch ${candidate.label} ngày ${fmtDate(candidate.date, today)}. Dùng khoản này cho kỳ sao kê?`}
              action={
                <>
                  <Link
                    href={`/dong-tien?tab=ke-hoach&khoan=${candidate.id}`}
                    className={linkClass}
                  >
                    Xem khoản
                  </Link>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={linkExisting}
                    disabled={linkPending}
                  >
                    {linkPending ? "Đang lưu…" : "Dùng kế hoạch hiện có"}
                  </Button>
                </>
              }
            />
          ) : null}

          <section aria-labelledby="charges-title" className="flex flex-col gap-2">
            <SectionHeader id="charges-title" title="Giao dịch mua và hoàn" />
            <p className="num text-sm text-muted-foreground">
              Mua {money.format(st.purchases)} · Hoàn {money.format(st.refunds)} · Ròng{" "}
              {money.format(st.net)}
              {overview.unassignedCharges.count > 0
                ? ` · Chưa phân kỳ ${overview.unassignedCharges.count} khoản (${money.format(overview.unassignedCharges.amount)})`
                : ""}
            </p>
            {charges.length === 0 ? (
              <EmptyState title="Chưa có giao dịch mua hoặc hoàn trong kỳ này." />
            ) : (
              <ul
                className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
                data-testid="statement-charges"
              >
                {charges.map((t) => (
                  <li
                    key={t.id}
                    className="flex min-h-11 items-center justify-between gap-2 px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 truncate">
                      <span className="num">{fmtDate(t.date, today)}</span> ·{" "}
                      {describeTransaction(t)}
                    </span>
                    <span className="num font-semibold">
                      {money.format(t.type === "refund" ? t.amount : -t.amount, {
                        sign: t.type === "refund" ? "always" : "auto",
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="payments-title" className="flex flex-col gap-2">
            <SectionHeader
              id="payments-title"
              title="Lịch sử thanh toán"
              actions={
                <>
                  <Button
                    type="button"
                    onClick={() => setPayOpen(true)}
                    data-testid="open-card-payment"
                  >
                    Ghi trả thẻ
                  </Button>
                  {st.plannedItem ? (
                    <Button type="button" variant="outline" onClick={() => setMatching(true)}>
                      Khớp giao dịch trả thẻ
                    </Button>
                  ) : null}
                </>
              }
            />
            {st.allocations.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-3 text-sm text-muted-foreground">
                Chưa có khoản trả cho kỳ này.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
                {st.allocations.map((a) => (
                  <li
                    key={a.paymentId}
                    className="flex min-h-11 items-center justify-between gap-2 px-3 py-2 text-sm"
                  >
                    <span>
                      <span className="num">{a.date ? fmtDate(a.date, today) : "—"}</span> ·{" "}
                      {a.paymentId.startsWith("credit:") ? "Hoàn vượt chi kỳ trước" : "Trả thẻ"}
                      {a.manual ? " · phân tay" : ""}
                    </span>
                    <span className="num font-semibold">{money.format(a.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
            {opening && opening.outstanding > 0 ? (
              <p className="num text-sm text-muted-foreground">
                Dư nợ đầu còn {money.format(opening.outstanding)}.
              </p>
            ) : null}
          </section>
        </>
      )}

      {scheduleOpen ? (
        <CardScheduleForm
          open
          onOpenChange={setScheduleOpen}
          cardAccountId={card.id}
          current={overview.schedule}
          accounts={accounts}
          today={today}
          setCardSchedule={actions.setCardSchedule}
        />
      ) : null}
      {payOpen && st && overview.schedule ? (
        <CardPaymentDialog
          open
          onOpenChange={setPayOpen}
          card={card}
          statement={st}
          paymentAccountId={overview.schedule.paymentAccount.id}
          accounts={accounts}
          today={today}
          createTransfer={actions.createTransfer}
        />
      ) : null}
      {dueOpen && st?.id ? (
        <DueDateDialog
          open
          onOpenChange={setDueOpen}
          statement={st}
          today={today}
          overrideStatementDueDate={actions.overrideStatementDueDate}
        />
      ) : null}
      {matching && st?.plannedItem ? (
        <MatchPanel
          open
          onOpenChange={setMatching}
          planned={st.plannedItem}
          today={today}
          actions={actions}
        />
      ) : null}
    </div>
  );
}

/** "Ghi trả thẻ": chuyển nội bộ từ tài khoản trả sang thẻ (D5); không chạm ngân sách. */
function CardPaymentDialog({
  open,
  onOpenChange,
  card,
  statement,
  paymentAccountId,
  accounts,
  today,
  createTransfer,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  card: AccountRef;
  statement: CardStatementVM;
  paymentAccountId: string;
  accounts: AccountRef[];
  today: LocalDate;
  createTransfer: CardActions["createTransfer"];
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const [from, setFrom] = useState(paymentAccountId);
  const [amount, setAmount] = useState(String(statement.outstanding || ""));
  const [date, setDate] = useState<string>(today);
  const [error, setError] = useState<string | undefined>();
  const submit = async () => {
    const m = money.error(amount);
    setError(m);
    if (m || !isLocalDate(date)) return;
    const amt = money.read(amount) ?? 0;
    const r = await form.run((key, submitMoney) =>
      submitMoney(createTransfer, {
        idempotencyKey: key,
        date,
        fromAccountId: from,
        toAccountId: card.id,
        amount: amt,
        note: "Trả thẻ",
      }),
    );
    if (r?.ok) {
      const left = Math.max(0, statement.outstanding - amt);
      toast.success(`Đã ghi trả thẻ ${money.format(amt)}.`, {
        description:
          left > 0 && statement.paymentDate
            ? `Còn phải trả ${money.format(left)} vào ${fmtDate(statement.paymentDate, today)}.`
            : undefined,
      });
      onOpenChange(false);
      router.refresh();
    }
  };
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Ghi trả thẻ"
      description="Chuyển nội bộ từ tài khoản trả sang thẻ. Trả thẻ không tính vào chi tiêu."
      testId="card-payment-dialog"
    >
      <Field label="Từ tài khoản">
        {(p) => (
          <NativeSelect {...p} value={from} onChange={(e) => setFrom(e.target.value)}>
            {accounts
              .filter((a) => !a.archived && a.type !== "credit_card")
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </NativeSelect>
        )}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={money.label("Số tiền")} error={error ?? form.fieldErrors.amount?.[0]}>
          {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
        </Field>
        <Field label="Ngày" error={form.fieldErrors.date?.[0]}>
          {(p) => <DateInput {...p} className="num" value={date} onValueChange={setDate} />}
        </Field>
      </div>
      <FormError message={form.formError} />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={() => onOpenChange(false)}
          disabled={form.pending}
        >
          Hủy
        </Button>
        <Button
          type="button"
          onClick={submit}
          disabled={form.pending}
          data-testid="card-payment-save"
        >
          {form.pending ? "Đang lưu…" : "Ghi trả thẻ"}
        </Button>
      </div>
    </ResponsiveDialog>
  );
}

/** Sửa mốc trích của riêng một kỳ (ngày ngân hàng khác ngày tính được). */
function DueDateDialog({
  open,
  onOpenChange,
  statement,
  today,
  overrideStatementDueDate,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  statement: CardStatementVM;
  today: LocalDate;
  overrideStatementDueDate: CardActions["overrideStatementDueDate"];
}) {
  const router = useRouter();
  const form = useActionForm();
  const [date, setDate] = useState<string>(statement.paymentDate ?? today);
  const save = async (reset: boolean) => {
    const r = await form.run(() =>
      overrideStatementDueDate({
        statementId: statement.id!,
        paymentDueDate: reset ? null : (date as LocalDate),
      }),
    );
    if (r?.ok) {
      toast.success("Đã lưu lịch thẻ.");
      onOpenChange(false);
      router.refresh();
    }
  };
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Sửa ngày trích kỳ này"
      testId="due-date-dialog"
    >
      <Field label="Ngày trích" error={form.fieldErrors.paymentDueDate?.[0]}>
        {(p) => <DateInput {...p} className="num" value={date} onValueChange={setDate} />}
      </Field>
      <FormError message={form.formError} />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {statement.dueDateOverridden ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => save(true)}
            disabled={form.pending}
          >
            Về ngày theo lịch
          </Button>
        ) : null}
        <Button type="button" onClick={() => save(false)} disabled={form.pending}>
          {form.pending ? "Đang lưu…" : "Lưu"}
        </Button>
      </div>
    </ResponsiveDialog>
  );
}
