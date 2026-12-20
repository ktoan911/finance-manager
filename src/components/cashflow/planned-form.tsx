"use client";

import { useMoney } from "@/components/providers/currency-provider";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type {
  AccountRef,
  CategoryRef,
  CreatePlannedItemInput,
  PlannedItemRef,
  PlannedItemResult,
  Result,
  UpdatePlannedItemInput,
} from "@/contracts";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { ACCOUNT_TYPE_UI } from "@/lib/ui/labels";
import { cn } from "@/lib/utils";

export interface PlannedActions {
  createPlannedItem: (input: CreatePlannedItemInput) => Promise<Result<PlannedItemResult>>;
  updatePlannedItem: (input: UpdatePlannedItemInput) => Promise<Result<PlannedItemResult>>;
}

/** Ngăn thêm/sửa kế hoạch nhập tay (design-spec mục 7). */
export function PlannedFormSheet({
  open,
  onOpenChange,
  initial,
  today,
  accounts,
  categories,
  actions,
  prefill,
}: {
  /** UX #14: điền sẵn từ thẻ của trợ lý (label, direction, date, amount, accountId, categoryId). */
  prefill?: Record<string, string>;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial?: PlannedItemRef;
  today: LocalDate;
  accounts: AccountRef[];
  categories: CategoryRef[];
  actions: PlannedActions;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const formRef = useRef<HTMLFormElement>(null);
  const [label, setLabel] = useState(prefill?.label ?? initial?.label ?? "");
  const [direction, setDirection] = useState<"in" | "out">(
    prefill?.direction === "in" || prefill?.direction === "out"
      ? prefill.direction
      : (initial?.direction ?? "out"),
  );
  const [date, setDate] = useState<string>(prefill?.date ?? initial?.date ?? today);
  const [amount, setAmount] = useState(prefill?.amount ?? (initial ? String(initial.amount) : ""));
  const [accountId, setAccountId] = useState(prefill?.accountId ?? initial?.account.id ?? "");
  const [categoryId, setCategoryId] = useState(prefill?.categoryId ?? initial?.category?.id ?? "");
  const [confirmed, setConfirmed] = useState(initial?.confirmed ?? false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };
  const cats = categories.filter(
    (c) => !c.archived && c.kind === (direction === "in" ? "income" : "expense"),
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if (!label.trim()) v.label = ["Nhập tên khoản."];
    if (!isLocalDate(date)) v.date = ["Nhập ngày đến hạn hợp lệ, ví dụ 13/12/2026."];
    if (!accountId) v.accountId = ["Chọn tài khoản đang dùng."];
    const m = money.error(amount);
    if (m) v.amount = [m];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(formRef.current);
    const common = {
      label: label.trim(),
      direction,
      date: date as LocalDate,
      amount: money.read(amount) ?? 0,
      accountId,
      categoryId: categoryId || null,
      confirmed: direction === "in" ? confirmed : false,
    };
    const r = await form.run((key, submitMoney) =>
      initial
        ? submitMoney(actions.updatePlannedItem, { id: initial.id, ...common })
        : submitMoney(actions.createPlannedItem, { idempotencyKey: key, ...common }),
    );
    if (r?.ok) {
      toast.success("Đã lưu kế hoạch.");
      onOpenChange(false);
      router.refresh();
    } else focusFirstInvalid(formRef.current);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-[520px]"
        data-testid="planned-sheet"
      >
        <SheetHeader className="border-b border-border pr-14">
          <SheetTitle className="type-block font-[650] lg:type-block-lg">
            {initial ? "Sửa khoản sắp thu/chi" : "Thêm khoản sắp thu/chi"}
          </SheetTitle>
          <SheetDescription className="sr-only">Khoản tiền vào hoặc ra dự kiến</SheetDescription>
        </SheetHeader>
        <form ref={formRef} noValidate onSubmit={submit} className="flex flex-1 flex-col gap-4 p-4">
          <Field label="Tên khoản" error={firstError(all, "label")}>
            {(p) => (
              <Input
                {...p}
                value={label}
                maxLength={80}
                placeholder="Ví dụ: Tiền nhà"
                onChange={(e) => setLabel(e.target.value)}
                autoFocus
              />
            )}
          </Field>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Thu / Chi</legend>
            <div className="grid grid-cols-2 gap-2">
              {(["out", "in"] as const).map((d) => (
                <label
                  key={d}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-medium",
                    direction === d ? "border-primary bg-accent" : "border-input bg-card",
                  )}
                >
                  <input
                    type="radio"
                    name="planned-direction"
                    checked={direction === d}
                    onChange={() => {
                      setDirection(d);
                      setCategoryId("");
                    }}
                    className="size-4 accent-[var(--primary)]"
                  />
                  {d === "out" ? "Chi" : "Thu"}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Ngày đến hạn" error={firstError(all, "date")}>
              {(p) => <DateInput {...p} className="num" value={date} onValueChange={setDate} />}
            </Field>
            <Field label={money.label("Số tiền")} error={firstError(all, "amount")}>
              {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
            </Field>
          </div>
          <Field label="Tài khoản" error={firstError(all, "accountId")}>
            {(p) => (
              <NativeSelect {...p} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">Chọn tài khoản</option>
                {accounts
                  .filter((a) => !a.archived)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {ACCOUNT_TYPE_UI[a.type].label}
                    </option>
                  ))}
              </NativeSelect>
            )}
          </Field>
          <Field label="Danh mục (không bắt buộc)" error={firstError(all, "categoryId")}>
            {(p) => (
              <NativeSelect
                {...p}
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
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
          {direction === "in" ? (
            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-input bg-card p-3">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-1 size-4 accent-[var(--primary)]"
              />
              <span className="text-sm">
                <span className="block font-medium">Đã xác nhận</span>
                <span className="text-muted-foreground">
                  Bật khi bạn chắc chắn sẽ nhận khoản này.
                </span>
              </span>
            </label>
          ) : null}
          <FormError message={form.formError} />
          <div className="sticky bottom-0 mt-auto flex gap-2 border-t border-border bg-popover pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="hidden sm:inline-flex"
            >
              Hủy
            </Button>
            <Button
              type="submit"
              disabled={form.pending}
              className="flex-1 sm:ml-auto sm:flex-none"
            >
              {form.pending ? "Đang lưu…" : "Lưu kế hoạch"}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
