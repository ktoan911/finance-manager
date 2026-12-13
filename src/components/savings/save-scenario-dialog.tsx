"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import type { SaveScenarioInput, SavingsCalcInput, SavingsGoalOptionVM } from "@/contracts/savings";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useMoneyEpoch } from "@/components/providers/currency-provider";
import type { Currency } from "@/domain/money";
import { useSavings } from "./savings-context";

export type SaveScenarioAction = (
  input: SaveScenarioInput,
) => Promise<Result<{ id: string; replayed: boolean }>>;

/**
 * "Lưu kịch bản": tên, quỹ mục tiêu (tùy chọn), ghi chú. Mỗi lần mở form một `idempotencyKey`
 * (D5): bấm lại hoặc thử lại khi chưa rõ kết quả không ghi hai bản. Chỉ ghi kịch bản.
 */
export function SaveScenarioDialog({
  open,
  onOpenChange,
  calc,
  computedCurrency,
  goals,
  defaultGoalId,
  summary,
  save,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  calc: SavingsCalcInput;
  computedCurrency: Currency;
  goals: SavingsGoalOptionVM[];
  defaultGoalId: string | null;
  summary: React.ReactNode;
  save: SaveScenarioAction;
}) {
  const router = useRouter();
  const { currency } = useSavings();
  const moneyEpoch = useMoneyEpoch();
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [goalId, setGoalId] = useState(defaultGoalId ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [currencyConflict, setCurrencyConflict] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const currencyError =
    currencyConflict ??
    (computedCurrency !== currency
      ? `Đơn vị tiền của sổ vừa thay đổi. Kiểm tra số tiền theo ${currency} và tính lại.`
      : null);

  function change(o: boolean) {
    if (o) {
      setKey(crypto.randomUUID());
      setErrors({});
      setFormError(null);
      setCurrencyConflict(null);
      setGoalId(defaultGoalId ?? "");
    }
    onOpenChange(o);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (currencyError) return;
    if (name.trim() === "") {
      setErrors({ name: "Nhập tên kịch bản." });
      return;
    }
    start(async () => {
      const res = await save({
        idempotencyKey: key,
        name,
        note: note || null,
        goalId: goalId || null,
        computedCurrency,
        moneyEpoch,
        calc,
      });
      if (!res.ok) {
        if (res.error.code === "CONFLICT" && res.error.details?.reason === "currency_changed") {
          setCurrencyConflict(res.error.message);
          return;
        }
        const fe: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.error.fieldErrors ?? {})) if (v[0]) fe[k] = v[0];
        setErrors(fe);
        setFormError(
          res.error.code === "INTERNAL"
            ? "Chưa biết thao tác đã lưu hay chưa. Thử lại để kiểm tra."
            : "Chưa lưu được kịch bản. Bản tính đang mở vẫn còn.",
        );
        return;
      }
      toast.success("Đã lưu kịch bản.");
      onOpenChange(false);
      setName("");
      setNote("");
      router.refresh();
    });
  }

  function reopenCalculator() {
    // Tải lại từ server để ô nhập dùng đơn vị mới ngay cả khi trang Máy tính đã được tải trước.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/tiet-kiem");
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={change}
      title="Lưu kịch bản"
      testId="save-scenario-dialog"
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Field label="Tên kịch bản" error={errors.name} hint="Ví dụ: Du lịch trong một năm">
          {(p) => (
            <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
          )}
        </Field>
        <Field label="Quỹ mục tiêu (không bắt buộc)" error={errors.goalId}>
          {(p) => (
            <NativeSelect {...p} value={goalId} onChange={(e) => setGoalId(e.target.value)}>
              <option value="">Không liên kết</option>
              {goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <Field label="Ghi chú (không bắt buộc)" error={errors.note}>
          {(p) => (
            <Textarea
              {...p}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
            />
          )}
        </Field>
        <div className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">{summary}</div>
        <p className="text-sm text-muted-foreground">
          Đây là bản tính thử. Lưu kịch bản không thay đổi giao dịch hoặc số dư.
        </p>
        <FormError message={currencyError ?? formError} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => change(false)}>
            Hủy
          </Button>
          {currencyError ? (
            <Button type="button" onClick={reopenCalculator}>
              Về Máy tính để tính lại
            </Button>
          ) : (
            <Button type="submit" disabled={pending}>
              {pending ? "Đang lưu kịch bản…" : "Lưu kịch bản"}
            </Button>
          )}
        </div>
      </form>
    </ResponsiveDialog>
  );
}
