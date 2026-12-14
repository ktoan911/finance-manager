"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeftRight, ArrowRight, ArrowUpDown } from "lucide-react";
import type { Result } from "@/contracts";
import type {
  JarListVM,
  JarTransferResult,
  JarVM,
  ListJarsInput,
  TransferBetweenJarsInput,
  UndoJarTransferInput,
} from "@/contracts/jars";
import type { LocalDate } from "@/domain/dates";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { fmtRange } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

/** Server action của D29, truyền từ page (server) xuống client qua props. */
export interface JarActions {
  listJars: (input: ListJarsInput) => Promise<Result<JarListVM>>;
  transferBetweenJars: (input: TransferBetweenJarsInput) => Promise<Result<JarTransferResult>>;
  undoJarTransfer: (input: UndoJarTransferInput) => Promise<Result<JarTransferResult>>;
}

const GROUPS: { kind: JarVM["kind"]; label: string }[] = [
  { kind: "unassigned", label: "Tiết kiệm" },
  { kind: "category", label: "Hạn mức danh mục" },
  { kind: "goal", label: "Quỹ mục tiêu" },
];

function JarSelect({
  jars,
  value,
  onChange,
  format,
  ...p
}: {
  jars: JarVM[];
  value: string;
  onChange: (v: string) => void;
  format: (n: number) => string;
} & Omit<React.ComponentProps<"select">, "value" | "onChange">) {
  return (
    <NativeSelect {...p} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Chọn hũ</option>
      {GROUPS.map((g) => {
        const items = jars.filter((j) => j.kind === g.kind);
        if (items.length === 0) return null;
        return (
          <optgroup key={g.kind} label={g.label}>
            {items.map((j) => (
              <option key={j.key} value={j.key}>
                {j.label} · còn {format(j.available)}
              </option>
            ))}
          </optgroup>
        );
      })}
    </NativeSelect>
  );
}

function BeforeAfter({ label, before, after }: { label: string; before: number; after: number }) {
  const money = useMoney();
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg bg-muted px-3 py-2">
      <span className="type-caption truncate font-medium text-muted-foreground">{label}</span>
      <span className="num flex flex-wrap items-center gap-x-2 text-sm font-semibold">
        {money.format(before)}
        <ArrowRight aria-label="thành" className="size-4 shrink-0" />
        <span className={cn(after < 0 && "text-negative")}>{money.format(after)}</span>
      </span>
    </div>
  );
}

/**
 * D29 "Chuyển giữa các hũ": chọn hũ nguồn, hũ đích (danh mục / Chưa phân bổ – tiết kiệm / quỹ),
 * số tiền, lý do tùy chọn. Danh sách hũ có số còn lại; đổi chỗ nguồn/đích một chạm; không cho
 * vượt số còn lại của hũ nguồn. Ghi xong có toast "Hoàn tác".
 */
