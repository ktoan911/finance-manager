"use client";

/**
 * D33: Tiết kiệm → Tổng & sổ gửi. Tổng tiết kiệm đang có (tự cộng phần thu nhập không dành để tiêu
 * và phần ngân sách không tiêu hết), cách tính, sổ gửi ngân hàng (lãi nhập gốc, giá trị tương lai)
 * và điều chỉnh tay. Số liệu do server tính; phần xem trước trong form dùng cùng hàm thuần.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import {
  SAVINGS_BOOK_COMPOUNDING_LABELS,
  SAVINGS_BOOK_COMPOUNDINGS,
  SAVINGS_BOOK_TAX_LABELS,
  type AdjustSavingsInput,
  type CloseSavingsBookInput,
  type DeleteSavingsBookInput,
  type OpenSavingsBookInput,
  type SavingsAdjustmentResult,
  type SavingsBookResult,
  type SavingsBookTaxProfileKey,
  type SavingsBookVM,
  type SavingsPoolVM,
} from "@/contracts/savings-pool";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { formatRatePpm, parseRatePercentInput, type Compounding } from "@/domain/savings";
import { savingsBookProjections, savingsBookValue } from "@/domain/savings-pool";
import { ChipGroup, SidePanel } from "@/components/cashflow/w2-ui";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { KpiCard } from "@/components/common/kpi-card";
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { EmptyState } from "@/components/states/empty-state";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

export interface SavingsPoolActions {
  openSavingsBook: (i: OpenSavingsBookInput) => Promise<Result<SavingsBookResult>>;
  closeSavingsBook: (i: CloseSavingsBookInput) => Promise<Result<SavingsBookResult>>;
  deleteSavingsBook: (i: DeleteSavingsBookInput) => Promise<Result<SavingsBookResult>>;
  adjustSavings: (i: AdjustSavingsInput) => Promise<Result<SavingsAdjustmentResult>>;
}

const horizonLabel = (months: number) =>
  months % 12 === 0 ? `${months / 12} năm` : `${months} tháng`;

export function SavingsPoolView({
  vm,
  actions,
  defaultTax,
}: {
  vm: SavingsPoolVM;
  actions: SavingsPoolActions;
  defaultTax: SavingsBookTaxProfileKey;
}) {
  const money = useMoney();
  const [openBook, setOpenBook] = useState(false);
  const [adjust, setAdjust] = useState(false);
  const [closing, setClosing] = useState<SavingsBookVM | null>(null);
  const [deleting, setDeleting] = useState<SavingsBookVM | null>(null);
  const b = vm.breakdown;
  const cur = b.currentPeriod;

  const rows: { label: React.ReactNode; value: number; hint?: string }[] = [
    {
      label: "Từ các kỳ trước",
      value: b.fromPastPeriods,
      hint: "Thu nhập − chi tiêu, gồm phần ngân sách không tiêu hết",
    },
    ...(cur
      ? [
          {
            label: `Kỳ này (${fmtDate(cur.start, vm.today)}–${fmtDate(cur.endExclusive, vm.today)})`,
            value: cur.contribution,
            hint: `Thu nhập ${money.format(cur.income)} − đã dành để tiêu ${money.format(cur.committed)}`,
          },
        ]
      : []),
    ...(b.adjustments !== 0 ? [{ label: "Thêm / rút tay", value: b.adjustments }] : []),
    ...(b.openBooksPrincipal !== 0 ? [{ label: "Đang gửi sổ", value: -b.openBooksPrincipal }] : []),
    ...(b.closedBooksGain !== 0 ? [{ label: "Lãi từ sổ đã rút", value: b.closedBooksGain }] : []),
    ...(b.lentOut !== 0
      ? [
          {
            label: (
              <Link href="/vay-no" className="underline underline-offset-2">
                Đang cho vay
              </Link>
            ),
            value: -b.lentOut,
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <KpiCard
          primary
          testId="savings-pool-available"
          label="Tổng tiết kiệm đang có"
          value={
            <span className={cn("whitespace-nowrap", vm.available < 0 && "text-negative")}>
              {money.format(vm.available)}
            </span>
          }
          caption="Dùng để mở sổ gửi hoặc cho vay. Tự cộng phần thu nhập chưa dành để tiêu."
          action={
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setOpenBook(true)} disabled={vm.available <= 0}>
                Mở sổ tiết kiệm
              </Button>
              <Button variant="outline" onClick={() => setAdjust(true)}>
                Thêm / rút tiền
              </Button>
            </div>
          }
        />
        <KpiCard
          testId="savings-pool-total"
          label="Tổng cả sổ gửi"
          value={<span className="whitespace-nowrap">{money.format(vm.totalWithBooks)}</span>}
          caption={
            vm.books.length > 0
              ? `Gồm ${vm.books.length} sổ đang gửi, giá trị hôm nay ${money.format(b.openBooksValue)}.`
              : "Chưa có sổ gửi nào."
          }
        />
      </div>

      {!vm.hasBudget ? (
        <Notice tone="info">
          Chưa có kỳ ngân sách nào. Đặt ngân sách ở trang{" "}
          <Link href="/ngan-sach" className="underline underline-offset-2">
            Ngân sách
          </Link>{" "}
          để phần thu nhập chưa dành để tiêu tự vào Tổng tiết kiệm.
        </Notice>
      ) : null}

      <section aria-labelledby="pool-breakdown" className="rounded-xl border border-border p-4">
        <h2 id="pool-breakdown" className="mb-2 text-base font-semibold">
          Cách tính
        </h2>
        <dl className="flex flex-col divide-y divide-border">
          {rows.map((r, i) => (
            <div key={i} className="flex items-start justify-between gap-3 py-2">
              <dt className="min-w-0">
                <div className="text-sm font-medium">{r.label}</div>
                {r.hint ? <div className="text-xs text-muted-foreground">{r.hint}</div> : null}
              </dt>
              <dd
                className={cn(
                  "num shrink-0 text-sm font-semibold",
                  r.value < 0 ? "text-negative" : undefined,
                )}
              >
                {r.value > 0 ? "+" : ""}
                {money.format(r.value)}
              </dd>
            </div>
          ))}
          <div className="flex items-center justify-between gap-3 py-2">
            <dt className="text-sm font-semibold">Đang có</dt>
            <dd className="num text-sm font-bold">{money.format(vm.available)}</dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="pool-books" className="flex flex-col gap-3">
        <h2 id="pool-books" className="text-base font-semibold">
          Sổ tiết kiệm đang gửi
        </h2>
        {vm.books.length === 0 ? (
          <EmptyState
            title="Chưa có sổ nào"
            description="Mở sổ, nhập lãi suất năm để xem số tiền nhận được sau 3 tháng, 1 năm, 5 năm…"
          />
        ) : (
          vm.books.map((book) => (
            <BookCard
              key={book.id}
              book={book}
              today={vm.today}
              onClose={() => setClosing(book)}
              onDelete={() => setDeleting(book)}
            />
          ))
        )}
      </section>

      {vm.closedBooks.length > 0 ? (
        <section aria-labelledby="pool-closed" className="flex flex-col gap-2">
          <h2 id="pool-closed" className="text-base font-semibold">
            Sổ đã rút
          </h2>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {vm.closedBooks.map((book) => (
              <li key={book.id} className="flex items-center justify-between gap-3 px-4 py-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{book.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {fmtDate(book.openDate, vm.today)} → {fmtDate(book.closedDate!, vm.today)} · gốc{" "}
                    {money.format(book.principal)}
                  </div>
                </div>
                <div className="num shrink-0 text-sm font-semibold">
                  {money.format(book.payout ?? 0)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {vm.adjustments.length > 0 ? (
        <section aria-labelledby="pool-adjust" className="flex flex-col gap-2">
          <h2 id="pool-adjust" className="text-base font-semibold">
            Thêm / rút tay gần đây
          </h2>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {vm.adjustments.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-2">
                <div className="min-w-0 text-sm">
                  <span className="text-muted-foreground">{fmtDate(a.date, vm.today)}</span>
                  {a.note ? <span> · {a.note}</span> : null}
                </div>
                <div
                  className={cn(
                    "num shrink-0 text-sm font-semibold",
                    a.amount < 0 && "text-negative",
                  )}
                >
                  {a.amount > 0 ? "+" : ""}
                  {money.format(a.amount)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {openBook ? (
        <OpenBookPanel
          open={openBook}
          onOpenChange={setOpenBook}
          available={vm.available}
          today={vm.today}
          defaultTax={defaultTax}
          action={actions.openSavingsBook}
        />
      ) : null}
      {adjust ? (
        <AdjustPanel
          open={adjust}
          onOpenChange={setAdjust}
          available={vm.available}
          today={vm.today}
          action={actions.adjustSavings}
        />
      ) : null}
      {closing ? (
        <CloseBookDialog
          book={closing}
          today={vm.today}
          onOpenChange={(o) => !o && setClosing(null)}
          action={actions.closeSavingsBook}
        />
      ) : null}
      {deleting ? (
        <DeleteBookDialog
          book={deleting}
          onOpenChange={(o) => !o && setDeleting(null)}
          action={actions.deleteSavingsBook}
        />
      ) : null}
    </div>
  );
}

function BookCard({
  book,
  today,
  onClose,
  onDelete,
}: {
  book: SavingsBookVM;
  today: LocalDate;
  onClose: () => void;
  onDelete: () => void;
}) {
  const money = useMoney();
  const [customMonths, setCustomMonths] = useState("");
  const custom = useMemo(() => {
    const m = Number(customMonths);
    if (!Number.isInteger(m) || m <= 0 || m > 600) return null;
    return savingsBookProjections(book, today, [m])[0] ?? null;
  }, [book, today, customMonths]);
  return (
    <article
      className="flex flex-col gap-3 rounded-xl border border-border p-4"
      data-testid="savings-book"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate font-semibold">{book.name}</h3>
          <p className="text-xs text-muted-foreground">
            {formatRatePpm(book.ratePpm)}/năm · {SAVINGS_BOOK_COMPOUNDING_LABELS[book.compounding]}{" "}
            · {SAVINGS_BOOK_TAX_LABELS[book.taxProfile]} · mở {fmtDate(book.openDate, today)}
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={onClose}>
            Rút sổ
          </Button>
          <Button size="sm" variant="ghost" onClick={onDelete}>
            Xóa
          </Button>
        </div>
      </header>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <div>
          <div className="text-xs text-muted-foreground">Gốc</div>
          <div className="num font-semibold">{money.format(book.principal)}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">Hôm nay</div>
          <div className="num font-semibold">
            {money.format(book.valueToday)}
            {book.interestToday > 0 ? (
              <span className="ml-1 text-xs text-positive">
                +{money.format(book.interestToday)}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <table className="w-full text-sm">
        <caption className="sr-only">Số tiền nhận được nếu giữ sổ thêm</caption>
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1 font-medium">Giữ thêm</th>
            <th className="py-1 font-medium">Ngày</th>
            <th className="py-1 text-right font-medium">Nhận được</th>
            <th className="py-1 text-right font-medium">Lãi sau thuế</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {[...book.projections, ...(custom ? [custom] : [])].map((p, i) => (
            <tr key={`${p.months}-${i}`}>
              <td className="py-1">{horizonLabel(p.months)}</td>
              <td className="py-1 text-muted-foreground">{fmtDate(p.date, today)}</td>
              <td className="num py-1 text-right font-semibold">{money.format(p.value)}</td>
              <td className="num py-1 text-right text-positive">
                +{money.format(p.value - book.principal)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <label className="flex items-center gap-2 text-sm">
        <span className="shrink-0 text-muted-foreground">Xem sau</span>
        <Input
          inputMode="numeric"
          className="num w-20"
          value={customMonths}
          onChange={(e) => setCustomMonths(e.target.value.replace(/\D/g, "").slice(0, 3))}
          placeholder="18"
          aria-label="Số tháng muốn xem"
        />
        <span className="text-muted-foreground">tháng</span>
      </label>
      {book.note ? <p className="text-xs text-muted-foreground">{book.note}</p> : null}
    </article>
  );
}

function OpenBookPanel({
  open,
  onOpenChange,
  available,
  today,
  defaultTax,
  action,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  available: number;
  today: LocalDate;
  defaultTax: SavingsBookTaxProfileKey;
  action: SavingsPoolActions["openSavingsBook"];
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState(available > 0 ? String(available) : "");
  const [rate, setRate] = useState("");
  const [compounding, setCompounding] = useState<Compounding>("monthly");
  const [tax, setTax] = useState<SavingsBookTaxProfileKey>(defaultTax);
  const [openDate, setOpenDate] = useState<string>(today);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };

  const preview = useMemo(() => {
    const principal = money.read(amount);
    const parsed = parseRatePercentInput(rate);
    if (!principal || principal <= 0 || !parsed.ok || !isLocalDate(openDate)) return null;
    return savingsBookProjections(
      { principal, ratePpm: parsed.value, compounding, taxProfile: tax, openDate },
      openDate,
      [12, 36, 60],
    );
  }, [money, amount, rate, compounding, tax, openDate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if (!name.trim()) v.name = ["Đặt tên cho sổ."];
    const amountError = money.error(amount, { required: true });
    const principal = money.read(amount) ?? 0;
    if (amountError) v.amount = [amountError];
    else if (principal > available) v.amount = [`Tối đa ${money.format(Math.max(0, available))}.`];
    if (!parseRatePercentInput(rate).ok) v.ratePercent = ["Nhập lãi suất năm, ví dụ 0,3."];
    if (!isLocalDate(openDate)) v.openDate = ["Chọn ngày mở sổ."];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const r = await form.run((key, submitMoney) =>
      submitMoney(action, {
        idempotencyKey: key,
        name: name.trim(),
        amount: principal,
        ratePercent: rate,
        compounding,
        taxProfile: tax,
        openDate: openDate as LocalDate,
        note: note.trim() || null,
      }),
    );
    if (r?.ok) {
      toast.success(`Đã mở sổ. Tổng tiết kiệm còn ${money.format(r.data.available)}.`);
      onOpenChange(false);
      router.refresh();
    } else focusFirstInvalid(ref.current);
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title="Mở sổ tiết kiệm"
      description={`Trích từ Tổng tiết kiệm đang có ${money.format(available)}.`}
      testId="savings-book-form"
    >
      <form ref={ref} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Tên sổ" error={firstError(all, "name")}>
          {(p) => (
            <Input
              {...p}
              value={name}
              maxLength={40}
              placeholder="Ví dụ: Sổ 1 năm SMBC"
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={money.label("Trích bao nhiêu")}
          hint={`Tối đa ${money.format(Math.max(0, available))}.`}
          error={firstError(all, "amount")}
        >
          {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
        </Field>
        <Field
          label="Lãi suất năm (%)"
          hint="Ví dụ 0,3 cho 0,3 %/năm."
          error={firstError(all, "ratePercent")}
        >
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              className="num"
              value={rate}
              placeholder="0,3"
              onChange={(e) => setRate(e.target.value)}
            />
          )}
        </Field>
        <Field label="Cách nhập lãi" error={firstError(all, "compounding")}>
          {(p) => (
            <NativeSelect
              {...p}
              value={compounding}
              onChange={(e) => setCompounding(e.target.value as Compounding)}
            >
              {SAVINGS_BOOK_COMPOUNDINGS.map((c) => (
                <option key={c} value={c}>
                  {SAVINGS_BOOK_COMPOUNDING_LABELS[c]}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Thuế lãi</span>
          <ChipGroup
            label="Thuế lãi"
            value={tax}
            onChange={setTax}
            options={[
              { value: "japan", label: SAVINGS_BOOK_TAX_LABELS.japan },
              { value: "exempt", label: SAVINGS_BOOK_TAX_LABELS.exempt },
            ]}
          />
        </div>
        <Field label="Ngày mở sổ" error={firstError(all, "openDate")}>
          {(p) => <DateInput {...p} className="num" value={openDate} onValueChange={setOpenDate} />}
        </Field>
        <Field label="Ghi chú (không bắt buộc)" error={firstError(all, "note")}>
          {(p) => (
            <Input {...p} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          )}
        </Field>
        {preview ? (
          <div className="rounded-lg bg-muted p-3 text-sm" aria-live="polite">
            <div className="mb-1 font-medium">Nhận được sau (lãi nhập gốc, sau thuế)</div>
            <ul className="flex flex-col gap-0.5">
              {preview.map((p) => (
                <li key={p.months} className="flex justify-between gap-3">
                  <span>{horizonLabel(p.months)}</span>
                  <span className="num font-semibold">{money.format(p.value)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <Notice tone="info">
          Sổ chỉ trích trong app: số dư tài khoản không đổi. Lãi được cộng vào gốc trong sổ.
        </Notice>
        <FormError message={form.formError} />
        <div className="sticky bottom-0 flex gap-2 border-t border-border bg-popover pt-3">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Hủy
          </Button>
          <Button type="submit" disabled={form.pending} className="flex-1 sm:ml-auto sm:flex-none">
            {form.pending ? "Đang lưu…" : "Mở sổ"}
          </Button>
        </div>
      </form>
    </SidePanel>
  );
}

function AdjustPanel({
  open,
  onOpenChange,
  available,
  today,
  action,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  available: number;
  today: LocalDate;
  action: SavingsPoolActions["adjustSavings"];
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState<string>(today);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    const amountError = money.error(amount, { required: true });
    const value = money.read(amount) ?? 0;
    if (amountError) v.amount = [amountError];
    else if (direction === "out" && value > available)
      v.amount = [`Tối đa ${money.format(Math.max(0, available))}.`];
    if (!isLocalDate(date)) v.date = ["Chọn ngày."];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const r = await form.run((key, submitMoney) =>
      submitMoney(action, {
        idempotencyKey: key,
        amount: direction === "in" ? value : -value,
        date: date as LocalDate,
        note: note.trim() || null,
      }),
    );
    if (r?.ok) {
      toast.success(`Tổng tiết kiệm giờ là ${money.format(r.data.available)}.`);
      onOpenChange(false);
      router.refresh();
    } else focusFirstInvalid(ref.current);
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title="Thêm / rút tiền tiết kiệm"
      description="Ví dụ: thêm số tiết kiệm có sẵn trước khi dùng app, hoặc lấy ra để chi."
      testId="savings-adjust-form"
    >
      <form ref={ref} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <ChipGroup
          label="Thêm hay rút"
          value={direction}
          onChange={setDirection}
          options={[
            { value: "in", label: "Thêm vào" },
            { value: "out", label: "Lấy ra" },
          ]}
        />
        <Field
          label={money.label("Số tiền")}
          hint={direction === "out" ? `Tối đa ${money.format(Math.max(0, available))}.` : undefined}
          error={firstError(all, "amount")}
        >
          {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
        </Field>
        <Field label="Ngày" error={firstError(all, "date")}>
          {(p) => <DateInput {...p} className="num" value={date} onValueChange={setDate} />}
        </Field>
        <Field label="Ghi chú (không bắt buộc)" error={firstError(all, "note")}>
          {(p) => (
            <Input {...p} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          )}
        </Field>
        <FormError message={form.formError} />
        <div className="sticky bottom-0 flex gap-2 border-t border-border bg-popover pt-3">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Hủy
          </Button>
          <Button type="submit" disabled={form.pending} className="flex-1 sm:ml-auto sm:flex-none">
            {form.pending ? "Đang lưu…" : "Lưu"}
          </Button>
        </div>
      </form>
    </SidePanel>
  );
}

function CloseBookDialog({
  book,
  today,
  onOpenChange,
  action,
}: {
  book: SavingsBookVM;
  today: LocalDate;
  onOpenChange: (o: boolean) => void;
  action: SavingsPoolActions["closeSavingsBook"];
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const [date, setDate] = useState<string>(today);
  const payout =
    isLocalDate(date) && date >= book.openDate ? savingsBookValue(book, date).value : null;
  const confirm = async () => {
    if (!isLocalDate(date) || date < book.openDate) return;
    const r = await form.run((_key, submitMoney) =>
      submitMoney(action, { id: book.id, closeDate: date as LocalDate }),
    );
    if (r?.ok) {
      toast.success(`Đã rút sổ, ${money.format(r.data.book.payout ?? 0)} về Tổng tiết kiệm.`);
      onOpenChange(false);
      router.refresh();
    }
  };
  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title={`Rút sổ "${book.name}"?`}
      confirmLabel="Rút sổ"
      pendingLabel="Đang rút…"
      pending={form.pending}
      onConfirm={confirm}
      error={form.formError}
    >
      <div className="flex flex-col gap-3 text-sm">
        <Field label="Ngày rút">
          {(p) => <DateInput {...p} className="num" value={date} onValueChange={setDate} />}
        </Field>
        <p>
          {payout !== null ? (
            <>
              Nhận về Tổng tiết kiệm{" "}
              <span className="num font-semibold">{money.format(payout)}</span> (gốc{" "}
              {money.format(book.principal)} + lãi sau thuế {money.format(payout - book.principal)}
              ).
            </>
          ) : (
            "Ngày rút phải từ ngày mở sổ trở đi."
          )}
        </p>
      </div>
    </ConfirmDialog>
  );
}

function DeleteBookDialog({
  book,
  onOpenChange,
  action,
}: {
  book: SavingsBookVM;
  onOpenChange: (o: boolean) => void;
  action: SavingsPoolActions["deleteSavingsBook"];
}) {
  const money = useMoney();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    setPending(true);
    const r = await action({ id: book.id });
    setPending(false);
    if (r.ok) {
      toast.success(`Đã xóa sổ, ${money.format(book.principal)} về Tổng tiết kiệm.`);
      onOpenChange(false);
      router.refresh();
    } else setError(r.error.message);
  };
  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title={`Xóa sổ "${book.name}"?`}
      confirmLabel="Xóa sổ"
      pendingLabel="Đang xóa…"
      pending={pending}
      destructive
      onConfirm={confirm}
      error={error}
    >
      <p className="text-sm">
        Dùng khi nhập nhầm: sổ biến mất như chưa từng mở, gốc {money.format(book.principal)} về Tổng
        tiết kiệm, không tính lãi. Muốn nhận cả lãi thì chọn Rút sổ.
      </p>
    </ConfirmDialog>
  );
}
