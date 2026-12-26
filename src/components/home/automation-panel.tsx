"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Copy, HandCoins, PiggyBank, Receipt, RefreshCcw, TrendingUp } from "lucide-react";
import type { AutomationVM } from "@/contracts/automation";
import type { CreateTransactionInput, Result, TransactionResult } from "@/contracts";
import type { LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { MoneyInput } from "@/components/forms/money-input";
import { Notice } from "@/components/states/notice";
import { useMoney } from "@/components/providers/currency-provider";
import { useActionForm } from "@/hooks/use-action-form";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

export interface AutomationPanelActions {
  createTransaction: (input: CreateTransactionInput) => Promise<Result<TransactionResult>>;
  markQuickCheckDone: () => Promise<Result<{ date: string }>>;
}

const cardClass = "flex flex-col gap-2 rounded-xl border border-border bg-card p-3 lg:p-4";
const linkClass =
  "inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline";

/** C1: một cảnh báo thiếu tiền ở tài khoản bị trừ tự động. */
export function DebitWarningNotices({
  warnings,
  today,
}: {
  warnings: AutomationVM["debitWarnings"];
  today: LocalDate;
}) {
  const money = useMoney();
  if (warnings.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="debit-warnings">
      {warnings.map((w) => {
        const href = w.suggestFrom
          ? `?ai=1&form=transfer&fromAccountId=${encodeURIComponent(w.suggestFrom.accountId)}&toAccountId=${encodeURIComponent(w.accountId)}&amount=${w.shortBy}&note=${encodeURIComponent(`Chuẩn bị ${w.dueLabel}`)}`
          : null;
        return (
          <Notice
            key={w.accountId}
            tone="negative"
            title={`${w.accountName} sắp thiếu ${money.format(w.shortBy)} ${w.daysUntil === 0 ? "hôm nay" : `ngày ${fmtDate(w.date, today)}`}`}
            action={
              href ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={href}>Ghi chuyển khoản</Link>
                </Button>
              ) : undefined
            }
          >
            <span className="num">
              {w.dueLabel} {money.format(w.dueAmount)} trừ ngày {fmtDate(w.date, today)}; số dư dự
              kiến còn {money.format(w.balanceAfter)}.{" "}
              {w.suggestFrom
                ? `Chuyển ${money.format(w.shortBy)} từ ${w.suggestFrom.accountName} trước ngày đó.`
                : "Nạp thêm tiền vào tài khoản này trước ngày đó."}
            </span>
          </Notice>
        );
      })}
    </div>
  );
}

/** D57/D58: nhắc gửi về nhà sau khi bấm Nhận lương ở Trang chủ. */
export function RemitHint({ r }: { r: NonNullable<AutomationVM["remittance"]> }) {
  const money = useMoney();
  const left = Math.max(0, r.target - r.sentJpy);
  const rateFmt = (n: number) => n.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
  return (
    <section className={cardClass} data-testid="remit-hint">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <TrendingUp aria-hidden="true" className="size-4 text-positive" />
        {r.payLate
          ? "Lương về chưa?"
          : r.status === "last_day"
            ? "Hôm nay là ngày cuối khung gửi về nhà"
            : r.status === "overdue"
              ? "Tháng này chưa gửi về nhà"
              : "Đến lịch gửi về nhà"}
      </p>
      <p className="num text-sm text-muted-foreground">{r.headline}</p>
      {r.payLate ? null : (
        <p className="num text-sm">
          Gửi <strong>{money.format(left)}</strong> trong một lệnh
          {r.threshold ? (
            <>
              {" "}
              · {r.service} báo từ <strong>{rateFmt(r.threshold)} ₫</strong> trở lên thì chuyển
            </>
          ) : null}
        </p>
      )}
      {!r.payLate && r.plannedRecipient ? (
        <p className="text-sm">
          Gửi cho <strong>{r.plannedRecipient}</strong> (lịch 扶養控除)
        </p>
      ) : null}
      {r.funds && r.funds.short > 0 ? (
        <p className="num text-sm font-medium text-warning" data-testid="remit-hint-funds">
          {r.funds.accountName} chỉ còn {money.format(r.funds.lowest)} sau các khoản sắp trừ: thiếu{" "}
          {money.format(r.funds.short)} cho lệnh {money.format(r.funds.need)} (gồm phí).
        </p>
      ) : null}
      <Link href="/gui-ve-nha" className={cn(linkClass, "self-start")}>
        Kiểm tra tỷ giá dịch vụ và gửi
      </Link>
    </section>
  );
}