export function JarTransferDialog({
  actions,
  open,
  onOpenChange,
  periodStart,
  today,
  initialFrom = "",
  initialTo = "",
}: {
  actions: JarActions;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Ngày trong kỳ đích; bỏ trống = kỳ hiện tại. */
  periodStart?: LocalDate;
  today?: LocalDate;
  /** Khóa hũ: `unassigned`, `category:<id>`, `goal:<id>`. */
  initialFrom?: string;
  initialTo?: string;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const formRef = useRef<HTMLFormElement>(null);
  const [list, setList] = useState<JarListVM | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const listJars = actions.listJars;

  useEffect(() => {
    if (!open) return;
    let alive = true;
    listJars(periodStart ? { periodStart } : {})
      .then((r) => {
        if (!alive) return;
        if (r.ok) setList(r.data);
        else setLoadError(r.error.message);
      })
      .catch(() => alive && setLoadError("Chưa tải được danh sách hũ. Thử lại."));
    return () => {
      alive = false;
    };
  }, [open, periodStart, listJars]);

  const jars = list?.jars ?? [];
  const src = jars.find((j) => j.key === from) ?? null;
  const dst = jars.find((j) => j.key === to) ?? null;
  const value = money.read(amount) ?? 0;
  const closed = list?.periodStatus === "closed";
  const all = { ...form.fieldErrors, ...errors };

  const validate = () => {
    const e: FieldErrors = {};
    if (!src) e.from = ["Chọn hũ nguồn."];
    if (!dst) e.to = ["Chọn hũ đích."];
    if (src && dst && src.key === dst.key) e.to = ["Chọn hũ đích khác hũ nguồn."];
    const m = money.error(amount);
    if (m) e.amount = [m];
    else if (src && value > src.available)
      e.amount = [`Tối đa ${money.format(Math.max(0, src.available))}`];
    return e;
  };

  const undo = async (res: JarTransferResult) => {
    const r = await actions.undoJarTransfer({ transferId: res.transferId });
    if (r.ok) toast.success(`Đã hoàn tác: ${res.label}.`);
    else toast.error(r.error.message);
    router.refresh();
  };

  const submit = async () => {
    const v = validate();
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(formRef.current);
    const result = await form.run((idempotencyKey, submitMoney) =>
      submitMoney(actions.transferBetweenJars, {
        idempotencyKey,
        ...(periodStart ? { periodStart } : {}),
        from: src!.ref,
        to: dst!.ref,
        amount: value,
        reason: reason.trim(),
      }),
    );
    if (!result?.ok) return;
    const res = result.data;
    toast.success(`Đã chuyển ${money.format(res.amount)} · ${res.label}.`, {
      duration: 8000,
      action: { label: "Hoàn tác", onClick: () => void undo(res) },
    });
    onOpenChange(false);
    router.refresh();
  };

  const swap = () => {
    setFrom(to);
    setTo(from);
    setErrors({});
  };

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Chuyển giữa các hũ"
      description="Chỉ đổi phân bổ giữa hạn mức danh mục, tiết kiệm và quỹ mục tiêu. Số dư tài khoản giữ nguyên."
      testId="jar-transfer-dialog"
    >
      {!list ? (
        loadError ? (
          <FormError message={loadError} />
        ) : (
          <p className="text-sm text-muted-foreground" role="status">
            Đang tải các hũ…
          </p>
        )
      ) : (
        <form
          ref={formRef}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="num text-sm text-muted-foreground">
            Kỳ{" "}
            {fmtRange(
              { start: list.periodStart, endExclusive: list.endExclusive },
              today ?? list.periodStart,
            )}
          </p>
          {closed ? (
            <p
              role="alert"
              className="rounded-lg border border-warning/40 bg-warning-surface px-3 py-2 text-sm font-medium text-warning"
            >
              Kỳ này đã chốt nên không chuyển giữa các hũ được. Chọn kỳ đang mở.
            </p>
          ) : null}
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-2 gap-y-3">
            <Field label="Từ hũ" error={firstError(all, "from")}>
              {(p) => (
                <JarSelect
                  {...p}
                  jars={jars}
                  value={from}
                  onChange={setFrom}
                  format={money.format}
                  data-testid="jar-from"
                />
              )}
            </Field>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-11"
              onClick={swap}
              aria-label="Đổi chỗ hũ nguồn và hũ đích"
              data-testid="jar-swap"
            >
              <ArrowUpDown aria-hidden="true" />
            </Button>
            <Field label="Đến hũ" error={firstError(all, "to")} className="col-span-2">
              {(p) => (
                <JarSelect
                  {...p}
                  jars={jars}
                  value={to}
                  onChange={setTo}
                  format={money.format}
                  data-testid="jar-to"
                />
              )}
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={money.label("Số tiền")}
              error={firstError(all, "amount")}
              hint={src ? `${src.label} còn ${money.format(src.available)}` : undefined}
            >
              {(p) => (
                <MoneyInput
                  {...p}
                  value={amount}
                  onValueChange={setAmount}
                  data-testid="jar-amount"
                />
              )}
            </Field>
            <Field label="Lý do (không bắt buộc)" error={firstError(all, "reason")}>
              {(p) => (
                <Input
                  {...p}
                  value={reason}
                  maxLength={200}
                  placeholder="Ví dụ: Bù tiền ăn ngoài"
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </Field>
          </div>
          {src && dst && src.key !== dst.key && value > 0 ? (
            <div className="grid gap-2 sm:grid-cols-2" aria-live="polite" data-testid="jar-preview">
              <BeforeAfter label={src.label} before={src.available} after={src.available - value} />
              <BeforeAfter label={dst.label} before={dst.available} after={dst.available + value} />
            </div>
          ) : null}
          <FormError message={form.formError} />
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={form.pending}
            >
              Hủy
            </Button>
            <Button type="submit" disabled={form.pending || closed} data-testid="jar-submit">
              <ArrowLeftRight aria-hidden="true" />
              {form.pending ? "Đang chuyển…" : "Chuyển"}
            </Button>
          </div>
        </form>
      )}
    </ResponsiveDialog>
  );
}

/** Nút mở hộp thoại "Chuyển giữa các hũ" (dùng ở Ngân sách, Quỹ mục tiêu, Trang chủ). */
export function JarTransferButton({
  actions,
  periodStart,
  today,
  initialFrom,
  initialTo,
  label = "Chuyển giữa các hũ",
  variant = "outline",
  className,
  testId = "open-jar-transfer",
}: {
  actions: JarActions;
  periodStart?: LocalDate;
  today?: LocalDate;
  initialFrom?: string;
  initialTo?: string;
  label?: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
  className?: string;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(0);
  return (
    <>
      <Button
        type="button"
        variant={variant}
        className={className}
        onClick={() => {
          setKey((k) => k + 1);
          setOpen(true);
        }}
        data-testid={testId}
      >
        <ArrowLeftRight aria-hidden="true" />
        {label}
      </Button>
      {open ? (
        <JarTransferDialog
          key={key}
          actions={actions}
          open
          onOpenChange={setOpen}
          periodStart={periodStart}
          today={today}
          initialFrom={initialFrom}
          initialTo={initialTo}
        />
      ) : null}
    </>
  );
}
