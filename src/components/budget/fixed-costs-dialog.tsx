"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { SPENDING_GROUP_LABELS } from "@/contracts/defaults";
import type { AccountRef, BudgetPeriodVM, SpendingGroup } from "@/contracts";
import { diffDays } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { useActionForm } from "@/hooks/use-action-form";
import { ALLOWANCE_STEP } from "@/lib/ui/daily-allowance";
import { cn } from "@/lib/utils";
import type { BudgetActions } from "./budget-actions";

type DailyGroup = Exclude<SpendingGroup, "fixed">;

/** D50: lịch trả định kỳ (tiền ra) đang chạy, theo id danh mục chi. */
export type FixedSchedules = Record<
  string,
  { name: string; amount: number; frequencyLabel: string; paused: boolean }[]
>;

interface ScheduleDraft {
  day: string;
  accountId: string;
  amount: string;
  key: string;
}

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
const DAILY_GROUPS: DailyGroup[] = ["essential", "flexible", "one_off"];

/**
 * D48: "Khoản cố định hàng tháng". Tick các danh mục tháng nào cũng mất đúng khoản đó (tiền nhà,
 * điện thoại, gói định kỳ…). Khoản cố định được dành sẵn trong ngân sách và không chia vào
 * "Hôm nay còn tiêu được" (D47). Bỏ tick một danh mục đang cố định thì chọn nhóm mới cho nó.
 */
