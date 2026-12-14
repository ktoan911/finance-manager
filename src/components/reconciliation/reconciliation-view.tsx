"use client";

import { useMoney } from "@/components/providers/currency-provider";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useAiPrefill } from "@/hooks/use-ai-prefill";
import { toast } from "sonner";
import { CheckCircle2, Plus } from "lucide-react";
import type { AccountRef, Result } from "@/contracts";
import type {
  ReconcileLineVM,
  ReconciliationRecordVM,
  ReconciliationVM,
  SaveReconciliationInput,
} from "@/contracts/wave3";
import { addDays, type LocalDate } from "@/domain/dates";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { KpiCard } from "@/components/common/kpi-card";
import { Money } from "@/components/common/money";
import { Field, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { useQuickAdd } from "@/components/shell/quick-add-context";
import { EmptyState } from "@/components/states/empty-state";
import { Notice } from "@/components/states/notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/forms/date-input";
import { Textarea } from "@/components/ui/textarea";
import { focusFirstInvalid, useActionForm, type FieldErrors } from "@/hooks/use-action-form";
import { fmtDate, fmtDateFull } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

export interface ReconciliationActions {
  saveReconciliation: (input: SaveReconciliationInput) => Promise<Result<ReconciliationRecordVM>>;
}

const AI_RECONCILE_FORMS = ["reconcile"] as const;

export interface ReconcileFormValues {
  from: string;
  to: string;
  statement: string;
  opening: string;
  batch?: string;
}

const LINE_LABELS: Record<ReconcileLineVM["kind"], string> = {
  missing_in_book: "Thiếu trong sổ",
  only_in_book: "Chỉ có trong sổ",
  amount_differs: "Số tiền khác",
  date_differs: "Ngày khác",
};

function hrefFor(
  accountId: string,
  v: ReconcileFormValues,
  isCard: boolean,
  money: { read: (raw: string, allowNegative?: boolean) => number | null },
): string {
  const p = new URLSearchParams();
  if (v.from) p.set("from", v.from);
  if (v.to) p.set("to", v.to);
  const st = money.read(v.statement, true);
  if (st !== null) p.set("statement", String(st));
  if (isCard && st !== null) p.set("debt", "1");
  const op = money.read(v.opening, true);
  if (op !== null) p.set("opening", String(op));
  if (v.batch) p.set("batch", v.batch);
  return `/tai-khoan/${encodeURIComponent(accountId)}/doi-soat?${p.toString()}`;
}

function StatusBadge({ status }: { status: "reconciled" | "needs_review" | "changed" }) {
  return (
    <Badge
      variant="secondary"
      className={cn(
        "h-6 text-sm",
        status === "reconciled" && "bg-positive-surface text-positive",
        status === "needs_review" && "bg-warning-surface text-warning",
        status === "changed" && "bg-negative-surface text-negative",
      )}
    >
      {status === "reconciled"
        ? "Đã đối soát"
        : status === "needs_review"
          ? "Cần xem lại"
          : "Đã đổi sau đối soát"}
    </Badge>
  );
}

export function ReconciliationView({
  account,
  accounts,
  initial,
  vm,
  rangeError,
  today,
  actions,
}: {
  account: AccountRef;
  accounts: AccountRef[];
  initial: ReconcileFormValues;
  vm: ReconciliationVM | null;
  rangeError: string | null;
  today: LocalDate;
  actions: ReconciliationActions;
}) {
  const money = useMoney();
  const router = useRouter();
  const { openQuickAdd } = useQuickAdd();
  const isCard = account.type === "credit_card";
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors>(rangeError ? { to: [rangeError] } : {});
  const [lineFilter, setLineFilter] = useState<ReconcileLineVM["kind"] | "all">("all");
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const save = useActionForm();
  // UX #14: thẻ của trợ lý điền sẵn số dư sao kê và khoảng ngày; người dùng bấm Đối soát để xem.
  useAiPrefill(AI_RECONCILE_FORMS, (p) =>
    setValues((v) => ({
      ...v,
      statement: p.statement ?? p.statementBalance ?? v.statement,
      from: p.from ?? v.from,
      to: p.to ?? v.to,
    })),
  );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    const isIso = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
    if (!values.from) v.from = ["Nhập ngày bắt đầu."];
    else if (!isIso(values.from)) v.from = ["Nhập ngày bắt đầu hợp lệ, ví dụ 13/12/2026."];
    if (!values.to) v.to = ["Nhập ngày kết thúc."];
    else if (!isIso(values.to)) v.to = ["Nhập ngày kết thúc hợp lệ, ví dụ 13/12/2026."];
    else if (values.from && values.to < values.from)
      v.to = ["Ngày kết thúc phải từ ngày bắt đầu trở đi."];
    if (values.statement && money.read(values.statement, true) === null)
      v.statement = [`Nhập số nguyên ${money.unitWord}.`];
    if (values.opening && money.read(values.opening, true) === null)
      v.opening = [`Nhập số nguyên ${money.unitWord}.`];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(formRef.current);
    router.push(hrefFor(account.id, values, isCard, money));
  };

  const lines = vm ? vm.days.flatMap((d) => d.lines) : [];
  const shownLines = lines.filter((l) => lineFilter === "all" || l.kind === lineFilter);
  // Huy hiệu cạnh khoảng đang xem chỉ phản ánh chính khoảng đó (UI3-1); bản ghi khoảng khác nằm ở Lịch sử.
  const last = vm?.history.find(
    (h) => h.range.start === vm.range.start && h.range.endExclusive === vm.range.endExclusive,
  );
  const currentStatus: "reconciled" | "needs_review" | null = vm
    ? vm.reconciled
      ? "reconciled"
      : vm.difference !== null && vm.difference !== 0
        ? "needs_review"
        : null
    : null;
  const diff = vm?.difference ?? null;
  const onlyEndStatement =
    vm !== null &&
    vm.statementBalance !== null &&
    vm.days.filter((d) => d.statementClosing !== null).length <= 1;

  const confirmSave = async () => {
    if (!vm || vm.statementBalance === null) return;
    if (diff !== 0 && !note.trim()) {
      setNoteError("Nhập ghi chú cho khoản chênh.");
      return;
    }
    setNoteError(null);
    const r = await save.run((idempotencyKey, submitMoney) =>
      submitMoney(actions.saveReconciliation, {
        accountId: account.id,
        start: vm.range.start,
        endExclusive: vm.range.endExclusive,
        idempotencyKey,
        statementBalance: vm.statementBalance!,
        bookFingerprint: vm.bookFingerprint,
        ...(initial.batch ? { batchId: initial.batch } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    );
    if (r?.ok) {
      toast.success(
        diff === 0
          ? `Đã ghi nhận đối soát đến ${fmtDate(vm.range.lastDay, today)}.`
          : "Đã lưu ghi chú cần xem lại.",
      );
      setConfirming(false);
      router.refresh();
    } else if (r && r.error.code === "CONFLICT" && r.error.details?.reason !== "currency_changed") {
      save.setFormError("Dữ liệu sổ vừa thay đổi. Xem số liệu mới rồi ghi nhận lại.");
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <form
        ref={formRef}
        noValidate
        onSubmit={submit}
        aria-label="Phạm vi đối soát"
        className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end"
      >
        <Field label="Tài khoản" className="sm:col-span-2 lg:col-span-1">
          {(p) => (
            <NativeSelect
              {...p}
              value={account.id}
              onChange={(e) =>
                router.push(
                  hrefFor(e.target.value, { ...values, statement: "", opening: "" }, false, money),
                )
              }
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.archived ? " (đã lưu trữ)" : ""}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <Field label="Từ ngày" error={errors.from?.[0]}>
          {(p) => (
            <DateInput
              {...p}
              className="num"
              value={values.from}
              onValueChange={(v) => setValues({ ...values, from: v })}
            />
          )}
        </Field>
        <Field label="Đến ngày" error={errors.to?.[0]}>
          {(p) => (
            <DateInput
              {...p}
              className="num"
              value={values.to}
              onValueChange={(v) => setValues({ ...values, to: v })}
            />
          )}
        </Field>
        <Field label="Số dư đầu sao kê" error={errors.opening?.[0]}>
          {(p) => (
            <MoneyInput
              {...p}
              allowNegative
              value={values.opening}
              onValueChange={(opening) => setValues({ ...values, opening })}
            />
          )}
        </Field>
        <Field
          label={isCard ? "Dư nợ theo sao kê" : "Số dư cuối sao kê"}
          error={errors.statement?.[0]}
        >
          {(p) => (
            <MoneyInput
              {...p}
              allowNegative={!isCard}
              value={values.statement}
              onValueChange={(statement) => setValues({ ...values, statement })}
            />
          )}
        </Field>
        <Button type="submit">So sánh</Button>
      </form>

      {vm === null ? (
        <EmptyState title="Chọn một tài khoản và khoảng ngày." />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="reconcile-status">
            <span className="num text-muted-foreground">
              {vm.account.name} · {vm.range.label}
            </span>
            {currentStatus ? <StatusBadge status={currentStatus} /> : null}
            {last?.changedSince ? <StatusBadge status="changed" /> : null}
          </div>

          <div
            className="grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-4"
            data-testid="reconcile-kpis"
          >
            <KpiCard
              label="Số dư sổ"
              value={<Money value={vm.bookBalance} tone="signed" />}
              caption={<span className="num">Cuối ngày {fmtDate(vm.range.lastDay, today)}</span>}
            />
            <KpiCard
              label="Số dư sao kê"
              value={
                vm.statementBalance === null ? (
                  "—"
                ) : (
                  <Money value={vm.statementBalance} tone="signed" />
                )
              }
              caption={
                vm.statementSource === "import"
                  ? "Nguồn số dư: cột số dư của lần nhập"
                  : vm.statementSource === "manual"
                    ? "Nguồn số dư: bạn nhập"
                    : "Nhập số dư sao kê để so sánh."
              }
            />
            <KpiCard
              className="col-span-2 lg:col-span-1"
              label="Chênh lệch"
              value={diff === null ? "—" : <Money value={diff} sign="always" tone="signed" />}
              status={
                diff === null ? null : diff === 0 ? (
                  <span className="inline-flex items-center gap-1 font-medium text-positive">
                    <CheckCircle2 aria-hidden="true" className="size-4" />
                    Khớp sao kê
                  </span>
                ) : (
                  <span className="font-medium text-warning">
                    {vm.differenceDays > 0
                      ? `Còn chênh ở ${vm.differenceDays} ngày`
                      : `Số dư cuối kỳ chênh ${money.format(diff, { sign: "always" })}`}
                  </span>
                )
              }
              caption="Chênh lệch = Số dư trong Sổ Tiền trừ số dư theo sao kê."
            />
          </div>
          {isCard ? (
            <p className="text-caption font-medium text-muted-foreground">
              Dư nợ thẻ được đổi sang số dư âm khi đối soát.
            </p>
          ) : null}
          {vm.openingDifference !== null && vm.openingDifference !== 0 ? (
            <Notice
              tone="warning"
              title={`Chênh số dư đầu ${money.format(vm.openingDifference, { sign: "always" })}`}
            >
              Số dư sổ đầu khoảng khác số dư đầu sao kê. Kiểm tra giao dịch trước{" "}
              {fmtDate(vm.range.start, today)}.
            </Notice>
          ) : null}
          {onlyEndStatement ? (
            <Notice>
              Chưa có số dư sao kê theo ngày. Chỉ đối chiếu được số dư cuối kỳ; vẫn xem được dòng
              theo từng ngày.
            </Notice>
          ) : null}
          {last?.changedSince ? (
            <Notice
              tone="negative"
              title="Đã đổi sau đối soát"
              action={
                <Button type="button" variant="outline" onClick={() => router.refresh()}>
                  Xem số liệu mới
                </Button>
              }
            >
              Giao dịch trong {last.range.label} đã thay đổi sau lần ghi nhận.
            </Notice>
          ) : null}

          <DaysTable vm={vm} today={today} />

          <section aria-labelledby="lines-heading" className="flex flex-col gap-3">
            <h2 id="lines-heading" className="text-block font-[650] lg:text-block-lg">
              Cần xem
            </h2>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Loại chênh lệch">
              {(
                [
                  "all",
                  "missing_in_book",
                  "only_in_book",
                  "amount_differs",
                  "date_differs",
                ] as const
              ).map((k) => {
                const n = k === "all" ? lines.length : lines.filter((l) => l.kind === k).length;
                return (
                  <Button
                    key={k}
                    type="button"
                    size="sm"
                    className="min-h-11"
                    variant={lineFilter === k ? "default" : "outline"}
                    aria-pressed={lineFilter === k}
                    onClick={() => setLineFilter(k)}
                  >
                    {k === "all" ? "Tất cả" : LINE_LABELS[k]} <span className="num">({n})</span>
                  </Button>
                );
              })}
            </div>
            {shownLines.length === 0 ? (
              <EmptyState
                title={
                  diff !== null && diff !== 0 && lines.length === 0
                    ? "Chưa có sao kê theo ngày để tìm dòng chênh."
                    : "Không có dòng cần xem thêm."
                }
                description={
                  diff !== null && diff !== 0 && lines.length === 0
                    ? "Nhập CSV sao kê của tài khoản để đối chiếu từng dòng, hoặc lưu để xem lại kèm ghi chú."
                    : undefined
                }
              />
            ) : (
              <ul
                className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
                data-testid="reconcile-lines"
              >
                {shownLines.map((l, i) => (
                  <li
                    key={`${l.date}-${i}`}
                    className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="text-sm">
                      <p className="font-semibold">
                        {LINE_LABELS[l.kind]} ·{" "}
                        <span className="num">{fmtDate(l.date, today)}</span>
                      </p>
                      <p className="num text-muted-foreground">
                        Sổ {l.bookAmount === null ? "—" : money.format(l.bookAmount)} · Sao kê{" "}
                        {l.statementAmount === null ? "—" : money.format(l.statementAmount)}
                        {l.statementLine ? ` · Dòng ${l.statementLine} của tệp` : ""}
                      </p>
                      {l.description ? <p>{l.description}</p> : null}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {l.kind === "missing_in_book" ? (
                        <Button type="button" variant="outline" onClick={openQuickAdd}>
                          <Plus aria-hidden="true" />
                          Thêm giao dịch
                        </Button>
                      ) : null}
                      {l.transactionId ? (
                        <Button asChild variant="outline">
                          <Link
                            href={`/giao-dich?account=${account.id}&range=custom&from=${l.date}&to=${l.date}`}
                          >
                            Xem giao dịch trong ngày
                          </Link>
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={openQuickAdd}>
              Điều chỉnh số dư
            </Button>
            <Button
              type="button"
              disabled={vm.statementBalance === null}
              onClick={() => {
                save.reset();
                setNote("");
                setNoteError(null);
                setConfirming(true);
              }}
              data-testid="reconcile-save"
            >
              {diff !== null && diff !== 0 ? "Lưu để xem lại" : "Ghi nhận đã đối soát"}
            </Button>
            {vm.statementBalance === null ? (
              <span className="text-sm text-muted-foreground">Nhập số dư sao kê để so sánh.</span>
            ) : null}
          </div>

          {vm.history.length ? (
            <section aria-labelledby="history-heading" className="flex flex-col gap-2">
              <h2 id="history-heading" className="text-block font-[650] lg:text-block-lg">
                Lịch sử đối soát
              </h2>
              <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
                {vm.history.map((h) => (
                  <li
                    key={h.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm"
                  >
                    <span className="num">
                      {h.range.label} · sao kê {money.format(h.statementBalance)} · chênh{" "}
                      {money.format(h.difference, { sign: "always" })}
                      {h.note ? ` · ${h.note}` : ""}
                    </span>
                    <StatusBadge status={h.changedSince ? "changed" : h.status} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title={
              diff === 0 ? `Ghi nhận đối soát ${account.name}?` : "Lưu trạng thái cần xem lại?"
            }
            confirmLabel={diff === 0 ? "Ghi nhận đã đối soát" : "Lưu để xem lại"}
            pending={save.pending}
            onConfirm={confirmSave}
            error={save.formError}
          >
            <p className="num">
              Khoảng {vm.range.label}, số dư cuối{" "}
              {vm.statementBalance === null ? "—" : money.format(vm.statementBalance)}, chênh{" "}
              {diff === null ? "—" : money.format(diff, { sign: "always" })}.
            </p>
            {diff !== 0 && diff !== null ? (
              <>
                <p>Khoản chênh {money.format(Math.abs(diff))} vẫn còn.</p>
                <label htmlFor="reconcile-note" className="font-medium">
                  Ghi chú đối soát
                </label>
                <Textarea
                  id="reconcile-note"
                  value={note}
                  maxLength={1000}
                  aria-invalid={noteError ? true : undefined}
                  aria-describedby={noteError ? "reconcile-note-error" : undefined}
                  onChange={(e) => setNote(e.target.value)}
                />
                {noteError ? (
                  <p id="reconcile-note-error" className="text-sm font-medium text-negative">
                    {noteError}
                  </p>
                ) : null}
              </>
            ) : null}
          </ConfirmDialog>
        </>
      )}
    </div>
  );
}

function DaysTable({ vm, today }: { vm: ReconciliationVM; today: LocalDate }) {
  const money = useMoney();
  const statusText = (d: ReconciliationVM["days"][number]) =>
    d.status === "match" ? "Khớp" : d.status === "difference" ? "Cần xem" : "Chưa đối chiếu";
  return (
    <section aria-labelledby="days-heading" className="flex flex-col gap-2">
      <h2 id="days-heading" className="text-block font-[650] lg:text-block-lg">
        Theo ngày
      </h2>
      {vm.days.length === 0 ? (
        <EmptyState title="Chưa đủ dữ liệu để đối soát." />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block">
            <table className="w-full text-sm" data-testid="reconcile-days">
              <caption className="sr-only">Số dư theo ngày của {vm.account.name}</caption>
              <thead className="bg-muted">
                <tr>
                  {[
                    "Ngày",
                    "Số dư đầu ngày",
                    "Tiền vào",
                    "Tiền ra",
                    "Số dư cuối ngày",
                    "Số dư sao kê",
                    "Chênh lệch",
                  ].map((h, i) => (
                    <th
                      key={h}
                      scope="col"
                      className={cn(
                        "px-3 py-3 font-semibold",
                        i === 0 ? "text-left" : "text-right",
                      )}
                    >
                      {h}
                    </th>
                  ))}
                  <th scope="col" className="px-3 py-3 text-left font-semibold">
                    Trạng thái
                  </th>
                </tr>
              </thead>
              <tbody>
                {vm.days.map((d) => (
                  <tr key={d.date} className="border-t border-border">
                    <th scope="row" className="num px-3 py-2 text-left font-medium">
                      {fmtDate(d.date, today)}
                    </th>
                    <td className="num px-3 py-2 text-right">{money.format(d.opening)}</td>
                    <td className="num px-3 py-2 text-right">{money.format(d.inflow)}</td>
                    <td className="num px-3 py-2 text-right">{money.format(d.outflow)}</td>
                    <td className="num px-3 py-2 text-right font-semibold">
                      {money.format(d.closing)}
                    </td>
                    <td className="num px-3 py-2 text-right">
                      {d.statementClosing === null ? "—" : money.format(d.statementClosing)}
                    </td>
                    <td
                      className={cn(
                        "num px-3 py-2 text-right",
                        d.difference ? "font-semibold text-negative" : "",
                      )}
                    >
                      {d.difference === null ? "—" : money.format(d.difference, { sign: "always" })}
                    </td>
                    <td className="px-3 py-2">{statusText(d)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-2 md:hidden" data-testid="reconcile-days-list">
            {vm.days.map((d) => (
              <li key={d.date}>
                <details
                  className="rounded-xl border border-border bg-card"
                  open={d.status === "difference"}
                >
                  <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-4 text-sm font-medium">
                    <span className="num">
                      {fmtDate(d.date, today)} · {statusText(d)}
                    </span>
                    <span className="num">{money.format(d.closing)}</span>
                  </summary>
                  <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-t border-border px-4 py-2 text-sm">
                    <dt className="text-muted-foreground">Số dư đầu ngày</dt>
                    <dd className="num text-right">{money.format(d.opening)}</dd>
                    <dt className="text-muted-foreground">Tiền vào</dt>
                    <dd className="num text-right">{money.format(d.inflow)}</dd>
                    <dt className="text-muted-foreground">Tiền ra</dt>
                    <dd className="num text-right">{money.format(d.outflow)}</dd>
                    <dt className="text-muted-foreground">Số dư sao kê</dt>
                    <dd className="num text-right">
                      {d.statementClosing === null ? "—" : money.format(d.statementClosing)}
                    </dd>
                    <dt className="text-muted-foreground">Chênh lệch</dt>
                    <dd className="num text-right">
                      {d.difference === null ? "—" : money.format(d.difference, { sign: "always" })}
                    </dd>
                  </dl>
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="text-caption font-medium text-muted-foreground">
        Khoảng tính đến hết {fmtDateFull(addDays(vm.range.endExclusive, -1))}.
      </p>
    </section>
  );
}
