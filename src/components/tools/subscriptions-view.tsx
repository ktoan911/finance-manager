"use client";

/**
 * D38: サブスク — khoản chi định kỳ tự phát hiện từ giao dịch: tổng mỗi tháng/năm, lần gia hạn tới,
 * đánh dấu "không phải サブスク".
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  CalendarClock,
  CalendarPlus,
  EyeOff,
  Repeat,
  TrendingDown,
  TrendingUp,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import type {
  AddSubscriptionToRecurringInput,
  DismissSubscriptionInput,
  SubscriptionItemVM,
  SubscriptionsVM,
} from "@/contracts/tools";
import type { ChangeRecurringAmountInput, RecurringRuleResult } from "@/contracts/wave2";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { FormError } from "@/components/forms/field";
import { StatusPill } from "@/components/cashflow/w2-ui";
import { useActionForm } from "@/hooks/use-action-form";
import { diffDays } from "@/domain/dates";
import type { DetectedSubscription } from "@/domain/subscriptions";
import { useMoney } from "@/components/providers/currency-provider";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

export interface SubscriptionsActions {
  dismissSubscription: (i: DismissSubscriptionInput) => Promise<Result<{ saved: true }>>;
  addSubscriptionToRecurring: (
    i: AddSubscriptionToRecurringInput,
  ) => Promise<Result<{ ruleId: string }>>;
  changeRecurringAmount: (i: ChangeRecurringAmountInput) => Promise<Result<RecurringRuleResult>>;
}

const CADENCE: Record<DetectedSubscription["cadence"], string> = {
  weekly: "Hằng tuần",
  monthly: "Hằng tháng",
  yearly: "Hằng năm",
};

function SubRow({
  s,
  today,
  onToggle,
  onAdd,
  onUpdatePrice,
  dismissed = false,
  pending,
}: {
  s: SubscriptionItemVM;
  today: SubscriptionsVM["today"];
  onToggle: () => void;
  onAdd?: () => void;
  onUpdatePrice?: () => void;
  dismissed?: boolean;
  pending: boolean;
}) {
  const money = useMoney();
  const inDays = diffDays(today, s.nextDate);
  const soon = s.active && inDays >= 0 && inDays <= 3;
  return (
    <li
      data-testid="subscription-row"
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4",
        soon ? "border-warning/50" : "border-border",
        !s.active && "opacity-70",
      )}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-primary">
        <Repeat aria-hidden="true" className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{s.name}</p>
        <p className="text-xs text-muted-foreground">
          {CADENCE[s.cadence]} · {s.count} lần từ {fmtDate(s.firstDate, today)}
          {s.category ? ` · ${s.category}` : ""}
          {s.account ? ` · ${s.account}` : ""}
        </p>
        <p
          className={cn(
            "mt-0.5 flex items-center gap-1 text-xs",
            soon ? "font-semibold text-warning" : "text-muted-foreground",
          )}
        >
          <CalendarClock aria-hidden="true" className="size-3.5" />
          {s.active
            ? inDays < 0
              ? `Lẽ ra gia hạn ${fmtDate(s.nextDate, today)} (chưa thấy giao dịch)`
              : inDays === 0
                ? "Gia hạn hôm nay"
                : `Gia hạn ${fmtDate(s.nextDate, today)} (còn ${inDays} ngày)`
            : `Có vẻ đã dừng (lần cuối ${fmtDate(s.lastDate, today)})`}
        </p>
        {s.previousAmount !== null ? (
          <p
            className={cn(
              "num mt-0.5 flex items-center gap-1 text-xs font-medium",
              s.amount > s.previousAmount ? "text-negative" : "text-positive",
            )}
          >
            {s.amount > s.previousAmount ? (
              <TrendingUp aria-hidden="true" className="size-3.5" />
            ) : (
              <TrendingDown aria-hidden="true" className="size-3.5" />
            )}
            {s.amount > s.previousAmount ? "Tăng giá" : "Giảm giá"} {money.format(s.previousAmount)}{" "}
            → {money.format(s.amount)} từ lần {fmtDate(s.lastDate, today)}
          </p>
        ) : null}
        {s.rule ? (
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <StatusPill tone="positive">Đã có trong Định kỳ</StatusPill>
            {s.rule.autoRecord ? <StatusPill tone="neutral">Tự ghi</StatusPill> : null}
            {s.rule.amount !== s.amount && !dismissed && onUpdatePrice ? (
              <span className="num flex flex-wrap items-center gap-1.5 text-xs text-warning">
                Lịch đang {money.format(s.rule.amount)}, lần trả gần nhất {money.format(s.amount)}.
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-9"
                  disabled={pending}
                  onClick={onUpdatePrice}
                  data-testid="subscription-update-price"
                >
                  Cập nhật lịch thành {money.format(s.amount)}
                </Button>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="text-right">
        <p className="num text-lg font-bold">{money.format(s.amount)}</p>
        <p className="num text-xs text-muted-foreground">{money.format(s.yearlyCost)}/năm</p>
      </div>
      {!s.rule && s.active && !dismissed && onAdd ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onAdd}
          disabled={pending}
          data-testid="subscription-add-recurring"
        >
          <CalendarPlus aria-hidden="true" className="size-4" />
          Thêm vào Định kỳ
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onToggle}
        disabled={pending}
        aria-label={dismissed ? `Hiện lại ${s.name}` : `${s.name} không phải サブスク`}
      >
        {dismissed ? (
          <Undo2 aria-hidden="true" className="size-4" />
        ) : (
          <EyeOff aria-hidden="true" className="size-4" />
        )}
        {dismissed ? "Hiện lại" : "Không phải"}
      </Button>
    </li>
  );
}

export function SubscriptionsView({
  vm,
  actions,
}: {
  vm: SubscriptionsVM;
  actions: SubscriptionsActions;
}) {
  const money = useMoney();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [showDismissed, setShowDismissed] = useState(false);
  const form = useActionForm();
  const [adding, setAdding] = useState<SubscriptionItemVM | null>(null);
  const [autoRecord, setAutoRecord] = useState(true);

  const add = async () => {
    if (!adding) return;
    const r = await form.run((key, submitMoney) =>
      submitMoney(actions.addSubscriptionToRecurring, {
        idempotencyKey: key,
        key: adding.key,
        autoRecord: autoRecord && adding.category !== null,
      }),
    );
    if (r?.ok) {
      toast.success(`Đã thêm ${adding.name} vào Dòng tiền → Định kỳ.`);
      setAdding(null);
      router.refresh();
    }
  };
  const updatePrice = (s: SubscriptionItemVM) =>
    startTransition(async () => {
      if (!s.rule) return;
      const ruleId = s.rule.id;
      const r = await form.run((key, submitMoney) =>
        submitMoney(actions.changeRecurringAmount, {
          idempotencyKey: key,
          ruleId,
          amount: s.amount,
        }),
      );
      if (r?.ok) {
        toast.success(`Từ lần tới, ${s.name} tính ${money.format(s.amount)}.`);
        router.refresh();
      } else if (r && !r.ok) toast.error(r.error.message);
    });
  const active = vm.items.filter((s) => s.active);
  const stopped = vm.items.filter((s) => !s.active);

  const toggle = (key: string, dismissed: boolean) =>
    startTransition(async () => {
      const r = await actions.dismissSubscription({ key, dismissed });
      if (!r.ok) toast.error(r.error.message);
      else router.refresh();
    });

  return (
    <div className="flex flex-col gap-5">
      {adding ? (
        <ResponsiveDialog
          open
          onOpenChange={(o) => !o && setAdding(null)}
          title={`Thêm ${adding.name} vào Định kỳ`}
          description="Lịch xuất hiện ở Dòng tiền → Định kỳ và vào dự báo số dư."
          testId="subscription-add-dialog"
        >
          <dl className="num grid grid-cols-2 gap-2 rounded-xl bg-muted p-3 text-sm">
            <dt className="text-muted-foreground">Số tiền</dt>
            <dd className="text-right font-semibold">{money.format(adding.amount)}</dd>
            <dt className="text-muted-foreground">Chu kỳ</dt>
            <dd className="text-right">{CADENCE[adding.cadence]}</dd>
            <dt className="text-muted-foreground">Lần tới</dt>
            <dd className="text-right">{fmtDate(adding.nextDate, vm.today)}</dd>
            <dt className="text-muted-foreground">Tài khoản</dt>
            <dd className="text-right">{adding.account ?? "Tài khoản đầu tiên"}</dd>
            <dt className="text-muted-foreground">Danh mục</dt>
            <dd className="text-right">{adding.category ?? "Chưa có"}</dd>
          </dl>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-5 accent-primary"
              checked={autoRecord && adding.category !== null}
              disabled={adding.category === null}
              onChange={(e) => setAutoRecord(e.target.checked)}
            />
            <span>
              <span className="font-medium">Tự ghi khi đến hạn</span>
              <span className="block text-xs text-muted-foreground">
                {adding.category === null
                  ? "Cần danh mục: sau khi thêm, vào Định kỳ chọn danh mục rồi bật tự ghi."
                  : "8:00 sáng ngày trả, app tự ghi khoản chi này và báo về điện thoại. Sai thì sửa/xóa ở Giao dịch."}
              </span>
            </span>
          </label>
          <FormError message={form.formError} />
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setAdding(null)}>
              Thôi
            </Button>
            <Button type="button" onClick={add} disabled={form.pending}>
              Thêm vào Định kỳ
            </Button>
          </div>
        </ResponsiveDialog>
      ) : null}
      <section className="flex flex-col gap-4 rounded-2xl border border-primary/30 bg-linear-to-br from-primary/15 via-accent/30 to-card p-5 lg:p-7">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">サブスク · Khoản trả định kỳ</h1>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            Tự tìm từ giao dịch 13 tháng gần nhất: cùng tên, cùng số tiền, trả đều mỗi
            tuần/tháng/năm. Tối 21:00 nhắc trước 3 ngày khi sắp gia hạn (nếu bật báo về điện thoại).
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          <div className="rounded-xl bg-card/90 p-3 shadow-xs">
            <p className="text-xs text-muted-foreground">Mỗi tháng</p>
            <p className="num text-2xl font-bold">{money.format(vm.monthlyTotal)}</p>
          </div>
          <div className="rounded-xl bg-card/90 p-3 shadow-xs">
            <p className="text-xs text-muted-foreground">Mỗi năm</p>
            <p className="num text-2xl font-bold">{money.format(vm.yearlyTotal)}</p>
          </div>
        </div>
      </section>

      {vm.items.length === 0 ? (
        <Notice title="Chưa thấy khoản định kỳ nào">
          Cần ít nhất 3 lần trả hằng tháng (hoặc 2 lần hằng năm) cùng tên cửa hàng/ghi chú. Khi ghi
          giao dịch, điền tên cửa hàng giống nhau (ví dụ “Netflix”) để app nhận ra.
        </Notice>
      ) : null}

      {active.length > 0 ? (
        <section aria-label="Đang trả" className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-muted-foreground">
            Đang trả ({active.length})
          </h2>
          <ul className="flex flex-col gap-2">
            {active.map((s) => (
              <SubRow
                key={s.key}
                s={s}
                today={vm.today}
                pending={pending || form.pending}
                onToggle={() => toggle(s.key, true)}
                onAdd={() => {
                  setAutoRecord(s.category !== null);
                  setAdding(s);
                }}
                onUpdatePrice={() => updatePrice(s)}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {stopped.length > 0 ? (
        <section aria-label="Có vẻ đã dừng" className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-muted-foreground">
            Có vẻ đã dừng ({stopped.length})
          </h2>
          <ul className="flex flex-col gap-2">
            {stopped.map((s) => (
              <SubRow
                key={s.key}
                s={s}
                today={vm.today}
                pending={pending}
                onToggle={() => toggle(s.key, true)}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {vm.dismissed.length > 0 ? (
        <section className="flex flex-col gap-2">
          <Button
            type="button"
            variant="ghost"
            className="self-start"
            onClick={() => setShowDismissed((v) => !v)}
            aria-expanded={showDismissed}
          >
            {showDismissed ? "Ẩn" : "Xem"} {vm.dismissed.length} khoản đã đánh dấu “không phải”
          </Button>
          {showDismissed ? (
            <ul className="flex flex-col gap-2">
              {vm.dismissed.map((s) => (
                <SubRow
                  key={s.key}
                  s={s}
                  today={vm.today}
                  dismissed
                  pending={pending}
                  onToggle={() => toggle(s.key, false)}
                />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
