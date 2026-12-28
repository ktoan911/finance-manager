"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { AccountRef, Result } from "@/contracts";
import type {
  ArchiveLoanInput,
  CreateLoanInput,
  DeleteLoanInput,
  RestoreLoanInput,
  WriteOffLoanInput,
  LoanCounterpartyKind,
  LoanDirection,
  LoanResult,
  LoanVM,
  RecordLoanPaymentInput,
  SettleLoanInput,
  UpdateLoanInput,
} from "@/contracts/loans";
import type { PersonRef } from "@/contracts/wave3";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { ChipGroup, SidePanel } from "@/components/cashflow/w2-ui";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { Notice } from "@/components/states/notice";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";

export interface LoanActions {
  createLoan: (i: CreateLoanInput) => Promise<Result<LoanResult>>;
  updateLoan: (i: UpdateLoanInput) => Promise<Result<LoanResult>>;
  recordLoanPayment: (i: RecordLoanPaymentInput) => Promise<Result<LoanResult>>;
  settleLoan: (i: SettleLoanInput) => Promise<Result<LoanResult>>;
  archiveLoan: (i: ArchiveLoanInput) => Promise<Result<LoanResult>>;
  writeOffLoan: (i: WriteOffLoanInput) => Promise<Result<LoanResult>>;
  deleteLoan: (i: DeleteLoanInput) => Promise<Result<LoanResult>>;
  restoreLoan: (i: RestoreLoanInput) => Promise<Result<LoanResult>>;
}

type Schedule = "none" | "single" | "installment";
const NEW_PERSON = "__new__";
/** Lựa chọn "được trả ngoài app" trong ô tài khoản nhận (D62). */
const OUTSIDE = "__outside__";

function FormFooter({
  pending,
  label,
  onCancel,
}: {
  pending: boolean;
  label: string;
  onCancel: () => void;
}) {
  return (
    <div className="sticky bottom-0 flex gap-2 border-t border-border bg-popover pt-3">
      <Button type="button" variant="outline" className="hidden sm:inline-flex" onClick={onCancel}>
        Hủy
      </Button>
      <Button type="submit" disabled={pending} className="flex-1 sm:ml-auto sm:flex-none">
        {pending ? "Đang lưu…" : label}
      </Button>
    </div>
  );
}

/**
 * D62: hỏi nguồn tiền khi thêm người nợ. Từ app = chuyển khỏi tài khoản nên Tiết kiệm tự do giảm;
 * ngoài app = chỉ ghi số họ nợ, không trừ gì.
 */
