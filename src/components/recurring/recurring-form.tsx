"use client";

import { useMoney } from "@/components/providers/currency-provider";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { AccountRef, CategoryRef, Result } from "@/contracts";
import type {
  CreateRecurringRuleInput,
  EndRecurringRuleInput,
  ModifyOccurrenceInput,
  OccurrenceRefInput,
  PauseRecurringRuleInput,
  RecurrenceFrequencyData,
  RecurringOccurrenceVM,
  RecurringRuleResult,
  RecurringRuleVM,
  ResumeRecurringRuleInput,
  SeriesChangePreviewVM,
  UpdateRecurringSeriesInput,
  PreviewSeriesChangeInput,
  RecordOccurrenceInput,
  SetRecurringAutoRecordInput,
} from "@/contracts/wave2";
import { addDays, daysInMonth, isLocalDate, type LocalDate } from "@/domain/dates";
import { previewOccurrences, type RecurrenceFrequency } from "@/domain/planning";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { ChipGroup, SidePanel } from "@/components/cashflow/w2-ui";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { fmtDate } from "@/lib/ui/format";
import { ACCOUNT_TYPE_UI } from "@/lib/ui/labels";
import { cn } from "@/lib/utils";
import { FREQUENCY_OPTIONS, WEEKDAYS } from "./labels";

/** Tham số xem trước "Sửa cả chuỗi" (query `previewSeriesChange`, không ghi). */
export type SeriesPreviewRequest = PreviewSeriesChangeInput;

