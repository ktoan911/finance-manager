"use client";

import { useMoney } from "@/components/providers/currency-provider";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, TriangleAlert } from "lucide-react";
import {
  UNASSIGNED_LABEL,
  type BudgetEffectVM,
  type BudgetLineAmounts,
  type BudgetMovementResult,
  type BudgetPeriodVM,
  type Result,
} from "@/contracts";
import { periodContaining, shiftPeriod, type DateRange, type LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import {
  firstError,
  showCurrencyChanged,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { fmtRange } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import type { BudgetActions } from "./budget-actions";

export interface BudgetContext {
  vm: BudgetPeriodVM;
  payDay: number;
  actions: BudgetActions;
}

/** Hàng ngân sách theo id (null = Chưa phân bổ). */
function lineOf(
  vm: BudgetPeriodVM,
  categoryId: string | null,
): (BudgetLineAmounts & { name: string }) | null {
  if (categoryId === null) return { ...vm.unassigned, name: UNASSIGNED_LABEL };
  const l = vm.lines.find((x) => x.category.id === categoryId);
  return l ? { ...l, name: l.category.name } : null;
}

const encode = (id: string | null) => id ?? "__unassigned";
const decode = (v: string): string | null => (v === "__unassigned" ? null : v);

function CategorySelect({
  vm,
  value,
  onChange,
  includeUnassigned = true,
  source = false,
  ...p
}: {
  vm: BudgetPeriodVM;
  value: string;
  onChange: (v: string) => void;
  includeUnassigned?: boolean;
  /**
   * UX #23: chọn NGUỒN chuyển. Mỗi lựa chọn ghi "· còn ¥X"; nguồn đã hết hoặc đang âm bị khóa
   * (trừ khi đang được chọn sẵn, để người dùng thấy vì sao không chuyển được).
   */
  source?: boolean;
} & Omit<React.ComponentProps<"select">, "value" | "onChange">) {
  const money = useMoney();
  const label = (name: string, remaining: number) =>
    source ? `${name} · còn ${money.format(remaining)}` : name;
  const locked = (key: string, remaining: number) => source && remaining <= 0 && key !== value;
  return (
    <NativeSelect {...p} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Chọn danh mục</option>
      {vm.lines.map((l) => (
        <option
          key={l.category.id}
          value={l.category.id}
          disabled={locked(l.category.id, l.remaining)}
        >
          {label(l.category.name, l.remaining)}
        </option>
      ))}
      {includeUnassigned ? (
        <option value="__unassigned" disabled={locked("__unassigned", vm.unassigned.remaining)}>
          {label(UNASSIGNED_LABEL, vm.unassigned.remaining)}
        </option>
      ) : null}
    </NativeSelect>
  );
}

/**
 * UX #23: nguồn mặc định của "Chuyển ngân sách" = hũ còn nhiều nhất (danh mục hoặc Chưa phân bổ),
 * khác đích, còn lại > 0. Không có nguồn nào dương → để trống, người dùng tự chọn.
 */
export function defaultTransferSource(
  vm: Pick<BudgetPeriodVM, "lines" | "unassigned">,
  to: string | null | undefined,
): string {
  const candidates = [
    ...vm.lines.map((l) => ({ key: l.category.id as string, remaining: l.remaining })),
    { key: "__unassigned", remaining: vm.unassigned.remaining },
  ].filter((c) => c.remaining > 0 && c.key !== (to === undefined ? "" : encode(to)));
  let best: { key: string; remaining: number } | null = null;
  for (const c of candidates) if (!best || c.remaining > best.remaining) best = c;
  return best?.key ?? "";
}

function BeforeAfter({
  label,
  before,
  after,
  note,
}: {
  label: string;
  before: number;
  after: number;
  note?: string;
}) {
  const money = useMoney();
  return (
    <div className="flex flex-col gap-0.5 rounded-lg bg-muted px-3 py-2">
      <span className="type-caption font-medium text-muted-foreground">{label}</span>
      <span className="num flex items-center gap-2 text-sm font-semibold">
        {money.format(before)}
        <ArrowRight aria-label="thành" className="size-4" />
        <span className={cn(after < 0 && "text-negative")}>{money.format(after)}</span>
      </span>
      {note ? <span className="type-caption font-medium text-muted-foreground">{note}</span> : null}
    </div>
  );
}

/**
 * D39: hạn mức kỳ hiện tại tăng thì lấy từ Tiết kiệm tự do, giảm thì trả về. Hỏi server số chính
 * xác (giãn 300 ms khi gõ); kỳ khác hoặc chưa đổi thì không hiện.
 */
function useSavingsEffect(
  actions: BudgetActions,
  periodStart: LocalDate,
  categoryId: string | null,
  delta: number,
  source: "savings" | "next_period" = "savings",
) {
  const [effect, setEffect] = useState<{ key: string; before: number; after: number } | null>(null);
  const key = `${periodStart}|${categoryId}|${delta}|${source}`;
  const preview = actions.previewSavingsEffect;
  useEffect(() => {
    if (!preview || !categoryId || delta === 0) return;
    let cancelled = false;
    const t = setTimeout(() => {
      void preview({ periodStart, categoryId, delta, source }).then((r) => {
        if (cancelled) return;
        if (r.ok && r.data.affects) setEffect({ key, before: r.data.before, after: r.data.after });
      });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [preview, periodStart, categoryId, delta, source, key]);
  return effect && effect.key === key && delta !== 0 ? effect : null;
}

function SavingsEffectLine({
  effect,
  note,
}: {
  effect: { before: number; after: number } | null;
  note?: string;
}) {
  if (!effect) return null;
  return (
    <BeforeAfter
      label="Tiết kiệm tự do"
      before={effect.before}
      after={effect.after}
      note={
        note ??
        (effect.after < effect.before
          ? effect.after < 0
            ? "Không đủ tiết kiệm tự do: số này sẽ âm."
            : "Phần tăng thêm lấy từ Tiết kiệm tự do."
          : effect.after > effect.before
            ? "Phần giảm trả về Tiết kiệm tự do."
            : "Khoản chi lố đã được trừ vào Tiết kiệm tự do lúc chi; bù để danh mục hết âm.")
      }
    />
  );
}

// ---------------------------------------------------------------------------
// D40: Bù chi lố — rút từ Tiết kiệm tự do hoặc trừ vào tháng sau (tháng này tiêu, tháng sau nhịn)
// ---------------------------------------------------------------------------

export const COVER_FROM_SAVINGS_REASON = "Bù chi lố từ Tiết kiệm tự do";
export const COVER_FROM_NEXT_REASON = "Tháng này tiêu, tháng sau nhịn";

/** Xem trước "còn lại" của danh mục tháng sau khi ứng (advanceBudget `dryRun`, giãn 300 ms). */
function useAdvancePreview(
  ctx: BudgetContext,
  form: ReturnType<typeof useActionForm>,
  categoryId: string,
  fromPeriodStart: LocalDate,
  amount: number,
) {
  const [state, setState] = useState<{ key: string; eff: BudgetEffectVM } | null>(null);
  const key = `${fromPeriodStart}|${categoryId}|${amount}`;
  const { actions, vm } = ctx;
  const { idempotencyKey, moneyEpoch } = form;
  const toPeriodStart = vm.period.start;
  useEffect(() => {
    if (amount <= 0) return;
    let cancelled = false;
    const t = setTimeout(() => {
      void actions
        .advanceBudget({
          idempotencyKey,
          moneyEpoch,
          toPeriodStart,
          toCategoryId: categoryId,
          fromPeriodStart,
          fromCategoryId: categoryId,
          amount,
          reason: COVER_FROM_NEXT_REASON,
          dryRun: true,
        })
        .then((r) => {
          if (cancelled || !r.ok) return;
          const eff =
            r.data.effects.find((e) => e.periodStart === fromPeriodStart) ?? r.data.effects[0];
          if (eff) setState({ key, eff });
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [
    actions,
    toPeriodStart,
    categoryId,
    fromPeriodStart,
    amount,
    idempotencyKey,
    moneyEpoch,
    key,
  ]);
  return state && state.key === key && amount > 0 ? state.eff : null;
}

export function CoverOverspendDialog({
  ctx,
  open,
  onOpenChange,
  categoryId,
}: {
  ctx: BudgetContext;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  categoryId: string;
}) {
  const money = useMoney();
  const { vm, actions } = ctx;
  const refresh = useRefreshAfter();
  const form = useActionForm();
  const line = vm.lines.find((l) => l.category.id === categoryId);
  const over = line ? Math.max(0, -line.remaining) : 0;
  const [amount, setAmount] = useState(over > 0 ? String(over) : "");
  const [source, setSource] = useState<"savings" | "next">("savings");
  const [error, setError] = useState<string>();
  const value = money.read(amount) ?? 0;
  const nextStart = vm.nextPeriod.start;
  const savings = useSavingsEffect(
    actions,
    vm.period.start,
    categoryId,
    value,
    source === "next" ? "next_period" : "savings",
  );
  const next = useAdvancePreview(ctx, form, categoryId, nextStart, source === "next" ? value : 0);
  if (!line) return null;
  const name = line.category.name;

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Bù cho ${name}`}
      description={
        over > 0
          ? `Đã chi lố ${money.format(over)}. Chọn lấy tiền bù từ đâu.`
          : "Hạn mức đã dùng hết. Thêm tiền cho danh mục này từ đâu?"
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const m = money.error(amount);
          if (m) {
            setError(m);
            return;
          }
          setError(undefined);
          const r =
            source === "savings"
              ? await form.run((key, submitMoney) =>
                  submitMoney(actions.adjustBudget, {
                    idempotencyKey: key,
                    periodStart: vm.period.start,
                    categoryId,
                    delta: value,
                    reason: COVER_FROM_SAVINGS_REASON,
                  }),
                )
              : await form.run((key, submitMoney) =>
                  submitMoney(actions.advanceBudget, {
                    idempotencyKey: key,
                    toPeriodStart: vm.period.start,
                    toCategoryId: categoryId,
                    fromPeriodStart: nextStart,
                    fromCategoryId: categoryId,
                    amount: value,
                    reason: COVER_FROM_NEXT_REASON,
                    dryRun: false,
                  }),
                );
          if (r?.ok) {
            toast.success(
              source === "savings"
                ? `Đã bù ${money.format(value)} từ Tiết kiệm tự do.`
                : `Đã lấy ${money.format(value)} từ ${name} tháng sau.`,
            );
            onOpenChange(false);
            refresh();
          }
        }}
      >
        <Field
          label={money.label("Số tiền bù")}
          error={error ?? firstError(form.fieldErrors, "amount")}
        >
          {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Lấy tiền từ</legend>
          {(
            [
              [
                "savings",
                "Rút từ Tiết kiệm tự do",
                "Bù ngay bằng tiền tiết kiệm; tháng sau không bị trừ.",
              ],
              [
                "next",
                `Trừ vào ${name} tháng sau`,
                "Tháng này tiêu, tháng sau nhịn: hạn mức tháng sau (sau khi chia lương) giảm đúng số này.",
              ],
            ] as const
          ).map(([v, label, hint]) => (
            <label
              key={v}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-lg border p-3",
                source === v ? "border-primary bg-accent" : "border-input bg-card",
              )}
            >
              <input
                type="radio"
                name="cover-source"
                checked={source === v}
                onChange={() => setSource(v)}
                className="mt-0.5 size-4 accent-[var(--primary)]"
              />
              <span className="flex flex-col">
                <span className="text-sm font-semibold">{label}</span>
                <span className="text-xs text-muted-foreground">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {value > 0 ? (
          <div className="grid gap-2 sm:grid-cols-2" aria-live="polite">
            <BeforeAfter
              label={`Còn lại ${name} kỳ này`}
              before={line.remaining}
              after={line.remaining + value}
            />
            {source === "next" && next ? (
              <BeforeAfter
                label={`Còn lại ${name} tháng sau`}
                before={next.remainingBefore}
                after={next.remainingAfter}
                note={
                  next.remainingAfter < 0
                    ? "Tháng sau sẽ thiếu: cân nhắc số nhỏ hơn."
                    : next.projectedFromDefaults
                      ? "Dự kiến theo hạn mức mặc định; khi chia lương sẽ trừ vào số mới."
                      : undefined
                }
              />
            ) : null}
            <SavingsEffectLine
              effect={savings}
              note={
                source === "next" && savings && savings.after >= savings.before
                  ? "Không đụng Tiết kiệm tự do: tháng sau bù lại."
                  : undefined
              }
            />
          </div>
        ) : null}
        <FormError message={form.formError} />
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          submitLabel={source === "savings" ? "Bù từ tiết kiệm" : "Trừ vào tháng sau"}
          pending={form.pending}
        />
      </form>
    </ResponsiveDialog>
  );
}

function DialogButtons({
  cancelLabel = "Hủy",
  onCancel,
  submitLabel,
  pending,
  pendingLabel = "Đang lưu…",
  type = "submit",
  onSubmit,
  destructive,
  testId,
}: {
  cancelLabel?: string;
  onCancel: () => void;
  submitLabel: string;
  pending: boolean;
  pendingLabel?: string;
  type?: "submit" | "button";
  onSubmit?: () => void;
  destructive?: boolean;
  testId?: string;
}) {
  return (
    <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
      <Button type="button" variant="outline" onClick={onCancel} data-cancel disabled={pending}>
        {cancelLabel}
      </Button>
      <Button
        type={type}
        onClick={onSubmit}
        disabled={pending}
        data-testid={testId}
        className={cn(
          destructive && "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        )}
      >
        {pending ? pendingLabel : submitLabel}
      </Button>
    </div>
  );
}

function useRefreshAfter() {
  const router = useRouter();
  return () => router.refresh();
}

// ---------------------------------------------------------------------------
// Chuyển ngân sách
// ---------------------------------------------------------------------------

export function TransferBudgetDialog({
  ctx,
  open,
  onOpenChange,
  initialFrom,
  initialTo,
  initialAmount = "",
  initialReason = "",
}: {
  ctx: BudgetContext;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initialFrom?: string | null;
  initialTo?: string | null;
  /** UX #14: điền sẵn từ thẻ của trợ lý. */
  initialAmount?: string;
  initialReason?: string;
}) {
  const money = useMoney();
  const { vm, actions } = ctx;
  const refresh = useRefreshAfter();
  const form = useActionForm();
  const formRef = useRef<HTMLFormElement>(null);
  const [from, setFrom] = useState(() =>
    initialFrom === undefined ? defaultTransferSource(ctx.vm, initialTo) : encode(initialFrom),
  );
  const [to, setTo] = useState(initialTo === undefined ? "" : encode(initialTo));
  const [amount, setAmount] = useState(initialAmount);
  const [reason, setReason] = useState(initialReason);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [step, setStep] = useState<"form" | "confirm">("form");
  // UI-12: "còn lại" của nguồn mà người dùng đang xác nhận (cập nhật theo số mới khi CONFLICT).
  const [seenSource, setSeenSource] = useState<number | null>(null);
  const [changed, setChanged] = useState(false);
  const all = { ...form.fieldErrors, ...errors };
  const value = money.read(amount) ?? 0;
  const src = from ? lineOf(vm, decode(from)) : null;
  const dst = to ? lineOf(vm, decode(to)) : null;
  const period = vm.period;

  const close = () => {
    onOpenChange(false);
    setStep("form");
  };

  const validate = () => {
    const e: FieldErrors = {};
    if (!from) e.fromCategoryId = ["Chọn danh mục."];
    if (!to) e.toCategoryId = ["Chọn danh mục."];
    if (from && to && from === to) e.toCategoryId = ["Chọn nguồn và đích khác nhau."];
    if (src && src.remaining <= 0)
      e.fromCategoryId = [`${src.name} không còn hạn mức để chuyển. Chọn nguồn khác.`];
    const m = money.error(amount);
    if (m) e.amount = [m];
    else if (src && src.remaining > 0 && value > src.remaining)
      e.amount = [`${src.name} chỉ còn ${money.format(src.remaining)}.`];
    return e;
  };

  const submit = async () => {
    const expected = seenSource ?? src?.remaining;
    const result = await form.run((idempotencyKey, submitMoney) =>
      submitMoney(actions.transferBudget, {
        idempotencyKey,
        periodStart: period.start,
        fromCategoryId: decode(from),
        toCategoryId: decode(to),
        amount: value,
        reason: reason.trim(),
        ...(expected !== undefined ? { expectedSourceRemaining: expected } : {}),
      }),
    );
    if (result?.ok) {
      toast.success(`Đã chuyển ${money.format(value)} sang ${dst?.name ?? ""}.`);
      close();
      refresh();
      return;
    }
    if (!result) return;
    const current = result.error.details?.currentSourceRemaining;
    if (result.error.code === "CONFLICT" && typeof current === "number") {
      // Không ghi gì: hiện số mới và bắt buộc xác nhận lại.
      form.setFieldErrors({});
      form.setFormError(null);
      setSeenSource(current);
      setChanged(true);
      refresh();
      return;
    }
    setStep("form");
  };

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
      title={
        step === "form"
          ? "Chuyển hạn mức danh mục"
          : `Chuyển ${money.format(value)} từ ${src?.name} sang ${dst?.name}?`
      }
      testId="transfer-budget-dialog"
      initialFocus={step === "confirm" ? "[data-cancel]" : undefined}
    >
      {step === "form" ? (
        <form
          ref={formRef}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const v = validate();
            setErrors(v);
            if (Object.keys(v).length) return focusFirstInvalid(formRef.current);
            setSeenSource(src?.remaining ?? null);
            setChanged(false);
            setStep("confirm");
          }}
        >
          <p className="num text-sm text-muted-foreground">Kỳ {fmtRange(period, vm.today)}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Từ danh mục" error={firstError(all, "fromCategoryId")}>
              {(p) => <CategorySelect {...p} vm={vm} value={from} onChange={setFrom} source />}
            </Field>
            <Field label="Đến danh mục" error={firstError(all, "toCategoryId")}>
              {(p) => <CategorySelect {...p} vm={vm} value={to} onChange={setTo} />}
            </Field>
            <Field label={money.label("Số tiền")} error={firstError(all, "amount")}>
              {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
            </Field>
            <Field label="Lý do" error={firstError(all, "reason")}>
              {(p) => (
                <Input
                  {...p}
                  value={reason}
                  maxLength={200}
                  placeholder="Ví dụ: Bù phần chi ăn ngoài"
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </Field>
          </div>
          {src && dst && value > 0 ? (
            <div className="grid gap-2 sm:grid-cols-2" aria-live="polite">
              <BeforeAfter
                label={`Còn lại trước / sau · ${src.name}`}
                before={src.remaining}
                after={src.remaining - value}
              />
              <BeforeAfter
                label={`Còn lại trước / sau · ${dst.name}`}
                before={dst.remaining}
                after={dst.remaining + value}
              />
            </div>
          ) : null}
          <FormError message={form.formError} />
          <DialogButtons onCancel={close} submitLabel="Tiếp tục" pending={false} />
        </form>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          {changed ? (
            <p
              role="alert"
              data-testid="transfer-changed"
              className="rounded-lg border border-warning/40 bg-warning-surface px-3 py-2 font-medium text-warning"
            >
              Số liệu vừa thay đổi. Xem lại số mới trước khi tiếp tục. {src?.name} hiện còn{" "}
              {money.format(seenSource ?? 0)}.
            </p>
          ) : null}
          <p className="num">
            {src?.name} còn{" "}
            <strong>{money.format((seenSource ?? src?.remaining ?? 0) - value)}</strong>.{" "}
            {dst?.name} còn <strong>{money.format((dst?.remaining ?? 0) + value)}</strong>.
          </p>
          <p className="text-muted-foreground">
            Số dư tài khoản giữ nguyên vì đây là chuyển phân bổ.
          </p>
          <FormError message={form.formError} />
          <DialogButtons
            onCancel={() => setStep("form")}
            submitLabel="Xác nhận chuyển"
            pending={form.pending}
            type="button"
            onSubmit={submit}
          />
        </div>
      )}
    </ResponsiveDialog>
  );
}

// ---------------------------------------------------------------------------
// Ứng kỳ sau
// ---------------------------------------------------------------------------

/** Ba kỳ tương lai liền sau kỳ nhận (kỳ đầu lấy đúng mốc đã lưu trong VM). */
export function futurePeriods(vm: BudgetPeriodVM, payDay: number): DateRange[] {
  const kind = vm.period.mode === "calendar_month" ? "month" : "payPeriod";
  const first: DateRange = { start: vm.nextPeriod.start, endExclusive: vm.nextPeriod.endExclusive };
  const out = [first];
  let cur = periodContaining(kind, first.endExclusive, { payDay });
  for (let i = 0; i < 2; i++) {
    out.push(cur);
    cur = shiftPeriod(kind, cur, 1, { payDay });
  }
  return out;
}

export function AdvanceBudgetDialog({
  ctx,
  open,
  onOpenChange,
  initialCategoryId = null,
  initialAmount = "",
  initialReason = "",
}: {
  ctx: BudgetContext;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initialCategoryId?: string | null;
  /** UX #14: điền sẵn từ thẻ của trợ lý. */
  initialAmount?: string;
  initialReason?: string;
}) {
  const money = useMoney();
  const { vm, actions, payDay } = ctx;
  const refresh = useRefreshAfter();
  const form = useActionForm();
  const formRef = useRef<HTMLFormElement>(null);
  const sources = useMemo(() => futurePeriods(vm, payDay), [vm, payDay]);
  const [fromPeriod, setFromPeriod] = useState<string>(sources[0]?.start ?? "");
  const [fromCat, setFromCat] = useState(encode(initialCategoryId));
  const [toCat, setToCat] = useState(encode(initialCategoryId));
  const [amount, setAmount] = useState(initialAmount);
  const [reason, setReason] = useState(initialReason);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [preview, setPreview] = useState<BudgetEffectVM | null>(null);
  const [changed, setChanged] = useState(false);
  const [step, setStep] = useState<"form" | "confirm" | "shortage">("form");
  const [checking, setChecking] = useState(false);
  const all = { ...form.fieldErrors, ...errors };
  const value = money.read(amount) ?? 0;
  const sourceRange = sources.find((r) => r.start === fromPeriod) ?? sources[0]!;
  const sourceLabel = fmtRange(sourceRange, vm.today);
  const srcName =
    decode(fromCat) === null
      ? UNASSIGNED_LABEL
      : (vm.lines.find((l) => l.category.id === decode(fromCat))?.category.name ?? "");
  const dstName =
    decode(toCat) === null
      ? UNASSIGNED_LABEL
      : (vm.lines.find((l) => l.category.id === decode(toCat))?.category.name ?? "");

  const close = () => {
    onOpenChange(false);
    setStep("form");
    setPreview(null);
  };

  const input = (idempotencyKey: string, dryRun: boolean, expected?: number) => ({
    idempotencyKey,
    toPeriodStart: vm.period.start,
    toCategoryId: decode(toCat),
    fromPeriodStart: fromPeriod as LocalDate,
    fromCategoryId: decode(fromCat),
    amount: value,
    reason: reason.trim(),
    dryRun,
    ...(expected !== undefined ? { expectedSourceRemaining: expected } : {}),
  });

  /** Xem trước bằng `dryRun`: số kỳ nguồn còn lại trước/sau (D6, D6a). */
  const runPreview = async (): Promise<BudgetEffectVM | null> => {
    setChecking(true);
    try {
      const r: Result<BudgetMovementResult> = await actions.advanceBudget({
        ...input(form.idempotencyKey, true),
        moneyEpoch: form.moneyEpoch,
      });
      if (!r.ok) {
        showCurrencyChanged(r.error);
        form.setFieldErrors(r.error.fieldErrors ?? {});
        form.setFormError(r.error.fieldErrors ? null : r.error.message);
        return null;
      }
      const eff =
        r.data.effects.find((e) => e.periodStart === fromPeriod) ?? r.data.effects[0] ?? null;
      setPreview(eff);
      return eff;
    } catch {
      form.setFormError("Chưa tải được bản xem trước. Thử lại nhé.");
      return null;
    } finally {
      setChecking(false);
    }
  };

  const validate = () => {
    const e: FieldErrors = {};
    if (!fromPeriod) e.fromPeriodStart = ["Chọn kỳ nguồn bắt đầu sau kỳ nhận."];
    if (!fromCat) e.fromCategoryId = ["Chọn danh mục."];
    if (!toCat) e.toCategoryId = ["Chọn danh mục."];
    const m = money.error(amount);
    if (m) e.amount = [m];
    return e;
  };

  const submit = async (fromShortage: boolean) => {
    // UI-12: gửi kèm "còn lại" của kỳ nguồn người dùng đã xem; server kiểm trong cùng transaction
    // ghi. Lệch → CONFLICT, không ghi gì: giữ hộp thoại, tải số mới và bắt buộc xác nhận lại.
    if (!preview) return;
    if (preview.remainingAfter < 0 && !fromShortage) {
      setStep("shortage");
      return;
    }
    const result = await form.run((key, submitMoney) =>
      submitMoney(actions.advanceBudget, input(key, false, preview.remainingBefore)),
    );
    if (!result) return;
    if (!result.ok) {
      if (result.error.code === "CONFLICT" && result.error.fieldErrors?.expectedSourceRemaining) {
        form.setFieldErrors({});
        form.setFormError(null);
        const fresh = await runPreview();
        setChanged(true);
        if (fresh) setStep(fresh.remainingAfter < 0 ? "shortage" : "confirm");
        return;
      }
      setStep("form");
      return;
    }
    const eff = result.data.effects.find((e) => e.periodStart === fromPeriod);
    const negative = eff && eff.remainingAfter < 0;
    if (negative && !fromShortage) {
      // Dữ liệu đổi trong lúc xác nhận: vẫn đã ghi; báo rõ thiếu hụt mới.
      toast.warning(
        `Đã ứng ${money.format(value)}. Kỳ ${sourceLabel} đang thiếu ${money.format(-eff.remainingAfter)} ở ${srcName}.`,
      );
    } else if (negative) {
      toast.success(
        `Đã ứng ${money.format(value)}. Kỳ ${sourceLabel} đang thiếu ${money.format(-eff.remainingAfter)} ở ${srcName}.`,
      );
    } else {
      toast.success(`Đã ứng ${money.format(value)} từ kỳ ${sourceLabel}.`);
    }
    close();
    refresh();
  };

  const remainingAfter = preview?.remainingAfter ?? 0;

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
      title={
        step === "shortage"
          ? "Kỳ nguồn sẽ thiếu ngân sách"
          : step === "confirm"
            ? `Ứng ${money.format(value)} từ kỳ ${sourceLabel}?`
            : "Ứng kỳ sau"
      }
      testId="advance-budget-dialog"
      initialFocus={step === "form" ? undefined : "[data-cancel]"}
    >
      {step === "form" ? (
        <form
          ref={formRef}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const v = validate();
            setErrors(v);
            if (Object.keys(v).length) return focusFirstInvalid(formRef.current);
            const eff = await runPreview();
            if (!eff) return focusFirstInvalid(formRef.current);
            setStep(eff.remainingAfter < 0 ? "shortage" : "confirm");
          }}
        >
          <p className="num text-sm">
            <span className="text-muted-foreground">Kỳ nhận</span>{" "}
            <strong>{fmtRange(vm.period, vm.today)}</strong>
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Kỳ nguồn" error={firstError(all, "fromPeriodStart")}>
              {(p) => (
                <NativeSelect
                  {...p}
                  value={fromPeriod}
                  onChange={(e) => {
                    setFromPeriod(e.target.value);
                    setPreview(null);
                  }}
                >
                  {sources.map((r) => (
                    <option key={r.start} value={r.start}>
                      {fmtRange(r, vm.today)}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <Field label="Danh mục nguồn" error={firstError(all, "fromCategoryId")}>
              {(p) => (
                <CategorySelect
                  {...p}
                  vm={vm}
                  value={fromCat}
                  onChange={(v) => {
                    setFromCat(v);
                    setPreview(null);
                  }}
                />
              )}
            </Field>
            <Field label="Danh mục nhận" error={firstError(all, "toCategoryId")}>
              {(p) => <CategorySelect {...p} vm={vm} value={toCat} onChange={setToCat} />}
            </Field>
            <Field label={money.label("Số tiền")} error={firstError(all, "amount")}>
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
            <Field label="Lý do" className="sm:col-span-2" error={firstError(all, "reason")}>
              {(p) => (
                <Input
                  {...p}
                  value={reason}
                  maxLength={200}
                  placeholder="Ví dụ: Bù phần chi ăn ngoài"
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </Field>
          </div>
          {preview ? (
            <BeforeAfter
              label={`Còn lại kỳ nguồn trước / sau · ${srcName} · ${sourceLabel}`}
              before={preview.remainingBefore}
              after={preview.remainingAfter}
              note={preview.projectedFromDefaults ? "Dự kiến theo hạn mức mặc định" : undefined}
            />
          ) : null}
          <FormError message={form.formError} />
          <DialogButtons
            onCancel={close}
            submitLabel={checking ? "Đang tính…" : "Xem trước"}
            pending={checking}
            pendingLabel="Đang tính…"
            testId="advance-preview"
          />
        </form>
      ) : step === "confirm" ? (
        <div className="flex flex-col gap-3 text-sm">
          {changed ? (
            <p
              role="alert"
              data-testid="advance-changed"
              className="rounded-lg border border-warning/40 bg-warning-surface px-3 py-2 font-medium text-warning"
            >
              Số liệu vừa thay đổi. Xem lại số mới trước khi tiếp tục.
            </p>
          ) : null}
          {preview ? (
            <BeforeAfter
              label={`Còn lại kỳ nguồn trước / sau · ${srcName}`}
              before={preview.remainingBefore}
              after={preview.remainingAfter}
              note={preview.projectedFromDefaults ? "Dự kiến theo hạn mức mặc định" : undefined}
            />
          ) : null}
          <p className="num">
            {srcName} còn <strong>{money.format(remainingAfter)}</strong> sau khi ứng. {dstName} kỳ
            này nhận thêm <strong>{money.format(value)}</strong>.
          </p>
          <FormError message={form.formError} />
          <DialogButtons
            onCancel={() => {
              setChanged(false);
              setStep("form");
            }}
            submitLabel="Xác nhận ứng"
            pending={form.pending}
            type="button"
            onSubmit={() => submit(false)}
            testId="advance-confirm"
          />
        </div>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          {changed ? (
            <p
              role="alert"
              data-testid="advance-changed"
              className="rounded-lg border border-warning/40 bg-warning-surface px-3 py-2 font-medium text-warning"
            >
              Số liệu vừa thay đổi. Xem lại số mới trước khi tiếp tục.
            </p>
          ) : null}
          <p
            role="alert"
            className="flex gap-2 rounded-lg border border-negative/40 bg-negative-surface px-3 py-2 text-negative"
          >
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="num">
              {srcName} kỳ {sourceLabel} sẽ thiếu <strong>{money.format(-remainingAfter)}</strong>{" "}
              sau khi ứng <strong>{money.format(value)}</strong>.
            </span>
          </p>
          {preview ? (
            <BeforeAfter
              label={`Còn lại kỳ nguồn trước / sau · ${srcName}`}
              before={preview.remainingBefore}
              after={preview.remainingAfter}
              note={preview.projectedFromDefaults ? "Dự kiến theo hạn mức mặc định" : undefined}
            />
          ) : null}
          <FormError message={form.formError} />
          <DialogButtons
            cancelLabel="Quay lại"
            onCancel={() => {
              setChanged(false);
              setStep("form");
            }}
            submitLabel={`Vẫn ứng ${money.format(value)}`}
            pending={form.pending}
            type="button"
            onSubmit={() => submit(true)}
            destructive
            testId="advance-confirm"
          />
        </div>
      )}
    </ResponsiveDialog>
  );
}

// ---------------------------------------------------------------------------
// Sửa hạn mức cơ bản / Điều chỉnh hạn mức (D6a)
// ---------------------------------------------------------------------------

export function BaseLimitDialog({
  ctx,
  open,
  onOpenChange,
  categoryId,
}: {
  ctx: BudgetContext;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  categoryId: string;
}) {
  const money = useMoney();
  const { vm, actions } = ctx;
  const refresh = useRefreshAfter();
  const form = useActionForm();
  const line = vm.lines.find((l) => l.category.id === categoryId);
  const [amount, setAmount] = useState(line ? String(line.base) : "");
  const [error, setError] = useState<string>();
  const value = money.read(amount);
  const delta = value === null || !line ? 0 : value - line.base;
  const savings = useSavingsEffect(actions, vm.period.start, categoryId, delta);
  if (!line) return null;

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Sửa hạn mức cơ bản của ${line.category.name}`}
      description={`Mức mới thay thế hạn mức gốc trong kỳ ${fmtRange(vm.period, vm.today)}.`}
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const m = money.error(amount, { allowZero: true });
          if (m || value === null) {
            setError(`Nhập hạn mức là số nguyên ${money.unitWord} từ 0 trở lên.`);
            return;
          }
          setError(undefined);
          const r = await form.run((_key, submitMoney) =>
            submitMoney(actions.setBaseAllocations, {
              periodStart: vm.period.start,
              items: [{ categoryId, amount: value }],
            }),
          );
          if (r?.ok) {
            toast.success("Đã lưu hạn mức cơ bản.");
            onOpenChange(false);
            refresh();
          }
        }}
      >
        <Field
          label={money.label("Hạn mức cơ bản")}
          hint="Ví dụ: 30000"
          error={error ?? firstError(form.fieldErrors, "items.0.amount")}
        >
          {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
        </Field>
        <div className="grid gap-2 sm:grid-cols-2" aria-live="polite">
          <BeforeAfter
            label="Hạn mức sau điều chỉnh"
            before={line.adjustedLimit}
            after={line.adjustedLimit + delta}
          />
          <BeforeAfter label="Còn lại" before={line.remaining} after={line.remaining + delta} />
          <SavingsEffectLine effect={savings} />
        </div>
        <FormError message={form.formError} />
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          submitLabel="Lưu hạn mức"
          pending={form.pending}
        />
      </form>
    </ResponsiveDialog>
  );
}

export function AdjustBudgetDialog({
  ctx,
  open,
  onOpenChange,
  categoryId,
  resolvesReviewFlagIds,
  initialDelta,
  initialReason = "",
}: {
  ctx: BudgetContext;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  categoryId: string | null | undefined;
  resolvesReviewFlagIds?: string[];
  /** UX #14: số điều chỉnh có dấu (âm = giảm) và lý do điền sẵn từ thẻ của trợ lý. */
  initialDelta?: number;
  initialReason?: string;
}) {
  const money = useMoney();
  const { vm, actions } = ctx;
  const refresh = useRefreshAfter();
  const form = useActionForm();
  const formRef = useRef<HTMLFormElement>(null);
  const [cat, setCat] = useState(categoryId === undefined ? "" : encode(categoryId));
  const [direction, setDirection] = useState<"up" | "down">(
    initialDelta !== undefined && initialDelta < 0 ? "down" : "up",
  );
  const [amount, setAmount] = useState(initialDelta ? String(Math.abs(initialDelta)) : "");
  const [reason, setReason] = useState(initialReason);
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };
  const line = cat ? lineOf(vm, decode(cat)) : null;
  const value = money.read(amount) ?? 0;
  const delta = direction === "up" ? value : -value;
  const closed = vm.period.status === "closed";
  const savings = useSavingsEffect(actions, vm.period.start, cat ? decode(cat) : null, delta);

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={line ? `Điều chỉnh hạn mức của ${line.name}` : "Điều chỉnh hạn mức"}
      description={
        <>
          Khoản điều chỉnh có lý do và được ghi vào lịch sử.
          {closed ? (
            <strong className="mt-1 block text-warning">
              Kỳ {fmtRange(vm.period, vm.today)} sẽ cần xem lại.
            </strong>
          ) : null}
        </>
      }
    >
      <form
        ref={formRef}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const v: FieldErrors = {};
          if (!cat) v.categoryId = ["Chọn danh mục."];
          const amountErr = money.error(amount);
          if (amountErr) v.delta = [amountErr];
          if (!reason.trim()) v.reason = ["Nhập lý do điều chỉnh."];
          setErrors(v);
          if (Object.keys(v).length) return focusFirstInvalid(formRef.current);
          const r = await form.run((key, submitMoney) =>
            submitMoney(actions.adjustBudget, {
              idempotencyKey: key,
              periodStart: vm.period.start,
              categoryId: decode(cat),
              delta,
              reason: reason.trim(),
              resolvesReviewFlagIds,
            }),
          );
          if (r?.ok) {
            toast.success("Đã điều chỉnh hạn mức.");
            onOpenChange(false);
            refresh();
          }
        }}
      >
        {categoryId === undefined ? (
          <Field label="Danh mục" error={firstError(all, "categoryId")}>
            {(p) => <CategorySelect {...p} vm={vm} value={cat} onChange={setCat} />}
          </Field>
        ) : null}
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Hướng điều chỉnh</legend>
          <div className="grid grid-cols-2 gap-2">
            {(["up", "down"] as const).map((d) => (
              <label
                key={d}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-medium",
                  direction === d ? "border-primary bg-accent" : "border-input bg-card",
                )}
              >
                <input
                  type="radio"
                  name="adjust-direction"
                  checked={direction === d}
                  onChange={() => setDirection(d)}
                  className="size-4 accent-[var(--primary)]"
                />
                {d === "up" ? "Tăng hạn mức" : "Giảm hạn mức"}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Số tiền điều chỉnh" error={firstError(all, "delta")}>
            {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
          </Field>
          <Field label="Lý do" error={firstError(all, "reason")}>
            {(p) => (
              <Input
                {...p}
                value={reason}
                maxLength={200}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
        </div>
        {line && value > 0 ? (
          <div className="grid gap-2 sm:grid-cols-2" aria-live="polite">
            <BeforeAfter
              label="Hạn mức sau điều chỉnh"
              before={line.adjustedLimit}
              after={line.adjustedLimit + delta}
            />
            <BeforeAfter label="Còn lại" before={line.remaining} after={line.remaining + delta} />
            <SavingsEffectLine effect={savings} />
          </div>
        ) : null}
        <FormError message={form.formError} />
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          submitLabel="Lưu điều chỉnh"
          pending={form.pending}
        />
      </form>
    </ResponsiveDialog>
  );
}
