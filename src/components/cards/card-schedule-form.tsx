"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { AccountRef, Result } from "@/contracts";
import type { CardOverviewVM, CardScheduleVM, SetCardScheduleInput } from "@/contracts/wave2";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { nextStatementPeriods, validateCardSchedule } from "@/domain/planning";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { SidePanel } from "@/components/cashflow/w2-ui";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { fmtDate, fmtRange } from "@/lib/ui/format";
import { ACCOUNT_TYPE_UI } from "@/lib/ui/labels";

/** "Cài lịch thẻ" (wave2-spec §3): ngày chốt/trích, tháng trích, tài khoản trả, hiệu lực; xem trước hai kỳ. */
export function CardScheduleForm({
  open,
  onOpenChange,
  cardAccountId,
  current,
  accounts,
  today,
  setCardSchedule,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  cardAccountId: string;
  current: CardScheduleVM | null;
  accounts: AccountRef[];
  today: LocalDate;
  setCardSchedule: (i: SetCardScheduleInput) => Promise<Result<CardOverviewVM>>;
}) {
  const router = useRouter();
  const form = useActionForm();
  const formRef = useRef<HTMLFormElement>(null);
  const [closingDay, setClosingDay] = useState(String(current?.closingDay ?? 15));
  const [paymentDay, setPaymentDay] = useState(String(current?.paymentDay ?? 10));
  const [paymentMonth, setPaymentMonth] = useState<"same_month" | "next_month">(
    current?.paymentMonth ?? "next_month",
  );
  const [paymentAccountId, setPaymentAccountId] = useState(current?.paymentAccount.id ?? "");
  const [effectiveFrom, setEffectiveFrom] = useState<string>(today);
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };

  const schedule = { closingDay: Number(closingDay), paymentDay: Number(paymentDay), paymentMonth };
  const issues = useMemo(
    () => validateCardSchedule(schedule),
    [closingDay, paymentDay, paymentMonth],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  const preview = useMemo(() => {
    if (issues.length || !isLocalDate(effectiveFrom)) return [];
    try {
      return nextStatementPeriods([{ ...schedule, effectiveFrom }], effectiveFrom, 2);
    } catch {
      return [];
    }
  }, [issues, effectiveFrom, closingDay, paymentDay, paymentMonth]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    for (const i of issues) {
      const key = i.code === "closing_day_range" ? "closingDay" : "paymentDay";
      v[key] = [
        i.code.endsWith("range")
          ? "Chọn ngày từ 1 đến 31."
          : "Ngày trích phải sau ngày chốt thực tế của kỳ.",
      ];
    }
    if (!paymentAccountId) v.paymentAccountId = ["Chọn tài khoản thanh toán đang dùng."];
    if (!isLocalDate(effectiveFrom)) v.effectiveFrom = ["Chọn kỳ bắt đầu áp dụng."];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(formRef.current);
    const r = await form.run(() =>
      setCardSchedule({
        cardAccountId,
        closingDay: schedule.closingDay,
        paymentDay: schedule.paymentDay,
        paymentMonth,
        paymentAccountId,
        effectiveFrom: effectiveFrom as LocalDate,
      }),
    );
    if (r?.ok) {
      toast.success("Đã lưu lịch thẻ.");
      onOpenChange(false);
      router.refresh();
    } else focusFirstInvalid(formRef.current);
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title="Cài lịch thẻ"
      testId="card-schedule-form"
    >
      <form ref={formRef} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          Giao dịch mua tính vào ngày mua. Tiền rời tài khoản trả thẻ vào ngày thanh toán. Kỳ sao kê
          tính đến hết ngày chốt.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Ngày chốt sao kê" error={firstError(all, "closingDay")}>
            {(p) => (
              <Input
                {...p}
                type="number"
                inputMode="numeric"
                min={1}
                max={31}
                className="num"
                value={closingDay}
                onChange={(e) => setClosingDay(e.target.value)}
              />
            )}
          </Field>
          <Field label="Ngày trích nợ" error={firstError(all, "paymentDay")}>
            {(p) => (
              <Input
                {...p}
                type="number"
                inputMode="numeric"
                min={1}
                max={31}
                className="num"
                value={paymentDay}
                onChange={(e) => setPaymentDay(e.target.value)}
              />
            )}
          </Field>
          <Field label="Tháng trích">
            {(p) => (
              <NativeSelect
                {...p}
                value={paymentMonth}
                onChange={(e) => setPaymentMonth(e.target.value as "same_month" | "next_month")}
              >
                <option value="same_month">Cùng tháng chốt</option>
                <option value="next_month">Tháng sau</option>
              </NativeSelect>
            )}
          </Field>
          <Field label="Tài khoản trả thẻ" error={firstError(all, "paymentAccountId")}>
            {(p) => (
              <NativeSelect
                {...p}
                value={paymentAccountId}
                onChange={(e) => setPaymentAccountId(e.target.value)}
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
        </div>
        <Field
          label="Hiệu lực từ kỳ"
          hint="Áp cho các kỳ có ngày chốt từ ngày này trở đi."
          error={firstError(all, "effectiveFrom")}
        >
          {(p) => (
            <DateInput
              {...p}
              className="num"
              value={effectiveFrom}
              onValueChange={setEffectiveFrom}
            />
          )}
        </Field>
        <section
          aria-label="Xem trước hai kỳ"
          aria-live="polite"
          className="rounded-lg border border-border bg-muted/40 p-3 text-sm"
          data-testid="card-schedule-preview"
        >
          <h3 className="font-semibold">Xem trước hai kỳ</h3>
          {issues.length ? (
            <p className="mt-1 font-medium text-negative">{issues[0]!.message}</p>
          ) : preview.length ? (
            <ul className="num mt-1 flex flex-col gap-1">
              {preview.map((p) => (
                <li key={p.key}>
                  Sao kê {fmtRange(p.range, today)} · Chốt {fmtDate(p.closeDate, today)} · Trích{" "}
                  {fmtDate(p.paymentDate, today)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-muted-foreground">Nhập ngày chốt và ngày trích để xem trước.</p>
          )}
        </section>
        <FormError message={form.formError} />
        <div className="sticky bottom-0 flex gap-2 border-t border-border bg-popover pt-3">
          <Button
            type="button"
            variant="outline"
            className="hidden sm:inline-flex"
            onClick={() => onOpenChange(false)}
          >
            Hủy
          </Button>
          <Button type="submit" disabled={form.pending} className="flex-1 sm:ml-auto sm:flex-none">
            {form.pending ? "Đang lưu…" : "Lưu lịch thẻ"}
          </Button>
        </div>
      </form>
    </SidePanel>
  );
}
