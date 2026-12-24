"use client";

/**
 * D54 · B2: khoản chi vừa ghi làm danh mục âm ⇒ hỏi ngay: bù từ danh mục còn dư, từ Tiết kiệm tự do
 * (lấn quỹ khẩn cấp thì hỏi lý do như mọi chỗ khác), hay để âm tới ngày lương.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { OverspendPromptVM, Result } from "@/contracts";
import type { AdjustBudgetInput, TransferBudgetInput } from "@/contracts/inputs/budget";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { FormError } from "@/components/forms/field";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { useActionForm } from "@/hooks/use-action-form";
import { cn } from "@/lib/utils";

export interface OverspendActions {
  transferBudget: (i: TransferBudgetInput) => Promise<Result<unknown>>;
  adjustBudget: (i: AdjustBudgetInput) => Promise<Result<unknown>>;
}

type Choice = { kind: "category"; id: string } | { kind: "savings" } | { kind: "leave" };

export function OverspendPrompt({
  vm,
  actions,
  onClose,
}: {
  vm: OverspendPromptVM;
  actions: OverspendActions;
  onClose: () => void;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const donor = vm.donors.find((d) => d.remaining >= vm.over) ?? vm.donors[0];
  const [choice, setChoice] = useState<Choice>(
    donor ? { kind: "category", id: donor.id } : { kind: "savings" },
  );
  const name = vm.category.name;

  const coverFrom = (id: string) =>
    Math.min(vm.over, vm.donors.find((d) => d.id === id)?.remaining ?? 0);
  const intoReserve = Math.min(vm.free.reserve, Math.max(0, vm.over - vm.free.spendable));

  const submit = async () => {
    if (choice.kind === "leave") {
      onClose();
      return;
    }
    const r =
      choice.kind === "category"
        ? await form.run((key, submitMoney) =>
            submitMoney(actions.transferBudget, {
              idempotencyKey: key,
              periodStart: vm.periodStart,
              fromCategoryId: choice.id,
              toCategoryId: vm.category.id,
              amount: coverFrom(choice.id),
              reason: `Bù chi lố ${name}`,
              dryRun: false,
            }),
          )
        : await form.run((key, submitMoney) =>
            submitMoney(actions.adjustBudget, {
              idempotencyKey: key,
              periodStart: vm.periodStart,
              categoryId: vm.category.id,
              delta: vm.over,
              reason: "Bù chi lố từ Tiết kiệm tự do",
            }),
          );
    if (r?.ok) {
      toast.success(
        choice.kind === "category"
          ? `Đã bù ${name} ${money.format(coverFrom(choice.id))} từ ${vm.donors.find((d) => d.id === choice.id)?.name}.`
          : `Đã bù ${name} ${money.format(vm.over)} từ Tiết kiệm tự do.`,
      );
      onClose();
      router.refresh();
    }
  };

  const options: { choice: Choice; title: string; hint: string; testId: string }[] = [
    ...vm.donors.map((d) => ({
      choice: { kind: "category" as const, id: d.id },
      title: `Lấy từ ${d.name}`,
      hint:
        d.remaining >= vm.over
          ? `${d.name} còn ${money.format(d.remaining)}, sau khi bù còn ${money.format(d.remaining - vm.over)}.`
          : `${d.name} chỉ còn ${money.format(d.remaining)}: bù được một phần, ${name} vẫn âm ${money.format(vm.over - d.remaining)}.`,
      testId: `overspend-from-${d.id}`,
    })),
    {
      choice: { kind: "savings" },
      title: "Lấy từ Tiết kiệm tự do",
      hint:
        intoReserve > 0
          ? `Dùng tự do còn ${money.format(Math.max(0, vm.free.spendable))}: sẽ lấn quỹ khẩn cấp ${money.format(intoReserve)}, app sẽ hỏi lý do.`
          : `Tiết kiệm tự do còn ${money.format(vm.free.available)}, sau khi bù còn ${money.format(vm.free.available - vm.over)}.`,
      testId: "overspend-from-savings",
    },
    {
      choice: { kind: "leave" },
      title: "Để âm tới ngày lương",
      hint: "Không bù bây giờ; cuối kỳ phần âm trừ vào Tiết kiệm tự do khi chốt kỳ.",
      testId: "overspend-leave",
    },
  ];
  const same = (a: Choice, b: Choice) =>
    a.kind === b.kind && (a.kind !== "category" || (b.kind === "category" && a.id === b.id));

  return (
    <ResponsiveDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${name} đang âm ${money.format(vm.over)}`}
      description="Khoản vừa ghi vượt hạn mức. Bù luôn từ đâu?"
      testId="overspend-prompt"
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Chọn cách bù</legend>
        {options.map((o) => (
          <label
            key={o.testId}
            data-testid={o.testId}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-lg border p-3",
              same(choice, o.choice) ? "border-primary bg-accent" : "border-input bg-card",
            )}
          >
            <input
              type="radio"
              name="overspend-choice"
              checked={same(choice, o.choice)}
              onChange={() => setChoice(o.choice)}
              className="mt-0.5 size-4 accent-[var(--primary)]"
            />
            <span className="flex flex-col">
              <span className="text-sm font-semibold">{o.title}</span>
              <span className="num text-xs text-muted-foreground">{o.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <FormError message={form.formError} />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onClose}>
          Để sau
        </Button>
        <Button type="button" onClick={submit} disabled={form.pending}>
          {choice.kind === "leave" ? "Để âm" : "Bù ngay"}
        </Button>
      </div>
    </ResponsiveDialog>
  );
}
