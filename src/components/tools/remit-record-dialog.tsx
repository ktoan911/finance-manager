"use client";

/**
 * D58: "Đã gửi rồi, chỉ ghi lại" — lần gửi đã chuyển trên app DCOM: ghi luôn số ₫ thật (tỷ giá
 * dịch vụ hoặc số nhà nhận), người nhận và phí bậc, để Tiền ở quê và 扶養控除 không phải đoán.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import type { Result } from "@/contracts";
import type { RecordRemittanceInput } from "@/contracts/tools";
import type { LocalDate } from "@/domain/dates";
import { tierFee, type RemitPlan } from "@/domain/remittance/advisor";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { DateInput } from "@/components/forms/date-input";
import { FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActionForm } from "@/hooks/use-action-form";

export type RecordRemittanceAction = (
  i: RecordRemittanceInput,
) => Promise<Result<{ transactionId: string; receivedVnd: number | null }>>;

const vndText = (n: number) => `${new Intl.NumberFormat("vi-VN").format(Math.round(n))} ₫`;
const num = (s: string) => Number(s.replace(/\s/g, "").replace(",", "."));

export function RemitRecordDialog({
  open,
  onOpenChange,
  plan,
  today,
  defaultAmount,
  accounts,
  defaultAccountId,
  initialServiceRate,
  action,
  defaultRecipientId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  plan: RemitPlan;
  today: LocalDate;
  defaultAmount: number;
  accounts: { id: string; name: string }[];
  defaultAccountId: string | null;
  initialServiceRate: number | null;
  action: RecordRemittanceAction;
  /** D59: người nhận theo lịch của tháng. */
  defaultRecipientId?: string | null | undefined;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const [date, setDate] = useState<string>(today);
  const [amountText, setAmountText] = useState(defaultAmount > 0 ? String(defaultAmount) : "");
  const [accountId, setAccountId] = useState(defaultAccountId ?? accounts[0]?.id ?? "");
  const [service, setService] = useState(plan.service || "");
  const [rateText, setRateText] = useState(
    initialServiceRate ? String(initialServiceRate).replace(".", ",") : "",
  );
  const [vndInput, setVndInput] = useState("");
  const [recipientId, setRecipientId] = useState(
    (defaultRecipientId === undefined ? plan.defaultRecipientId : defaultRecipientId) ?? "",
  );
  const [receiptOk, setReceiptOk] = useState(false);
  const amount = Math.max(0, money.read(amountText) ?? 0);
  const fee = tierFee(plan, amount);
  const [withFee, setWithFee] = useState(true);
  const rate = num(rateText);
  const serviceRate = Number.isFinite(rate) && rate > 0 ? rate : null;
  const vndTyped = Number(vndInput.replace(/[^\d]/g, ""));
  const receivedVnd = vndTyped > 0 ? vndTyped : null;
  const shownVnd = receivedVnd ?? (serviceRate ? Math.round(amount * serviceRate) : null);

  const submit = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      toast.error("Chọn ngày đã gửi.");
      return;
    }
    const r = await form.run((key, submitMoney) =>
      submitMoney(action, {
        idempotencyKey: key,
        accountId,
        date: date as LocalDate,
        amount,
        service: service.trim() || null,
        serviceRate,
        receivedVnd,
        recipientId: recipientId || null,
        receiptOk,
        withFee: fee !== null && fee > 0 && withFee,
      }),
    );
    if (r?.ok) {
      toast.success(
        r.data.receivedVnd
          ? `Đã ghi lần gửi: nhà nhận ${vndText(r.data.receivedVnd)}.`
          : "Đã ghi lần gửi.",
      );
      onOpenChange(false);
      router.refresh();
    }
  };

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Ghi lần đã gửi"
      description="Đã chuyển trên app dịch vụ rồi: ghi lại kèm số ₫ thật."
      testId="remit-record-dialog"
    >
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Số gửi (¥)
            <MoneyInput value={amountText} onValueChange={setAmountText} aria-label="Số gửi" />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Ngày gửi
            <DateInput value={date} onValueChange={setDate} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Gửi đi từ tài khoản
            <NativeSelect value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Dịch vụ
            <Input value={service} maxLength={40} onChange={(e) => setService(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Tỷ giá {service || "dịch vụ"} lúc gửi
            <Input
              inputMode="decimal"
              className="num"
              value={rateText}
              placeholder="160,5"
              aria-label="Tỷ giá dịch vụ lúc gửi"
              onChange={(e) => setRateText(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Hoặc nhà nhận (₫)
            <Input
              inputMode="numeric"
              className="num"
              value={vndInput}
              placeholder="24.075.000"
              aria-label="Số ₫ nhà nhận"
              onChange={(e) => setVndInput(e.target.value)}
            />
          </label>
          {plan.recipients.length > 0 ? (
            <label className="flex flex-col gap-1 text-sm font-medium">
              Người nhận
              <NativeSelect value={recipientId} onChange={(e) => setRecipientId(e.target.value)}>
                <option value="">(Không ghi)</option>
                {plan.recipients.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
          ) : null}
        </div>
        {fee !== null && fee > 0 ? (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5 accent-primary"
              checked={withFee}
              onChange={(e) => setWithFee(e.target.checked)}
            />
            Ghi luôn phí {plan.service || "dịch vụ"} {money.format(fee)} (khoản chi riêng)
          </label>
        ) : null}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-5 accent-primary"
            checked={receiptOk}
            onChange={(e) => setReceiptOk(e.target.checked)}
          />
          Đã có biên lai đủ thông tin (người gửi, người nhận, ngày, số tiền)
        </label>
        <p className="num rounded-xl bg-muted p-3 text-sm">
          {shownVnd
            ? `Nhà nhận ${vndText(shownVnd)} — cộng vào Tiền ở quê theo số này.`
            : "Chưa nhập tỷ giá hoặc số ₫: Tiền ở quê sẽ ước tính theo giá thị trường ngày gửi."}
        </p>
        <FormError message={form.formError} />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Hủy
          </Button>
          <Button
            type="button"
            onClick={submit}
            disabled={form.pending || amount <= 0 || !accountId}
            data-testid="remit-record-save"
          >
            {form.pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            Ghi lần gửi {amount > 0 ? money.format(amount) : ""}
          </Button>
        </div>
      </div>
    </ResponsiveDialog>
  );
}
