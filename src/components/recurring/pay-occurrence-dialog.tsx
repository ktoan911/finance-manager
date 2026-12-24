"use client";

/**
 * D54: "Đã trả" một lần đến hạn: ghi khoản chi (số thực trả, sửa được cho hóa đơn điện/gas…) vào
 * tài khoản và danh mục của lịch, đồng thời khớp kế hoạch để dự báo không trừ hai lần.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import type {
  RecordOccurrenceInput,
  RecurringOccurrenceVM,
  RecurringRuleVM,
} from "@/contracts/wave2";
import type { LocalDate } from "@/domain/dates";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { FormError } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { useActionForm } from "@/hooks/use-action-form";
import { fmtDate } from "@/lib/ui/format";

export function PayOccurrenceDialog({
  rule,
  occurrence,
  today,
  record,
  onOpenChange,
}: {
  rule: RecurringRuleVM;
  occurrence: RecurringOccurrenceVM;
  today: LocalDate;
  record: (i: RecordOccurrenceInput) => Promise<Result<{ transactionId: string; amount: number }>>;
  onOpenChange: (o: boolean) => void;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const [amount, setAmount] = useState(String(occurrence.amount));
  const value = money.read(amount);
  const early = occurrence.date > today;

  const submit = async () => {
    if (!value || value <= 0) return;
    const r = await form.run((_key, submitMoney) =>
      submitMoney(record, {
        ruleId: rule.id,
        originalDate: occurrence.originalDate,
        amount: value,
      }),
    );
    if (r?.ok) {
      toast.success(`Đã ghi ${rule.name} ${money.format(r.data.amount)}.`);
      onOpenChange(false);
      router.refresh();
    }
  };

  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      title={`Đã trả ${rule.name}`}
      description={`Lần ${fmtDate(occurrence.date, today)} · ${occurrence.account.name}${rule.category ? ` · ${rule.category.name}` : ""}`}
      testId="pay-occurrence-dialog"
    >
      <label className="flex flex-col gap-1 text-sm font-medium">
        Số thực trả
        <MoneyInput value={amount} onValueChange={setAmount} aria-label="Số thực trả" />
        <span className="text-xs font-normal text-muted-foreground">
          Hóa đơn mỗi tháng một khác (điện, gas…) thì sửa số này; lịch giữ nguyên.
          {early ? " Trả trước hạn nên ghi vào ngày hôm nay." : ""}
        </span>
      </label>
      {!rule.category ? (
        <p className="text-sm text-warning">
          Lịch chưa có danh mục: vào “Sửa cả chuỗi” chọn danh mục trước.
        </p>
      ) : null}
      <FormError message={form.formError} />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          Thôi
        </Button>
        <Button
          type="button"
          onClick={submit}
          disabled={form.pending || !value || value <= 0 || !rule.category}
        >
          Ghi khoản chi {value ? money.format(value) : ""}
        </Button>
      </div>
    </ResponsiveDialog>
  );
}