export interface RecurringActions {
  createRecurringRule: (i: CreateRecurringRuleInput) => Promise<Result<RecurringRuleResult>>;
  updateRecurringSeries: (i: UpdateRecurringSeriesInput) => Promise<Result<RecurringRuleResult>>;
  modifyOccurrence: (i: ModifyOccurrenceInput) => Promise<Result<RecurringRuleResult>>;
  skipOccurrence: (i: OccurrenceRefInput) => Promise<Result<RecurringRuleResult>>;
  restoreOccurrence: (i: OccurrenceRefInput) => Promise<Result<RecurringRuleResult>>;
  pauseRecurringRule: (i: PauseRecurringRuleInput) => Promise<Result<RecurringRuleResult>>;
  resumeRecurringRule: (i: ResumeRecurringRuleInput) => Promise<Result<RecurringRuleResult>>;
  endRecurringRule: (i: EndRecurringRuleInput) => Promise<Result<RecurringRuleResult>>;
  previewSeriesChange: (p: SeriesPreviewRequest) => Promise<Result<SeriesChangePreviewVM>>;
  /** D54 */
  setRecurringAutoRecord: (i: SetRecurringAutoRecordInput) => Promise<Result<RecurringRuleResult>>;
  recordRecurringOccurrence: (
    i: RecordOccurrenceInput,
  ) => Promise<Result<{ transactionId: string; amount: number }>>;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function domainFrequency(f: RecurrenceFrequencyData, payDay: number): RecurrenceFrequency {
  return f.kind === "payday" ? { kind: "monthly", dayOfMonth: payDay } : f;
}

/** Ngăn "Thêm lịch định kỳ" (wave2-spec §1) với xem trước ba lần đầu, ngày dịch và số lần trong tầm dự báo. */
export function RecurringRulePanel({
  open,
  onOpenChange,
  today,
  payDay,
  horizonEndExclusive,
  accounts,
  categories,
  createRecurringRule,
  prefill,
}: {
  /** UX #14: điền sẵn từ thẻ của trợ lý (kind, name, amount, accountId, categoryId, dayOfMonth). */
  prefill?: Record<string, string>;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  today: LocalDate;
  payDay: number;
  horizonEndExclusive: LocalDate;
  accounts: AccountRef[];
  categories: CategoryRef[];
  createRecurringRule: RecurringActions["createRecurringRule"];
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const formRef = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState<"bill" | "salary">(
    prefill?.kind === "salary" ? "salary" : "bill",
  );
  const [name, setName] = useState(prefill?.name ?? "");
  const [amount, setAmount] = useState(prefill?.amount ?? "");
  const [accountId, setAccountId] = useState(prefill?.accountId ?? "");
  const [categoryId, setCategoryId] = useState(prefill?.categoryId ?? "");
  const [freqKind, setFreqKind] = useState<RecurrenceFrequencyData["kind"]>("monthly");
  const [dayOfMonth, setDayOfMonth] = useState(
    prefill?.dayOfMonth ?? String(Number(today.slice(8, 10))),
  );
  const [weekday, setWeekday] = useState("1");
  const [month, setMonth] = useState(String(Number(today.slice(5, 7))));
  const [startDate, setStartDate] = useState<string>(today);
  const [hasEnd, setHasEnd] = useState(false);
  const [endDate, setEndDate] = useState("");
  const [autoConfirm, setAutoConfirm] = useState(false);
  const [autoRecord, setAutoRecord] = useState(true);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [dirty, setDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const all = { ...form.fieldErrors, ...errors };
  const isIncome = kind === "salary";
  const touch =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setDirty(true);
    };

  const frequency: RecurrenceFrequencyData | null = useMemo(() => {
    const d = Number(dayOfMonth);
    if (freqKind === "payday") return { kind: "payday" };
    if (freqKind === "weekly") return { kind: "weekly", weekday: Number(weekday) };
    if (!Number.isInteger(d) || d < 1 || d > 31) return null;
    if (freqKind === "yearly") {
      const m = Number(month);
      if (d > daysInMonth(2000, m)) return null;
      return { kind: "yearly", month: m, dayOfMonth: d };
    }
    return { kind: "monthly", dayOfMonth: d };
  }, [freqKind, dayOfMonth, weekday, month]);

  const preview = useMemo(() => {
    if (!frequency || !isLocalDate(startDate)) return null;
    if (hasEnd && (!isLocalDate(endDate) || endDate < startDate)) return null;
    try {
      const rule = {
        id: "draft",
        frequency: domainFrequency(frequency, payDay),
        startDate,
        endDate: hasEnd ? (endDate as LocalDate) : null,
        payload: null,
      };
      const first = previewOccurrences(rule, startDate < today ? today : startDate, 3);
      const inHorizon = previewOccurrences(rule, today, 400).filter(
        (o) => o.date < horizonEndExclusive,
      ).length;
      return { first, inHorizon };
    } catch {
      return null;
    }
  }, [frequency, startDate, hasEnd, endDate, payDay, today, horizonEndExclusive]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if (!name.trim()) v.name = ["Nhập tên lịch."];
    const m = money.error(amount);
    if (m) v.amount = [m];
    if (!accountId) v.accountId = ["Chọn tài khoản đang dùng."];
    if (!frequency) v["frequency.dayOfMonth"] = ["Chọn một ngày từ 1 đến 31."];
    if (!isLocalDate(startDate)) v.startDate = ["Chọn tần suất và ngày đến hạn."];
    if (hasEnd && (!DATE_RE.test(endDate) || endDate < startDate))
      v.endDate = ["Ngày kết thúc phải từ ngày bắt đầu trở đi."];
    if (!v.endDate && frequency && preview && preview.first.length === 0)
      v.endDate = [
        "Không có lần đến hạn nào theo các mốc đã chọn. Kiểm tra ngày bắt đầu và kết thúc.",
      ];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(formRef.current);
    const r = await form.run((key, submitMoney) =>
      submitMoney(createRecurringRule, {
        idempotencyKey: key,
        kind,
        name: name.trim(),
        amount: money.read(amount) ?? 0,
        accountId,
        categoryId: categoryId || null,
        frequency: frequency!,
        startDate: startDate as LocalDate,
        endDate: hasEnd ? (endDate as LocalDate) : null,
        autoConfirm: isIncome ? autoConfirm : false,
        autoRecord,
      }),
    );
    if (r?.ok) {
      toast.success("Đã lưu lịch.");
      setDirty(false);
      onOpenChange(false);
      router.refresh();
    } else focusFirstInvalid(formRef.current);
  };

  const cats = categories.filter(
    (c) => !c.archived && c.kind === (isIncome ? "income" : "expense"),
  );
  const firstClamped = preview?.first.find((o) => o.clamped);

  return (
    <>
      <SidePanel
        open={open}
        onOpenChange={onOpenChange}
        title="Thêm khoản định kỳ"
        testId="recurring-form"
        guardClose={() => {
          if (dirty) setConfirmDiscard(true);
          return dirty;
        }}
      >
        <form ref={formRef} noValidate onSubmit={submit} className="flex flex-col gap-4">
          <ChipGroup
            label="Loại lịch"
            value={kind}
            onChange={(k) => {
              touch(setKind)(k);
              setCategoryId("");
              if (k === "salary") setFreqKind("payday");
            }}
            options={[
              { value: "bill", label: "Hóa đơn" },
              { value: "salary", label: "Lương thực nhận" },
            ]}
          />
          <Field label="Tên lịch" error={firstError(all, "name")}>
            {(p) => (
              <Input
                {...p}
                value={name}
                maxLength={80}
                placeholder="Ví dụ: Tiền nhà"
                onChange={(e) => touch(setName)(e.target.value)}
              />
            )}
          </Field>
          <Field
            label={money.label(isIncome ? "Lương thực nhận" : "Số tiền")}
            hint={isIncome ? "Nhập số tiền về tài khoản sau các khoản khấu trừ." : undefined}
            error={firstError(all, "amount")}
          >
            {(p) => <MoneyInput {...p} value={amount} onValueChange={touch(setAmount)} />}
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tài khoản" error={firstError(all, "accountId")}>
              {(p) => (
                <NativeSelect
                  {...p}
                  value={accountId}
                  onChange={(e) => touch(setAccountId)(e.target.value)}
                >
                  <option value="">Chọn tài khoản</option>
                  {accounts
                    .filter((a) => !a.archived && a.type !== "credit_card")
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} · {ACCOUNT_TYPE_UI[a.type].label}
                      </option>
                    ))}
                </NativeSelect>
              )}
            </Field>
            <Field label="Danh mục (không bắt buộc)">
              {(p) => (
                <NativeSelect
                  {...p}
                  value={categoryId}
                  onChange={(e) => touch(setCategoryId)(e.target.value)}
                >
                  <option value="">Không chọn</option>
                  {cats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Lặp lại">
              {(p) => (
                <NativeSelect
                  {...p}
                  value={freqKind}
                  onChange={(e) =>
                    touch(setFreqKind)(e.target.value as RecurrenceFrequencyData["kind"])
                  }
                >
                  {FREQUENCY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            {freqKind === "weekly" ? (
              <Field label="Thứ trong tuần">
                {(p) => (
                  <NativeSelect
                    {...p}
                    value={weekday}
                    onChange={(e) => touch(setWeekday)(e.target.value)}
                  >
                    {WEEKDAYS.map((w) => (
                      <option key={w.value} value={w.value}>
                        {w.label}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
            ) : freqKind === "payday" ? (
              <p className="self-end pb-2 text-sm text-muted-foreground">
                Theo ngày nhận lương trong Cài đặt (ngày {payDay}).
              </p>
            ) : (
              <div className={cn("grid gap-3", freqKind === "yearly" && "grid-cols-2")}>
                {freqKind === "yearly" ? (
                  <Field label="Tháng">
                    {(p) => (
                      <NativeSelect
                        {...p}
                        value={month}
                        onChange={(e) => touch(setMonth)(e.target.value)}
                      >
                        {Array.from({ length: 12 }, (_, i) => (
                          <option key={i + 1} value={i + 1}>
                            Tháng {i + 1}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </Field>
                ) : null}
                <Field
                  label={freqKind === "yearly" ? "Ngày" : "Ngày trong tháng"}
                  error={firstError(all, "frequency.dayOfMonth")}
                >
                  {(p) => (
                    <Input
                      {...p}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={31}
                      className="num"
                      value={dayOfMonth}
                      onChange={(e) => touch(setDayOfMonth)(e.target.value)}
                    />
                  )}
                </Field>
              </div>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Bắt đầu" error={firstError(all, "startDate")}>
              {(p) => (
                <DateInput
                  {...p}
                  className="num"
                  value={startDate}
                  onValueChange={touch(setStartDate)}
                />
              )}
            </Field>
            <Field label="Kết thúc" error={hasEnd ? undefined : firstError(all, "endDate")}>
              {(p) => (
                <NativeSelect
                  {...p}
                  value={hasEnd ? "date" : "none"}
                  onChange={(e) => touch(setHasEnd)(e.target.value === "date")}
                >
                  <option value="none">Không có ngày kết thúc</option>
                  <option value="date">Ngày kết thúc</option>
                </NativeSelect>
              )}
            </Field>
          </div>
          {hasEnd ? (
            <Field
              label="Ngày kết thúc"
              hint="Bao gồm ngày này."
              error={firstError(all, "endDate")}
            >
              {(p) => (
                <DateInput
                  {...p}
                  className="num"
                  value={endDate}
                  onValueChange={touch(setEndDate)}
                />
              )}
            </Field>
          ) : null}
          {isIncome ? (
            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-input bg-card p-3">
              <input
                type="checkbox"
                checked={autoConfirm}
                onChange={(e) => touch(setAutoConfirm)(e.target.checked)}
                className="mt-1 size-4 accent-[var(--primary)]"
              />
              <span className="text-sm">
                <span className="block font-medium">Tự xác nhận số tiền theo lịch</span>
                <span className="text-muted-foreground">
                  Tắt thì dùng Xác nhận lương theo từng lần. Khoản thu chưa xác nhận sẽ xuất hiện
                  trong Kế hoạch. Sau khi xác nhận, khoản này được cộng vào dự báo.
                </span>
              </span>
            </label>
          ) : (
            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-input bg-card p-3">
              <input
                type="checkbox"
                checked={autoRecord && categoryId !== ""}
                disabled={categoryId === ""}
                onChange={(e) => touch(setAutoRecord)(e.target.checked)}
                className="mt-1 size-4 accent-[var(--primary)]"
              />
              <span className="text-sm">
                <span className="block font-medium">Tự ghi khi đến hạn</span>
                <span className="text-muted-foreground">
                  {categoryId === ""
                    ? "Chọn danh mục để app tự ghi khoản này vào Giao dịch và trừ Ngân sách."
                    : "Đến ngày, app tự ghi vào Giao dịch và trừ Ngân sách. Tắt nếu số tiền mỗi tháng một khác."}
                </span>
              </span>
            </label>
          )}

          <section
            aria-label="Xem trước"
            aria-live="polite"
            className="rounded-lg border border-border bg-muted/40 p-3 text-sm"
            data-testid="recurring-preview"
          >
            <h3 className="font-semibold">Xem trước · Ba lần đầu</h3>
            {preview && preview.first.length > 0 ? (
              <>
                <p className="num mt-1">
                  Các ngày đến hạn: {preview.first.map((o) => fmtDate(o.date, today)).join(", ")}.
                </p>
                {firstClamped ? (
                  <p className="num mt-1 text-muted-foreground">
                    Tháng này kết thúc ngày {fmtDate(firstClamped.date, today)}, khoản được đặt vào
                    ngày đó.
                  </p>
                ) : null}
                <p className="num mt-1 text-muted-foreground">
                  {preview.inHorizon} lần trong phạm vi dự báo.
                </p>
              </>
            ) : (
              <p className="mt-1 text-muted-foreground">
                Chọn tần suất và ngày đến hạn để xem các lần đầu.
              </p>
            )}
          </section>
          <FormError message={form.formError} />
          <div className="sticky bottom-0 flex gap-2 border-t border-border bg-popover pt-3">
            <Button
              type="button"
              variant="outline"
              className="hidden sm:inline-flex"
              onClick={() => (dirty ? setConfirmDiscard(true) : onOpenChange(false))}
            >
              Hủy
            </Button>
            <Button
              type="submit"
              disabled={form.pending}
              className="flex-1 sm:ml-auto sm:flex-none"
            >
              {form.pending ? "Đang lưu…" : "Lưu lịch"}
            </Button>
          </div>
        </form>
      </SidePanel>
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Bỏ thay đổi chưa lưu?"
        cancelLabel="Quay lại chỉnh sửa"
        confirmLabel="Bỏ thay đổi"
        destructive
        onConfirm={() => {
          setDirty(false);
          setConfirmDiscard(false);
          onOpenChange(false);
        }}
      />
    </>
  );
}

/**
 * "Sửa cả chuỗi" (wave2-spec §1 bước 4): chọn mốc, đổi số tiền, xem trước số lần đổi, lần đã chỉnh
 * riêng/đã khớp được giữ; lưu kèm `previewToken`, xung đột → yêu cầu xem lại.
 */
export function SeriesEditPanel({
  open,
  onOpenChange,
  rule,
  occurrence,
  today,
  categories,
  actions,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  rule: RecurringRuleVM;
  occurrence: RecurringOccurrenceVM | null;
  today: LocalDate;
  categories: CategoryRef[];
  actions: Pick<RecurringActions, "previewSeriesChange" | "updateRecurringSeries">;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const fromDate: LocalDate =
    occurrence?.originalDate ?? rule.upcoming.find((o) => o.date >= today)?.originalDate ?? today;
  const [mode, setMode] = useState<"from_this" | "from_next">("from_this");
  const [amount, setAmount] = useState(String(rule.amount));
  // D67: lịch chi chưa có danh mục thì không tự ghi được; cho chọn ngay ở đây.
  const needsCategory = rule.direction === "out" && !rule.category;
  const [categoryId, setCategoryId] = useState("");
  const changes = () => ({
    amount: money.read(amount) ?? undefined,
    ...(needsCategory && categoryId ? { categoryId } : {}),
  });
  const [keepModified, setKeepModified] = useState(true);
  const [preview, setPreview] = useState<SeriesChangePreviewVM | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [amountError, setAmountError] = useState<string | undefined>();
  const [conflict, setConflict] = useState(false);

  const runPreview = async () => {
    const m = money.error(amount);
    setAmountError(m);
    if (m) return;
    setPreviewing(true);
    form.setFormError(null);
    try {
      const r = await actions.previewSeriesChange({
        ruleId: rule.id,
        fromOriginalDate: fromDate,
        mode,
        changes: changes(),
        keepModified,
      });
      if (r.ok) {
        setPreview(r.data);
        setConflict(false);
      } else form.setFormError(r.error.message);
    } catch {
      form.setFormError("Chưa tải được bản xem trước. Thử lại.");
    } finally {
      setPreviewing(false);
    }
  };

  const save = async () => {
    if (!preview) return;
    const r = await form.run((key, submitMoney) =>
      submitMoney(actions.updateRecurringSeries, {
        idempotencyKey: key,
        ruleId: rule.id,
        fromOriginalDate: fromDate,
        mode,
        changes: changes(),
        keepModified,
        previewToken: preview.previewToken,
      }),
    );
    if (r?.ok) {
      toast.success(`Đã cập nhật chuỗi từ ${fmtDate(preview.firstDate ?? fromDate, today)}.`);
      onOpenChange(false);
      router.refresh();
    } else if (r && r.error.code === "CONFLICT" && r.error.details?.reason !== "currency_changed") {
      setConflict(true);
      setPreview(null);
      void runPreview();
    }
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title={`Sửa cả chuỗi · ${rule.name}`}
      testId="series-edit"
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            className="hidden sm:inline-flex"
            onClick={() => onOpenChange(false)}
          >
            Hủy
          </Button>
          {preview ? (
            <Button type="button" onClick={save} disabled={form.pending} data-testid="series-save">
              {form.pending ? "Đang lưu…" : "Lưu lịch"}
            </Button>
          ) : (
            <Button
              type="button"
              onClick={runPreview}
              disabled={previewing}
              data-testid="series-preview"
            >
              {previewing ? "Đang tính dự báo…" : "Xem trước thay đổi"}
            </Button>
          )}
        </>
      }
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">Phạm vi sửa</legend>
        {(
          [
            ["from_this", `Từ lần đang xem (${fmtDate(fromDate, today)})`],
            ["from_next", "Từ lần tiếp theo"],
          ] as const
        ).map(([v, label]) => (
          <label
            key={v}
            className={cn(
              "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 text-sm",
              mode === v ? "border-primary bg-accent" : "border-input bg-card",
            )}
          >
            <input
              type="radio"
              name="series-mode"
              checked={mode === v}
              onChange={() => {
                setMode(v);
                setPreview(null);
              }}
              className="size-4 accent-[var(--primary)]"
            />
            {label}
          </label>
        ))}
      </fieldset>
      <Field label={money.label("Số tiền")} error={amountError}>
        {(p) => (
          <MoneyInput
            {...p}
            value={amount}
            onValueChange={(v) => {
              setAmount(v);
              setPreview(null);
            }}
          />
        )}
      </Field>
      {needsCategory ? (
        <Field label="Danh mục" hint="Có danh mục thì app tự ghi khoản này khi đến hạn.">
          {(p) => (
            <NativeSelect
              {...p}
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setPreview(null);
              }}
            >
              <option value="">Không chọn</option>
              {categories
                .filter((c) => !c.archived && c.kind === "expense")
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </NativeSelect>
          )}
        </Field>
      ) : null}
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
        <input
          type="checkbox"
          checked={keepModified}
          onChange={(e) => setKeepModified(e.target.checked)}
          className="size-4 accent-[var(--primary)]"
        />
        Giữ các lần đã chỉnh riêng
      </label>
      {conflict ? (
        <p
          role="alert"
          className="rounded-lg border border-warning/40 bg-warning-surface px-3 py-2 text-sm font-medium text-warning"
        >
          Lịch vừa thay đổi. Xem lại danh sách các lần bị ảnh hưởng.
        </p>
      ) : null}
      {preview ? (
        <section
          aria-label="Xem trước"
          className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm"
          data-testid="series-preview-result"
        >
          <p className="num font-medium">
            Thay đổi áp dụng cho {preview.affectedCount} lần
            {preview.firstDate ? ` từ ${fmtDate(preview.firstDate, today)}` : ""}
            {preview.lastDate ? ` đến ${fmtDate(preview.lastDate, today)}` : ""}. Các lần đã khớp và
            các lần đã qua vẫn giữ trong lịch sử.
          </p>
          {preview.keptModified.length > 0 ? (
            <p className="num">{preview.keptModified.length} lần đã chỉnh riêng được giữ.</p>
          ) : null}
          {preview.keptMatched.length > 0 ? (
            <p className="num">{preview.keptMatched.length} lần đã khớp được giữ.</p>
          ) : null}
          <table className="w-full text-sm">
            <caption className="sr-only">Các lần bị ảnh hưởng</caption>
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="py-1 text-left font-medium">
                  Ngày
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Trước
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Sau
                </th>
              </tr>
            </thead>
            <tbody>
              {preview.before.slice(0, 6).map((b, i) => (
                <tr key={b.key} className="border-b border-border">
                  <th scope="row" className="num py-1 text-left font-medium">
                    {fmtDate(b.date, today)}
                  </th>
                  <td className="num py-1 text-right">{money.format(b.amount)}</td>
                  <td className="num py-1 text-right">
                    {preview.after[i] ? money.format(preview.after[i]!.amount) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
      <FormError message={form.formError} />
    </SidePanel>
  );
}

/** Mặc định ngày hiệu lực của tạm dừng/tiếp tục/kết thúc: hôm nay hoặc ngày bắt đầu nếu sau. */
export function defaultEffectiveDate(rule: RecurringRuleVM, today: LocalDate): LocalDate {
  return rule.startDate > today ? rule.startDate : today;
}

export const nextDay = (d: LocalDate) => addDays(d, 1);