export function FixedCostsDialog({
  vm,
  action,
  schedules = {},
  accounts = [],
  open,
  onOpenChange,
}: {
  vm: BudgetPeriodVM;
  action: NonNullable<BudgetActions["setSpendingGroups"]>;
  schedules?: FixedSchedules;
  accounts?: AccountRef[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const lines = vm.lines.filter((l) => !l.category.archived);
  const initial = new Map(lines.map((l) => [l.category.id, l.category.spendingGroup]));
  const [fixed, setFixed] = useState<Set<string>>(
    () =>
      new Set(lines.filter((l) => l.category.spendingGroup === "fixed").map((l) => l.category.id)),
  );
  const [fallback, setFallback] = useState<Record<string, DailyGroup>>({});
  const payFrom = accounts.find((a) => a.type === "bank") ?? accounts[0];
  const [drafts, setDrafts] = useState<Record<string, ScheduleDraft>>(() =>
    Object.fromEntries(
      lines.map((l) => [
        l.category.id,
        {
          day: "",
          accountId: payFrom?.id ?? "",
          amount: l.adjustedLimit > 0 ? String(l.adjustedLimit) : "",
          key: crypto.randomUUID(),
        },
      ]),
    ),
  );
  const setDraft = (id: string, patch: Partial<ScheduleDraft>) =>
    setDrafts((d) => ({ ...d, [id]: { ...d[id]!, ...patch } }));
  const needsSchedule = (id: string) => fixed.has(id) && !schedules[id]?.length;
  const newSchedules = lines.flatMap((l) => {
    const id = l.category.id;
    const d = drafts[id];
    const amount = d ? money.read(d.amount) : null;
    if (!needsSchedule(id) || !d?.day || !d.accountId || !amount || amount <= 0) return [];
    return [
      {
        categoryId: id,
        dayOfMonth: Number(d.day),
        accountId: d.accountId,
        amount,
        idempotencyKey: d.key,
      },
    ];
  });

  const groupOf = (id: string): SpendingGroup => {
    if (fixed.has(id)) return "fixed";
    const was = initial.get(id);
    return was && was !== "fixed" ? was : (fallback[id] ?? "essential");
  };
  const changes = lines
    .map((l) => ({ id: l.category.id, spendingGroup: groupOf(l.category.id) }))
    .filter((c) => c.spendingGroup !== initial.get(c.id));

  const fixedTotal = lines
    .filter((l) => fixed.has(l.category.id))
    .reduce((s, l) => s + l.adjustedLimit, 0);
  const dailyTotal = lines
    .filter((l) => !fixed.has(l.category.id))
    .reduce((s, l) => s + Math.max(0, l.adjustedLimit), 0);
  const days = Math.max(1, diffDays(vm.period.start, vm.period.endExclusive));
  const step = ALLOWANCE_STEP[money.currency];
  const perDay = Math.floor(dailyTotal / days / step) * step;

  const toggle = (id: string) =>
    setFixed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Khoản cố định hàng tháng"
      description="Tick các khoản tháng nào cũng mất đúng số đó, như tiền nhà, điện nước, điện thoại, gói định kỳ, rồi đặt ngày trả. Hạn mức của chúng được dành sẵn, không chia vào “Hôm nay còn tiêu được”, và mỗi lần trả hiện ở Dòng tiền. Áp dụng cho mọi kỳ."
      testId="fixed-costs-dialog"
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (changes.length === 0 && newSchedules.length === 0) {
            onOpenChange(false);
            return;
          }
          const r = await form.run((_key, submitMoney) =>
            submitMoney(action, { items: changes, schedules: newSchedules }),
          );
          if (r?.ok) {
            toast.success(
              r.data.schedulesCreated > 0
                ? `Đã lưu. ${r.data.schedulesCreated} khoản đã vào Dòng tiền → Định kỳ.`
                : "Đã lưu khoản cố định hàng tháng.",
            );
            onOpenChange(false);
            router.refresh();
          }
        }}
      >
        {lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có danh mục chi nào.</p>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="fixed-costs-list">
            {lines.map((l) => {
              const id = l.category.id;
              const on = fixed.has(id);
              const wasFixed = initial.get(id) === "fixed";
              return (
                <li
                  key={id}
                  className={cn(
                    "flex flex-col gap-2 rounded-lg border px-3 py-2",
                    on ? "border-primary bg-accent" : "border-input bg-card",
                  )}
                >
                  <label className="flex min-h-11 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0 accent-primary"
                      checked={on}
                      onChange={() => toggle(id)}
                      data-testid={`fixed-${id}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{l.category.name}</span>
                      <span className="num type-caption text-muted-foreground">
                        {on ? "Cố định" : SPENDING_GROUP_LABELS[groupOf(id)]} · hạn mức kỳ này{" "}
                        {money.format(l.adjustedLimit)}
                      </span>
                    </span>
                  </label>
                  {on && schedules[id]?.length ? (
                    <p className="num pl-8 type-caption text-muted-foreground">
                      Đã có lịch trả:{" "}
                      {schedules[id]!.map(
                        (s) =>
                          `${s.frequencyLabel.toLowerCase()} · ${money.format(s.amount)}${s.paused ? " (đang tạm dừng)" : ""}`,
                      ).join("; ")}
                      .{" "}
                      <Link
                        href="/dong-tien?tab=dinh-ky"
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        Sửa ở Dòng tiền
                      </Link>
                    </p>
                  ) : null}
                  {needsSchedule(id) && drafts[id] ? (
                    <div className="flex flex-col gap-2 pl-8" data-testid={`fixed-schedule-${id}`}>
                      <p className="type-caption text-muted-foreground">
                        Đặt ngày trả để khoản này hiện ở Dòng tiền và được trừ trước trong “Còn tiêu
                        được đến kỳ lương”.
                      </p>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        <label className="flex flex-col gap-1 text-xs font-medium">
                          Ngày trả hằng tháng
                          <NativeSelect
                            value={drafts[id]!.day}
                            onChange={(e) => setDraft(id, { day: e.target.value })}
                            data-testid={`fixed-day-${id}`}
                          >
                            <option value="">Chưa đặt</option>
                            {DAYS.map((d) => (
                              <option key={d} value={d}>
                                Ngày {d}
                              </option>
                            ))}
                          </NativeSelect>
                        </label>
                        <label className="flex flex-col gap-1 text-xs font-medium">
                          {money.label("Số tiền")}
                          <MoneyInput
                            value={drafts[id]!.amount}
                            onValueChange={(v) => setDraft(id, { amount: v })}
                          />
                        </label>
                        <label className="col-span-2 flex flex-col gap-1 text-xs font-medium sm:col-span-1">
                          Trả từ
                          <NativeSelect
                            value={drafts[id]!.accountId}
                            onChange={(e) => setDraft(id, { accountId: e.target.value })}
                          >
                            {accounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </NativeSelect>
                        </label>
                      </div>
                      {!drafts[id]!.day ? (
                        <p className="type-caption font-medium text-warning">
                          Chưa đặt ngày: khoản này chưa hiện ở Dòng tiền.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  {!on && wasFixed ? (
                    <label className="flex flex-wrap items-center gap-2 pl-8 text-sm">
                      <span className="text-muted-foreground">Chuyển sang nhóm</span>
                      <NativeSelect
                        className="w-auto"
                        value={fallback[id] ?? "essential"}
                        onChange={(e) =>
                          setFallback((f) => ({ ...f, [id]: e.target.value as DailyGroup }))
                        }
                      >
                        {DAILY_GROUPS.map((g) => (
                          <option key={g} value={g}>
                            {SPENDING_GROUP_LABELS[g]}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        <dl
          className="num grid grid-cols-2 gap-3 rounded-lg bg-muted/60 p-3 text-sm"
          aria-live="polite"
          data-testid="fixed-costs-summary"
        >
          <div>
            <dt className="type-caption text-muted-foreground">Cố định mỗi kỳ</dt>
            <dd className="font-semibold">{money.format(fixedTotal)}</dd>
          </div>
          <div>
            <dt className="type-caption text-muted-foreground">Để tiêu hằng ngày</dt>
            <dd className="font-semibold">
              {money.format(dailyTotal)}
              <span className="block type-caption font-normal text-muted-foreground">
                trung bình {money.format(perDay)}/ngày trong {days} ngày
              </span>
            </dd>
          </div>
        </dl>

        <FormError message={form.formError} />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Hủy
          </Button>
          <Button type="submit" disabled={form.pending} data-testid="fixed-costs-save">
            {form.pending
              ? "Đang lưu…"
              : changes.length + newSchedules.length > 0
                ? `Lưu (${changes.length + newSchedules.length} thay đổi)`
                : "Xong"}
          </Button>
        </div>
      </form>
    </ResponsiveDialog>
  );
}