function LoanSourceDialog({
  open,
  onOpenChange,
  amount,
  accountName,
  savingsAvailable,
  onPick,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  amount: number;
  accountName: string;
  savingsAvailable: number;
  onPick: (outside: boolean) => void;
}) {
  const money = useMoney();
  const choice =
    "h-auto min-h-11 w-full flex-col items-start gap-1 whitespace-normal px-4 py-3 text-left";
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Tiền cho vay lấy từ đâu?</AlertDialogTitle>
          <AlertDialogDescription>
            Khoản cho vay <span className="num font-semibold">{money.format(amount)}</span>.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex flex-col gap-2">
          <Button type="button" variant="outline" className={choice} onClick={() => onPick(false)}>
            <span className="font-semibold">Rút từ Tiết kiệm tự do</span>
            <span className="text-sm font-normal text-muted-foreground">
              Trừ vào {accountName}. Tiết kiệm tự do đang có {money.format(savingsAvailable)}.
            </span>
          </Button>
          <Button type="button" variant="outline" className={choice} onClick={() => onPick(true)}>
            <span className="font-semibold">Tiền ngoài app</span>
            <span className="text-sm font-normal text-muted-foreground">
              Chỉ ghi số họ nợ, không trừ gì trong app.
            </span>
          </Button>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Quay lại</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Tạo khoản (cho vay / đang nợ) hoặc sửa thông tin một khoản (không sửa số tiền). */
/**
 * Điền sẵn từ thẻ "Mở form" của trợ lý (`/vay-no?ai=1&form=loan…`, hook `useAiPrefill`). Chỉ là
 * giá trị ban đầu: người dùng vẫn xem và bấm Lưu.
 */
export interface LoanPrefill {
  person?: string;
  org?: boolean;
  label?: string;
  amount?: number;
  date?: string;
  accountId?: string;
  dueDate?: string;
  opening?: boolean;
  interest?: number;
  note?: string;
}

const isDate = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

export function LoanFormPanel({
  open,
  onOpenChange,
  loan,
  initialDirection = "lent",
  accounts,
  people,
  today,
  savingsAvailable,
  actions,
  prefill,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  loan: LoanVM | null;
  initialDirection?: LoanDirection;
  accounts: AccountRef[];
  people: PersonRef[];
  today: LocalDate;
  /** Tiết kiệm tự do hôm nay, hiện trong bước hỏi nguồn tiền. */
  savingsAvailable: number;
  actions: Pick<LoanActions, "createLoan" | "updateLoan">;
  /** Chỉ dùng khi tạo mới (`loan = null`). */
  prefill?: LoanPrefill;
}) {
  const fill = loan ? undefined : prefill;
  const fillPerson = fill?.person?.trim()
    ? people.find(
        (p) =>
          p.name.normalize("NFKC").toLowerCase() ===
          fill.person!.normalize("NFKC").trim().toLowerCase(),
      )
    : undefined;
  const fillAccount = accounts.find((a) => a.id === fill?.accountId)?.id;
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const [direction, setDirection] = useState<LoanDirection>(loan?.direction ?? initialDirection);
  const [kind, setKind] = useState<LoanCounterpartyKind>(
    loan?.counterparty.kind ?? (fill?.org ? "organization" : "person"),
  );
  const [personId, setPersonId] = useState<string>(
    loan?.counterparty.person?.id ??
      (fill?.person?.trim() ? (fillPerson?.id ?? NEW_PERSON) : (people[0]?.id ?? NEW_PERSON)),
  );
  const [name, setName] = useState(
    loan?.counterparty.kind === "organization"
      ? loan.counterparty.name
      : fill?.person && !fillPerson
        ? fill.person.trim()
        : "",
  );
  const [label, setLabel] = useState(loan?.label ?? fill?.label ?? "");
  const [amount, setAmount] = useState(fill?.amount ? String(fill.amount) : "");
  const [startDate, setStartDate] = useState<string>(
    loan?.startDate ?? (isDate(fill?.date) ? fill.date : today),
  );
  const [accountId, setAccountId] = useState(
    loan?.account.id ?? fillAccount ?? accounts[0]?.id ?? "",
  );
  const [existing, setExisting] = useState(fill?.opening === true);
  const [askSource, setAskSource] = useState(false);
  const [schedule, setSchedule] = useState<Schedule>(
    loan?.installment ? "installment" : loan?.dueDate || isDate(fill?.dueDate) ? "single" : "none",
  );
  const [dueDate, setDueDate] = useState<string>(
    loan?.dueDate ?? (isDate(fill?.dueDate) ? fill.dueDate : ""),
  );
  const [instAmount, setInstAmount] = useState(
    loan?.installment ? String(loan.installment.amount) : "",
  );
  const [instFirst, setInstFirst] = useState<string>(loan?.installment?.firstDueDate ?? "");
  const [instInterval, setInstInterval] = useState(String(loan?.installment?.intervalMonths ?? 1));
  const [note, setNote] = useState(loan?.note ?? fill?.note ?? "");
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };
  const lent = direction === "lent";

  const usePersonName = kind === "person" && personId === NEW_PERSON;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if ((kind === "organization" || usePersonName) && !name.trim())
      v.counterpartyName = [kind === "organization" ? "Nhập tên tổ chức." : "Nhập tên người."];
    if (!loan) {
      const amountError = money.error(amount, { required: true });
      if (amountError) v.amount = [amountError];
      if (!isLocalDate(startDate)) v.startDate = ["Chọn ngày bắt đầu."];
    }
    if (!accountId) v.accountId = ["Chọn tài khoản."];
    if (schedule === "single" && !isLocalDate(dueDate)) v.dueDate = ["Chọn hạn trả."];
    if (schedule === "single" && isLocalDate(dueDate) && dueDate < startDate)
      v.dueDate = ["Hạn trả phải từ ngày bắt đầu trở đi."];
    if (schedule === "installment") {
      const err = money.error(instAmount, { required: true });
      if (err) v["installment.amount"] = [err];
      if (!isLocalDate(instFirst)) v["installment.firstDueDate"] = ["Chọn ngày trả kỳ đầu."];
      else if (instFirst < startDate)
        v["installment.firstDueDate"] = ["Kỳ đầu phải từ ngày bắt đầu trở đi."];
    }
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    if (!loan && lent) return setAskSource(true);
    await save(!existing);
  };

  const save = async (recordDisbursement: boolean) => {
    const counterparty =
      kind === "organization"
        ? { counterpartyKind: kind, personId: null, counterpartyName: name.trim() }
        : usePersonName
          ? { counterpartyKind: kind, personId: null, counterpartyName: name.trim() }
          : { counterpartyKind: kind, personId, counterpartyName: null };
    const installment =
      schedule === "installment"
        ? {
            amount: money.read(instAmount) ?? 0,
            firstDueDate: instFirst as LocalDate,
            intervalMonths: Number(instInterval),
          }
        : null;
    const r = await form.run((key, submitMoney) =>
      loan
        ? submitMoney(actions.updateLoan, {
            id: loan.id,
            expectedUpdatedAt: loan.updatedAt,
            ...counterparty,
            ...(label.trim() ? { label: label.trim() } : {}),
            accountId,
            dueDate: schedule === "single" ? (dueDate as LocalDate) : null,
            installment,
            note: note.trim() || null,
          })
        : submitMoney(actions.createLoan, {
            idempotencyKey: key,
            direction,
            ...counterparty,
            label: label.trim() || null,
            amount: money.read(amount) ?? 0,
            startDate: startDate as LocalDate,
            accountId,
            recordDisbursement,
            dueDate: schedule === "single" ? (dueDate as LocalDate) : null,
            installment,
            note: note.trim() || null,
          }),
    );
    if (r?.ok) {
      toast.success(
        loan ? "Đã cập nhật khoản." : lent ? "Đã ghi khoản cho vay." : "Đã ghi khoản nợ.",
      );
      onOpenChange(false);
      router.refresh();
    } else focusFirstInvalid(ref.current);
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title={loan ? "Sửa khoản" : lent ? "Thêm khoản cho vay" : "Thêm khoản đang nợ"}
      testId="loan-form"
    >
      <form ref={ref} noValidate onSubmit={submit} className="flex flex-col gap-4">
        {loan ? null : (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium" id="loan-direction-label">
              Loại khoản
            </span>
            <ChipGroup
              label="Loại khoản"
              value={direction}
              onChange={setDirection}
              options={[
                { value: "lent", label: "Tôi cho vay" },
                { value: "borrowed", label: "Tôi đang nợ" },
              ]}
            />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{lent ? "Người vay" : "Bên cho vay"}</span>
          <ChipGroup
            label={lent ? "Người vay là" : "Bên cho vay là"}
            value={kind}
            onChange={setKind}
            options={[
              { value: "person", label: "Người" },
              { value: "organization", label: "Tổ chức" },
            ]}
          />
        </div>
        {kind === "person" ? (
          <Field label="Người" error={firstError(all, "personId")}>
            {(p) => (
              <NativeSelect {...p} value={personId} onChange={(e) => setPersonId(e.target.value)}>
                {people.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
                <option value={NEW_PERSON}>+ Người mới…</option>
              </NativeSelect>
            )}
          </Field>
        ) : null}
        {kind === "organization" || personId === NEW_PERSON ? (
          <Field
            label={kind === "organization" ? "Tên tổ chức" : "Tên người mới"}
            hint={kind === "person" ? "Người mới được thêm vào trang Người." : undefined}
            error={firstError(all, "counterpartyName")}
          >
            {(p) => (
              <Input
                {...p}
                value={name}
                maxLength={40}
                placeholder={kind === "organization" ? "Ví dụ: Ngân hàng Mizuho" : "Ví dụ: An"}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
        ) : null}
        <Field
          label="Tên khoản (không bắt buộc)"
          hint={loan ? undefined : `Bỏ trống: "${lent ? "Cho vay" : "Nợ"} · tên bên kia".`}
          error={firstError(all, "label")}
        >
          {(p) => (
            <Input {...p} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />
          )}
        </Field>
        {loan ? null : (
          <>
            <Field label={money.label("Số tiền")} error={firstError(all, "amount")}>
              {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
            </Field>
            <Field label="Ngày bắt đầu" error={firstError(all, "startDate")}>
              {(p) => (
                <DateInput {...p} className="num" value={startDate} onValueChange={setStartDate} />
              )}
            </Field>
          </>
        )}
        <Field
          label={lent ? "Tài khoản đưa tiền và nhận trả" : "Tài khoản nhận tiền và trả nợ"}
          hint={
            lent && !loan
              ? "Bấm Lưu sẽ hỏi tiền lấy từ đâu. Nếu là tiền ngoài app thì không trừ tài khoản này."
              : "Dùng làm mặc định khi ghi trả và khi dự báo dòng tiền."
          }
          error={firstError(all, "accountId")}
        >
          {(p) => (
            <NativeSelect {...p} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        {loan || lent ? null : (
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <Checkbox
              checked={existing}
              onCheckedChange={(c) => setExisting(c === true)}
              className="mt-0.5"
            />
            <span>
              Khoản có từ trước (tiền đã nhận trước khi dùng app)
              <span className="block type-caption font-medium text-muted-foreground">
                Không ghi giao dịch, số dư tài khoản giữ nguyên.
              </span>
            </span>
          </label>
        )}
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Cách trả</span>
          <ChipGroup
            label="Cách trả"
            value={schedule}
            onChange={setSchedule}
            options={[
              { value: "none", label: "Không có" },
              { value: "single", label: "Một ngày" },
              { value: "installment", label: "Trả góp" },
            ]}
          />
        </div>
        {schedule === "single" ? (
          <Field label="Hạn trả" error={firstError(all, "dueDate")}>
            {(p) => <DateInput {...p} className="num" value={dueDate} onValueChange={setDueDate} />}
          </Field>
        ) : null}
        {schedule === "installment" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={money.label("Mỗi kỳ trả")} error={firstError(all, "installment.amount")}>
              {(p) => <MoneyInput {...p} value={instAmount} onValueChange={setInstAmount} />}
            </Field>
            <Field label="Trả kỳ đầu ngày" error={firstError(all, "installment.firstDueDate")}>
              {(p) => (
                <DateInput {...p} className="num" value={instFirst} onValueChange={setInstFirst} />
              )}
            </Field>
            <Field label="Mỗi" className="sm:col-span-2">
              {(p) => (
                <NativeSelect
                  {...p}
                  value={instInterval}
                  onChange={(e) => setInstInterval(e.target.value)}
                >
                  {[1, 2, 3, 6, 12].map((m) => (
                    <option key={m} value={m}>
                      {m} tháng
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          </div>
        ) : null}
        <Field label="Ghi chú (không bắt buộc)" error={firstError(all, "note")}>
          {(p) => (
            <Textarea
              {...p}
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
        <Notice tone="info">
          Đưa hoặc nhận tiền vay, trả nợ là chuyển nội bộ: không tính là chi tiêu hay thu nhập,
          không trừ ngân sách.
        </Notice>
        <FormError message={form.formError} />
        <FormFooter
          pending={form.pending}
          label={loan ? "Lưu thay đổi" : "Lưu khoản"}
          onCancel={() => onOpenChange(false)}
        />
      </form>
      <LoanSourceDialog
        open={askSource}
        onOpenChange={setAskSource}
        amount={money.read(amount) ?? 0}
        accountName={accounts.find((a) => a.id === accountId)?.name ?? ""}
        savingsAvailable={savingsAvailable}
        onPick={(outside) => {
          setAskSource(false);
          void save(!outside);
        }}
      />
    </SidePanel>
  );
}

/** Ghi trả một phần hoặc tất toán (kèm lãi tùy chọn). */
export function LoanPaymentPanel({
  open,
  onOpenChange,
  loan,
  mode,
  accounts,
  today,
  actions,
  prefill,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  loan: LoanVM;
  mode: "partial" | "settle";
  accounts: AccountRef[];
  today: LocalDate;
  actions: Pick<LoanActions, "recordLoanPayment" | "settleLoan">;
  prefill?: LoanPrefill;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const suggested = loan.nextDue
    ? Math.min(loan.nextDue.amount, loan.outstanding)
    : loan.outstanding;
  const [amount, setAmount] = useState(
    mode === "partial" ? String(prefill?.amount ?? suggested) : "",
  );
  const [date, setDate] = useState<string>(isDate(prefill?.date) ? prefill.date : today);
  const accountOptions = accounts.some((a) => a.id === loan.account.id)
    ? accounts
    : [loan.account, ...accounts];
  const [accountId, setAccountId] = useState(
    accountOptions.find((a) => a.id === prefill?.accountId)?.id ??
      (loan.outsideMoney ? OUTSIDE : loan.account.id),
  );
  const outside = accountId === OUTSIDE;
  const [interest, setInterest] = useState(prefill?.interest ? String(prefill.interest) : "");
  const [note, setNote] = useState(prefill?.note ?? "");
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };
  const lent = loan.direction === "lent";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if (mode === "partial") {
      const err = money.error(amount, { required: true });
      if (err) v.amount = [err];
      else if ((money.read(amount) ?? 0) > loan.outstanding)
        v.amount = [`Không vượt số còn lại ${money.format(loan.outstanding)}.`];
    }
    if (!outside && interest.trim()) {
      const err = money.error(interest, { required: true });
      if (err) v["interest.amount"] = [err];
    }
    if (!isLocalDate(date)) v.date = ["Chọn ngày."];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const common = {
      loanId: loan.id,
      date: date as LocalDate,
      ...(outside ? { outside: true } : { accountId }),
      interest: !outside && interest.trim() ? { amount: money.read(interest) ?? 0 } : null,
      note: note.trim() || null,
    };
    const r = await form.run((key, submitMoney) =>
      mode === "settle"
        ? submitMoney(actions.settleLoan, { idempotencyKey: key, ...common })
        : submitMoney(actions.recordLoanPayment, {
            idempotencyKey: key,
            amount: money.read(amount) ?? 0,
            ...common,
          }),
    );
    if (r?.ok) {
      toast.success(
        r.data.loan.status === "settled"
          ? "Đã tất toán khoản này."
          : `Đã ghi trả. Còn ${money.format(r.data.loan.outstanding)}.`,
      );
      onOpenChange(false);
      router.refresh();
    } else focusFirstInvalid(ref.current);
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title={mode === "settle" ? "Tất toán" : lent ? "Ghi nhận được trả" : "Ghi trả nợ"}
      description={`${loan.label} · còn ${money.format(loan.outstanding)}`}
      testId="loan-payment-form"
    >
      <form ref={ref} noValidate onSubmit={submit} className="flex flex-col gap-4">
        {mode === "partial" ? (
          <Field
            label={money.label("Số tiền gốc")}
            hint={`Tối đa ${money.format(loan.outstanding)}.`}
            error={firstError(all, "amount")}
          >
            {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
          </Field>
        ) : (
          <p className="text-sm">
            Ghi {lent ? "nhận" : "trả"} đủ{" "}
            <span className="num font-semibold">{money.format(loan.outstanding)}</span>, khoản
            chuyển sang Đã tất toán.
          </p>
        )}
        <Field label="Ngày" error={firstError(all, "date")}>
          {(p) => <DateInput {...p} className="num" value={date} onValueChange={setDate} />}
        </Field>
        <Field
          label={lent ? "Nhận vào tài khoản" : "Trả từ tài khoản"}
          hint={
            outside
              ? "Chỉ giảm số họ còn nợ, không cộng vào tài khoản hay Tiết kiệm tự do."
              : loan.outsideMoney
                ? "Tiền vào tài khoản này nên Tiết kiệm tự do tăng."
                : undefined
          }
          error={firstError(all, "accountId")}
        >
          {(p) => (
            <NativeSelect {...p} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {loan.outsideMoney ? <option value={OUTSIDE}>Ngoài app (chỉ ghi)</option> : null}
              {accountOptions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        {outside ? null : (
          <Field
            label={money.label("Tiền lãi (không bắt buộc)")}
            hint={
              lent
                ? 'Ghi thành khoản thu riêng, danh mục "Lãi cho vay".'
                : 'Ghi thành khoản chi riêng, danh mục "Lãi vay".'
            }
            error={firstError(all, "interest.amount") ?? firstError(all, "interest.categoryId")}
          >
            {(p) => <MoneyInput {...p} value={interest} onValueChange={setInterest} />}
          </Field>
        )}
        <Field label="Ghi chú (không bắt buộc)" error={firstError(all, "note")}>
          {(p) => (
            <Textarea
              {...p}
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
        <FormError message={form.formError} />
        <FormFooter
          pending={form.pending}
          label={mode === "settle" ? "Tất toán" : "Ghi trả"}
          onCancel={() => onOpenChange(false)}
        />
      </form>
    </SidePanel>
  );
}

/**
 * Xác nhận xóa nợ phần còn lại (D27). Cho vay: ghi khoản lỗ "Nợ khó đòi"; đang nợ: ghi khoản thu
 * "Được miễn nợ". Không có tiền thật ra vào tài khoản.
 */
export function LoanWriteOffDialog({
  open,
  onOpenChange,
  loan,
  today,
  actions,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  loan: LoanVM;
  today: LocalDate;
  actions: Pick<LoanActions, "writeOffLoan">;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const lent = loan.direction === "lent";
  const confirm = async () => {
    const r = await form.run((key, submitMoney) =>
      submitMoney(actions.writeOffLoan, { idempotencyKey: key, loanId: loan.id, date: today }),
    );
    if (r?.ok) {
      toast.success(lent ? "Đã xóa nợ khó đòi." : "Đã ghi được miễn nợ.");
      onOpenChange(false);
      router.refresh();
    }
  };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={lent ? "Xóa nợ khó đòi?" : "Ghi được miễn nợ?"}
      confirmLabel={lent ? "Xóa nợ" : "Ghi được miễn"}
      pendingLabel="Đang ghi…"
      pending={form.pending}
      destructive={lent}
      onConfirm={confirm}
      error={form.formError}
    >
      <p>
        {loan.label}: còn{" "}
        <span className="num font-semibold">{money.format(loan.outstanding)}</span>.
      </p>
      <p>
        {lent
          ? 'Số này được ghi thành khoản chi "Nợ khó đòi" (khoản lỗ) và khoản cho vay về 0. Tiền trong tài khoản của bạn không đổi.'
          : 'Số này được ghi thành khoản thu "Được miễn nợ" và khoản nợ về 0. Tiền trong tài khoản của bạn không đổi.'}
      </p>
    </ConfirmDialog>
  );
}

/** Xác nhận xóa khoản nhập nhầm; xong có toast "Hoàn tác". */
export function LoanDeleteDialog({
  open,
  onOpenChange,
  loan,
  actions,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  loan: LoanVM;
  actions: Pick<LoanActions, "deleteLoan" | "restoreLoan">;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    setPending(true);
    setError(null);
    const r = await actions.deleteLoan({ id: loan.id });
    setPending(false);
    if (!r.ok) return setError(r.error.message);
    onOpenChange(false);
    router.refresh();
    toast.success(`Đã xóa khoản "${loan.label}".`, {
      action: {
        label: "Hoàn tác",
        onClick: async () => {
          const back = await actions.restoreLoan({ id: loan.id });
          if (back.ok) {
            toast.success("Đã khôi phục khoản.");
            router.refresh();
          } else toast.error(back.error.message);
        },
      },
    });
  };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Xóa khoản nhập nhầm?"
      confirmLabel="Xóa khoản"
      pendingLabel="Đang xóa…"
      pending={pending}
      destructive
      onConfirm={confirm}
      error={error}
    >
      <p>
        {loan.outsideMoney
          ? `${loan.label} sẽ bị xóa; số dư tài khoản không đổi.`
          : `${loan.label} và giao dịch ${loan.direction === "lent" ? "đưa tiền vay" : "nhận tiền vay"} sẽ bị xóa; số dư tài khoản trở lại như trước.`}{" "}
        Có thể hoàn tác ngay sau khi xóa.
      </p>
    </ConfirmDialog>
  );
}