/** E2: một tài khoản trong đối soát nhanh. */
function QuickCheckRow({
  account,
  today,
  createTransaction,
}: {
  account: NonNullable<AutomationVM["quickCheck"]>["accounts"][number];
  today: LocalDate;
  createTransaction: AutomationPanelActions["createTransaction"];
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const [actual, setActual] = useState("");
  const [done, setDone] = useState(false);
  const value = money.read(actual, true);
  const diff = value === null ? null : value - account.balance;
  return (
    <li className="flex flex-col gap-1.5 border-b border-border pb-2 last:border-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{account.name}</span>
        <span className="num text-xs text-muted-foreground">
          Trong sổ {money.format(account.balance)}
        </span>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <span className="shrink-0 text-muted-foreground">Số dư thật</span>
        <MoneyInput
          value={actual}
          onValueChange={setActual}
          allowNegative
          aria-label={`Số dư thật của ${account.name}`}
        />
      </label>
      {diff === null || done ? (
        done ? (
          <p className="text-xs font-medium text-positive">Đã ghi điều chỉnh.</p>
        ) : null
      ) : diff === 0 ? (
        <p className="text-xs font-medium text-positive">Khớp với sổ.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className={cn("num font-medium", diff < 0 ? "text-negative" : "text-positive")}>
            Lệch {money.format(diff, { sign: "always" })}.
          </span>
          <span className="text-muted-foreground">
            {diff < 0 ? "Có thể có khoản chi chưa ghi." : "Có thể có khoản thu chưa ghi."}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={form.pending}
            onClick={async () => {
              const r = await form.run((key, submitMoney) =>
                submitMoney(createTransaction, {
                  idempotencyKey: key,
                  type: "adjustment",
                  date: today,
                  accountId: account.id,
                  amount: diff,
                  note: "Đối soát nhanh",
                }),
              );
              if (r?.ok) {
                setDone(true);
                router.refresh();
              }
            }}
          >
            Ghi điều chỉnh {money.format(diff, { sign: "always" })}
          </Button>
          <Link
            href={`?ai=1&form=transaction&accountId=${encodeURIComponent(account.id)}&amount=${Math.abs(diff)}&type=${diff < 0 ? "expense" : "income"}`}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Ghi khoản đã quên
          </Link>
        </div>
      )}
      {form.formError ? <p className="text-xs text-negative">{form.formError}</p> : null}
    </li>
  );
}

/**
 * D51: dải tự động ở Trang chủ: C1 cảnh báo thiếu tiền, E4 nhắc đòi tiền, E3 phí, D5 tỷ giá tốt,
 * E2 đối soát nhanh. Không có gì để nói thì không vẽ.
 */
export function AutomationPanel({
  vm,
  actions,
  className,
}: {
  vm: AutomationVM;
  actions: AutomationPanelActions;
  className?: string;
}) {
  const money = useMoney();
  const router = useRouter();
  const [checkPending, setCheckPending] = useState(false);
  const today = vm.today;
  const showRemit = vm.remittance !== null && vm.remittance.good;
  const showCheck =
    vm.quickCheck !== null && vm.quickCheck.due && vm.quickCheck.accounts.length > 0;
  const empty =
    vm.debitWarnings.length === 0 &&
    vm.debts.length === 0 &&
    !vm.fees &&
    !showRemit &&
    !showCheck &&
    vm.maturing.length === 0;
  if (empty) return null;

  const finishCheck = async () => {
    setCheckPending(true);
    try {
      const r = await actions.markQuickCheckDone();
      if (r.ok) {
        toast.success("Đã đối soát. Tuần sau app hỏi lại.");
        router.refresh();
      } else toast.error(r.error.message);
    } finally {
      setCheckPending(false);
    }
  };

  return (
    <div className={cn("flex flex-col gap-3", className)} data-testid="automation-panel">
      <DebitWarningNotices warnings={vm.debitWarnings} today={today} />

      {vm.maturing.length > 0 ? (
        <section className={cardClass} data-testid="book-maturity">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <PiggyBank aria-hidden="true" className="size-4 text-muted-foreground" />
            Sổ gửi đáo hạn
          </p>
          <ul className="flex flex-col gap-1">
            {vm.maturing.map((b) => (
              <li key={b.id} className="num text-sm">
                <strong className="font-semibold">{b.name}</strong>{" "}
                {b.daysLeft > 0
                  ? `đáo hạn ${fmtDate(b.maturityDate, today)} (còn ${b.daysLeft} ngày)`
                  : b.daysLeft === 0
                    ? "đáo hạn hôm nay"
                    : `đã đáo hạn ${fmtDate(b.maturityDate, today)}, chưa rút`}
                : nhận {money.format(b.payoutAtMaturity)} (lãi {money.format(b.interest)})
              </li>
            ))}
          </ul>
          <Link href="/tiet-kiem#so-gui" className={linkClass}>
            Tái tục hoặc rút ở Tiết kiệm
          </Link>
        </section>
      ) : null}

      {vm.debts.length > 0 ? (
        <section className={cardClass} data-testid="debt-reminders">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <HandCoins aria-hidden="true" className="size-4 text-muted-foreground" />
            Chưa nhận lại tiền chi hộ
          </p>
          <ul className="flex flex-col">
            {vm.debts.slice(0, 4).map((d) => (
              <li key={d.personId} className="flex flex-wrap items-center justify-between gap-2">
                <span className="num text-sm">
                  <strong className="font-semibold">{d.personName}</strong> còn{" "}
                  {money.format(d.total)} · {d.daysWaiting} ngày
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(d.message);
                      toast.success(`Đã chép tin nhắn cho ${d.personName}. Dán vào LINE để gửi.`);
                    } catch {
                      toast.error("Không chép được. Mở Chi hộ để xem chi tiết.");
                    }
                  }}
                >
                  <Copy aria-hidden="true" />
                  Chép tin nhắn
                </Button>
              </li>
            ))}
          </ul>
          <Link href="/nguoi" className={cn(linkClass, "self-start")}>
            Mở Chi hộ
          </Link>
        </section>
      ) : null}

      {vm.fees ? (
        <section className={cardClass} data-testid="fee-summary">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Receipt aria-hidden="true" className="size-4 text-muted-foreground" />
            Phí ATM, chuyển khoản tháng này
          </p>
          <p className="num text-sm text-muted-foreground">
            <strong className="text-foreground">{money.format(vm.fees.total)}</strong> ·{" "}
            {vm.fees.count} lần
            {vm.fees.previousCount > 0
              ? ` (tháng trước ${money.format(vm.fees.previousTotal)}, ${vm.fees.previousCount} lần)`
              : ""}
            . Rút ít lần hơn hoặc dùng giờ, cây ATM miễn phí của ngân hàng bạn để bớt khoản này.
          </p>
        </section>
      ) : null}

      {showRemit ? <RemitHint r={vm.remittance!} /> : null}

      {showCheck ? (
        <section className={cardClass} data-testid="quick-check">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <RefreshCcw aria-hidden="true" className="size-4 text-muted-foreground" />
            Đối soát nhanh tuần này
          </p>
          <p className="text-xs text-muted-foreground">
            Nhập số dư thật đang thấy ở ngân hàng, ví, thẻ IC. Lệch thì ghi điều chỉnh hoặc thêm
            khoản đã quên.
            {vm.quickCheck!.lastDate
              ? ` Lần trước: ${fmtDate(vm.quickCheck!.lastDate, today)}.`
              : ""}
          </p>
          <ul className="flex flex-col gap-2">
            {vm.quickCheck!.accounts.map((a) => (
              <QuickCheckRow
                key={a.id}
                account={a}
                today={today}
                createTransaction={actions.createTransaction}
              />
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={checkPending} onClick={finishCheck}>
              Xong
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={checkPending}
              onClick={finishCheck}
            >
              Để tuần sau
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
