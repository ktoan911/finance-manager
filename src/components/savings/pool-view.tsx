"use client";

/**
 * D33/D44: Tiết kiệm → Tổng & sổ gửi. Tiết kiệm tự do = tổng số dư tài khoản − ngân sách kỳ này
 * còn lại − quỹ mục tiêu (cách tính hiện từng dòng), sổ gửi ngân hàng (khoản riêng, lãi nhập gốc,
 * giá trị tương lai) và bổ sung/lấy ra qua tài khoản. Số liệu do server tính.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import {
  SAVINGS_BOOK_COMPOUNDING_LABELS,
  SAVINGS_BOOK_COMPOUNDINGS,
  SAVINGS_BOOK_TAX_LABELS,
  type AdjustSavingsInput,
  type LinkSavingsAdjustmentInput,
  type CloseSavingsBookInput,
  type DeleteSavingsBookInput,
  type EmergencyWithdrawInput,
  type EmergencyWithdrawResult,
  type OpenSavingsBookInput,
  type RenewSavingsBookInput,
  type SavingsAdjustmentResult,
  type SavingsBookResult,
  type SavingsBookTaxProfileKey,
  type SavingsBookVM,
  type SavingsPoolVM,
} from "@/contracts/savings-pool";
import { diffDays, isLocalDate, type LocalDate } from "@/domain/dates";
import { formatRatePpm, parseRatePercentInput, type Compounding } from "@/domain/savings";
import { savingsBookProjections, savingsBookValue } from "@/domain/savings-pool";
import { ChipGroup, SidePanel } from "@/components/cashflow/w2-ui";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { fmtDate, fmtRange } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

export interface SavingsPoolActions {
  openSavingsBook: (i: OpenSavingsBookInput) => Promise<Result<SavingsBookResult>>;
  closeSavingsBook: (i: CloseSavingsBookInput) => Promise<Result<SavingsBookResult>>;
  deleteSavingsBook: (i: DeleteSavingsBookInput) => Promise<Result<SavingsBookResult>>;
  adjustSavings: (i: AdjustSavingsInput) => Promise<Result<SavingsAdjustmentResult>>;
  linkSavingsAdjustment: (
    i: LinkSavingsAdjustmentInput,
  ) => Promise<Result<SavingsAdjustmentResult>>;
  emergencyWithdraw: (i: EmergencyWithdrawInput) => Promise<Result<EmergencyWithdrawResult>>;
  /** D55: rút đúng ngày đáo hạn và mở sổ mới cùng kỳ hạn. */
  renewSavingsBook?: (
    i: RenewSavingsBookInput,
  ) => Promise<Result<{ newId: string; principal: number; maturityDate: string }>>;
}

const horizonLabel = (months: number) =>
  months % 12 === 0 ? `${months / 12} năm` : `${months} tháng`;

export function SavingsPoolView({
  vm,
  actions,
  defaultTax,
}: {
  vm: SavingsPoolVM;
  actions: SavingsPoolActions;
  defaultTax: SavingsBookTaxProfileKey;
}) {
  const money = useMoney();
  const [openBook, setOpenBook] = useState(false);
  const [adjust, setAdjust] = useState(false);
  const [linking, setLinking] = useState<SavingsPoolVM["adjustments"][number] | null>(null);
  const [emergency, setEmergency] = useState(false);
  const [closing, setClosing] = useState<SavingsBookVM | null>(null);
  const [deleting, setDeleting] = useState<SavingsBookVM | null>(null);
  // D55: tái tục sổ đã đáo hạn.
  const router = useRouter();
  const renewForm = useActionForm();
  const renew = async (book: SavingsBookVM) => {
    const action = actions.renewSavingsBook;
    if (!action) return;
    const r = await renewForm.run((key, submitMoney) =>
      submitMoney(action, { id: book.id, idempotencyKey: key }),
    );
    if (r?.ok)
      toast.success(
        `Đã tái tục ${book.name}: gốc mới ${money.format(r.data.principal)}, đáo hạn ${fmtDate(r.data.maturityDate as LocalDate, vm.today)}.`,
      );
    else if (r && !r.ok) toast.error(r.error.message);
    router.refresh();
  };
  const b = vm.breakdown;
  const cur = b.currentPeriod;

  const rows: { label: React.ReactNode; value: number; hint?: string }[] = [
    {
      label: (
        <Link href="/tai-khoan" className="underline underline-offset-2">
          Tổng số dư tài khoản
        </Link>
      ),
      value: b.accountsTotal,
      hint:
        b.accounts.length > 0
          ? b.accounts.map((a) => `${a.name} ${money.format(a.balance)}`).join(" · ")
          : "Chưa có tài khoản nào",
    },
    ...(cur
      ? [
          {
            label: (
              <Link href="/ngan-sach" className="underline underline-offset-2">
                {`Ngân sách kỳ này còn lại (${fmtRange({ start: cur.start, endExclusive: cur.endExclusive }, vm.today)})`}
              </Link>
            ),
            value: -cur.remaining,
            hint: [
              `Hạn mức ${money.format(cur.limits)} − đã chi đến hôm nay ${money.format(cur.spent)}`,
              cur.scheduledSpent !== 0
                ? `${money.format(cur.scheduledSpent)} chi đã ghi cho ngày sau vẫn tính là đã dành (tiền chưa rời tài khoản)`
                : null,
              cur.advancedFromNext > 0
                ? `không tính ${money.format(cur.advancedFromNext)} ứng từ tháng sau`
                : null,
              cur.overspent > 0
                ? `gồm ${money.format(cur.overspent)} chi lố đang để âm tới ngày lương`
                : null,
            ]
              .filter(Boolean)
              .join("; "),
          },
        ]
      : []),
    ...(b.goalsHeld !== 0
      ? [
          {
            label: (
              <Link href="/quy-muc-tieu" className="underline underline-offset-2">
                Đang giữ trong quỹ mục tiêu
              </Link>
            ),
            value: -b.goalsHeld,
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-5">
      <section
        aria-label="Số tiền tiết kiệm"
        data-testid="savings-hero"
        className="overflow-hidden rounded-2xl border border-primary/30 bg-linear-to-br from-primary/15 via-accent/30 to-card"
      >
        <div className="flex flex-col gap-5 p-5 lg:p-7">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0" data-testid="savings-pool-available">
              <p className="text-sm font-semibold tracking-wide text-primary uppercase">
                Tiết kiệm tự do
              </p>
              <p
                className={cn(
                  "num text-4xl leading-tight font-bold tracking-tight sm:text-5xl",
                  vm.available < 0 && "text-negative",
                )}
              >
                {money.format(vm.available)}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Tiền trong tài khoản chưa dành cho ngân sách kỳ này hay quỹ mục tiêu.
              </p>
              <p className="num mt-1 text-sm" data-testid="savings-emergency-reserve">
                <span className="font-semibold">
                  Dùng tự do {money.format(vm.emergency.spendable)}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  · quỹ khẩn cấp {vm.emergency.pct}% = {money.format(vm.emergency.reserve)} (dùng
                  tới phải ghi lý do)
                </span>
              </p>
            </div>
            <div className="text-left sm:text-right" data-testid="savings-pool-total">
              <p className="text-xs font-medium text-muted-foreground">
                Tự do + quỹ mục tiêu + sổ gửi
              </p>
              <p className="num text-2xl font-semibold">{money.format(vm.totalWithBooks)}</p>
            </div>
          </div>

          {vm.books.length > 0 ? (
            <ul
              className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
              aria-label="Tiền trong từng sổ"
            >
              {vm.books.map((book) => {
                const oneYear = book.projections.find((p) => p.months === 12);
                return (
                  <li key={book.id}>
                    <a
                      href={`#so-${book.id}`}
                      className="flex h-full flex-col gap-1 rounded-xl border border-border bg-card/90 p-4 shadow-sm transition hover:border-primary/50"
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold">{book.name}</span>
                        <span className="num shrink-0 rounded-full bg-accent px-2 py-0.5 text-xs font-medium">
                          {formatRatePpm(book.ratePpm)}
                        </span>
                      </span>
                      <span className="num text-2xl font-bold tracking-tight">
                        {money.format(book.valueToday)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Gốc {money.format(book.principal)}
                        {book.interestToday > 0 ? (
                          <span className="text-positive">
                            {" "}
                            · lãi +{money.format(book.interestToday)}
                          </span>
                        ) : null}
                      </span>
                      {oneYear ? (
                        <span className="text-xs text-muted-foreground">
                          1 năm nữa:{" "}
                          <span className="num font-semibold text-foreground">
                            {money.format(oneYear.value)}
                          </span>
                        </span>
                      ) : null}
                    </a>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed border-border bg-card/60 p-4 text-sm text-muted-foreground">
              Chưa có sổ nào. Mở sổ để tiền tiết kiệm sinh lãi.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setAdjust(true)} data-testid="savings-topup">
              + Bổ sung tiết kiệm
            </Button>
            <Button variant="outline" onClick={() => setOpenBook(true)}>
              Mở sổ tiết kiệm
            </Button>
            <Button
              variant="outline"
              className="border-negative/50 text-negative hover:bg-negative-surface"
              onClick={() => setEmergency(true)}
              disabled={vm.available <= 0}
              data-testid="savings-emergency"
            >
              Rút khẩn cấp
            </Button>
          </div>
        </div>
      </section>

      {!vm.hasBudget ? (
        <Notice tone="info">
          Kỳ này chưa có ngân sách nên Tiết kiệm tự do bằng tổng số dư tài khoản (trừ quỹ mục tiêu).
          Đặt ngân sách ở trang{" "}
          <Link href="/ngan-sach" className="underline underline-offset-2">
            Ngân sách
          </Link>{" "}
          để tách phần tiền dành tiêu kỳ này.
        </Notice>
      ) : null}
      {vm.available < 0 ? (
        <Notice tone="warning">
          Ngân sách kỳ này và quỹ mục tiêu đang nhiều hơn số tiền trong tài khoản. Nếu lương đã về,
          hãy ghi khoản thu lương vào tài khoản; nếu không, giảm bớt hạn mức.
        </Notice>
      ) : null}

      <section aria-labelledby="pool-breakdown" className="rounded-xl border border-border p-4">
        <h2 id="pool-breakdown" className="mb-2 text-base font-semibold">
          Cách tính
        </h2>
        <dl className="flex flex-col divide-y divide-border">
          {rows.map((r, i) => (
            <div key={i} className="flex items-start justify-between gap-3 py-2">
              <dt className="min-w-0">
                <div className="text-sm font-medium">{r.label}</div>
                {r.hint ? <div className="text-xs text-muted-foreground">{r.hint}</div> : null}
              </dt>
              <dd
                className={cn(
                  "num shrink-0 text-sm font-semibold",
                  r.value < 0 ? "text-negative" : undefined,
                )}
              >
                {r.value > 0 ? "+" : ""}
                {money.format(r.value)}
              </dd>
            </div>
          ))}
          <div className="flex items-center justify-between gap-3 py-2">
            <dt className="text-sm font-semibold">Tiết kiệm tự do</dt>
            <dd className="num text-sm font-bold">{money.format(vm.available)}</dd>
          </div>
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">
          Tổng số dư tài khoản = Tiết kiệm tự do + ngân sách kỳ này còn lại + quỹ mục tiêu. Sổ gửi
          ngân hàng là khoản riêng, không tính vào đây.
        </p>
      </section>

      {vm.books.length > 0 ? (
        <section
          id="so-gui"
          aria-labelledby="pool-books"
          className="flex scroll-mt-20 flex-col gap-3"
        >
          <h2 id="pool-books" className="text-base font-semibold">
            Chi tiết sổ đang gửi
          </h2>
          {vm.books.map((book) => (
            <BookCard
              key={book.id}
              book={book}
              today={vm.today}
              onClose={() => setClosing(book)}
              onDelete={() => setDeleting(book)}
              onRenew={actions.renewSavingsBook ? () => renew(book) : undefined}
              renewing={renewForm.pending}
            />
          ))}
        </section>
      ) : null}

      {vm.closedBooks.length > 0 ? (
        <section aria-labelledby="pool-closed" className="flex flex-col gap-2">
          <h2 id="pool-closed" className="text-base font-semibold">
            Sổ đã rút
          </h2>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {vm.closedBooks.map((book) => (
              <li key={book.id} className="flex items-center justify-between gap-3 px-4 py-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{book.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {fmtDate(book.openDate, vm.today)} → {fmtDate(book.closedDate!, vm.today)} · gốc{" "}
                    {money.format(book.principal)}
                  </div>
                </div>
                <div className="num shrink-0 text-sm font-semibold">
                  {money.format(book.payout ?? 0)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {vm.emergency.log.length > 0 ? (
        <section aria-labelledby="pool-emergency-log" className="flex flex-col gap-2">
          <h2 id="pool-emergency-log" className="text-base font-semibold">
            Lần dùng tới quỹ khẩn cấp
          </h2>
          <ul
            className="flex flex-col divide-y divide-border rounded-xl border border-warning/40"
            data-testid="emergency-log"
          >
            {vm.emergency.log.map((e) => (
              <li key={e.at} className="flex items-start justify-between gap-3 px-4 py-2">
                <div className="min-w-0 text-sm">
                  <div className="font-medium">{e.reason}</div>
                  <div className="text-xs text-muted-foreground">
                    {e.what} · {fmtDate(e.date, vm.today)}
                  </div>
                </div>
                <div className="num shrink-0 text-right text-sm">
                  <div className="font-semibold">{money.format(e.amount)}</div>
                  <div className="text-xs text-warning">lấn quỹ {money.format(e.intoReserve)}</div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {vm.emergencies.length > 0 ? (
        <section aria-labelledby="pool-emergency" className="flex flex-col gap-2">
          <h2 id="pool-emergency" className="text-base font-semibold">
            Rút khẩn cấp gần đây
          </h2>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-negative/30">
            {vm.emergencies.map((e) => (
              <li key={e.id} className="flex items-start justify-between gap-3 px-4 py-2">
                <div className="min-w-0 text-sm">
                  <div className="font-medium">{e.reason}</div>
                  <div className="text-xs text-muted-foreground">
                    Vào hạn mức {e.categoryName} · kỳ từ {fmtDate(e.periodStart, vm.today)}
                  </div>
                </div>
                <div className="num shrink-0 text-sm font-semibold text-negative">
                  −{money.format(e.amount)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {vm.adjustments.length > 0 ? (
        <section aria-labelledby="pool-adjust" className="flex flex-col gap-2">
          <h2 id="pool-adjust" className="text-base font-semibold">
            Bổ sung gần đây
          </h2>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {vm.adjustments.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-2">
                <div className="min-w-0 text-sm">
                  <span className="text-muted-foreground">{fmtDate(a.date, vm.today)}</span>
                  {a.note ? <span> · {a.note}</span> : null}
                  {!a.linked ? (
                    // D46: khoản ghi trước D44 không gắn tài khoản nên không còn được cộng.
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>Chưa gắn tài khoản · không tính vào Tiết kiệm tự do</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        onClick={() => setLinking(a)}
                      >
                        Ghi vào tài khoản
                      </Button>
                    </div>
                  ) : null}
                </div>
                <div
                  className={cn(
                    "num shrink-0 text-sm font-semibold",
                    a.amount < 0 && "text-negative",
                  )}
                >
                  {a.amount > 0 ? "+" : ""}
                  {money.format(a.amount)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {linking ? (
        <LinkAdjustmentPanel
          adjustment={linking}
          accounts={vm.breakdown.accounts}
          onOpenChange={(o) => {
            if (!o) setLinking(null);
          }}
          action={actions.linkSavingsAdjustment}
        />
      ) : null}

      {openBook ? (
        <OpenBookPanel
          open={openBook}
          onOpenChange={setOpenBook}
          today={vm.today}
          defaultTax={defaultTax}
          action={actions.openSavingsBook}
        />
      ) : null}
      {adjust ? (
        <AdjustPanel
          open={adjust}
          onOpenChange={setAdjust}
          today={vm.today}
          accounts={vm.breakdown.accounts}
          action={actions.adjustSavings}
        />
      ) : null}
      {emergency ? (
        <EmergencyPanel
          open={emergency}
          onOpenChange={setEmergency}
          available={vm.available}
          categories={vm.expenseCategories}
          action={actions.emergencyWithdraw}
        />
      ) : null}
      {closing ? (
        <CloseBookDialog
          book={closing}
          today={vm.today}
          onOpenChange={(o) => !o && setClosing(null)}
          action={actions.closeSavingsBook}
        />
      ) : null}
      {deleting ? (
        <DeleteBookDialog
          book={deleting}
          onOpenChange={(o) => !o && setDeleting(null)}
          action={actions.deleteSavingsBook}
        />
      ) : null}
    </div>
  );
}

function BookCard({
  book,
  today,
  onClose,
  onDelete,
  onRenew,
  renewing = false,
}: {
  book: SavingsBookVM;
  today: LocalDate;
  onClose: () => void;
  onDelete: () => void;
  onRenew?: () => void;
  renewing?: boolean;
}) {
  const money = useMoney();
  const [customMonths, setCustomMonths] = useState("");
  const custom = useMemo(() => {
    const m = Number(customMonths);
    if (!Number.isInteger(m) || m <= 0 || m > 600) return null;
    return savingsBookProjections(book, today, [m])[0] ?? null;
  }, [book, today, customMonths]);
  return (
    <article
      id={`so-${book.id}`}
      className="flex scroll-mt-20 flex-col gap-3 rounded-xl border border-border p-4"
      data-testid="savings-book"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate font-semibold">{book.name}</h3>
          <p className="text-xs text-muted-foreground">
            {formatRatePpm(book.ratePpm)}/năm · {SAVINGS_BOOK_COMPOUNDING_LABELS[book.compounding]}{" "}
            · {SAVINGS_BOOK_TAX_LABELS[book.taxProfile]} · mở {fmtDate(book.openDate, today)}
          </p>
        </div>
        <div className="flex gap-2">
          {onRenew && book.maturityDate && book.maturityDate <= today ? (
            <Button size="sm" onClick={onRenew} disabled={renewing} data-testid="book-renew">
              Tái tục
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={onClose}>
            Rút sổ
          </Button>
          <Button size="sm" variant="ghost" onClick={onDelete}>
            Xóa
          </Button>
        </div>
      </header>
      {book.maturityDate ? (
        <p
          className={cn(
            "num text-sm",
            diffDays(today, book.maturityDate) <= 7
              ? "font-semibold text-warning"
              : "text-muted-foreground",
          )}
          data-testid="book-maturity-line"
        >
          {book.maturityDate > today
            ? `Đáo hạn ${fmtDate(book.maturityDate, today)} (còn ${diffDays(today, book.maturityDate)} ngày).`
            : book.maturityDate === today
              ? "Đáo hạn hôm nay: bấm Tái tục để gửi tiếp cùng kỳ hạn, hoặc Rút sổ."
              : `Đã đáo hạn ${fmtDate(book.maturityDate, today)}: Tái tục (tính từ ngày đáo hạn) hoặc Rút sổ.`}
          {book.withdrawToday?.early
            ? ` Rút hôm nay mất khoảng ${money.format(Math.max(book.withdrawToday.lostAccrued, book.withdrawToday.lostVsMaturity ?? 0))} lãi.`
            : ""}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-2 text-sm">
        <div>
          <div className="text-xs text-muted-foreground">Gốc</div>
          <div className="num font-semibold">{money.format(book.principal)}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">Hôm nay</div>
          <div className="num font-semibold">
            {money.format(book.valueToday)}
            {book.interestToday > 0 ? (
              <span className="ml-1 text-xs text-positive">
                +{money.format(book.interestToday)}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <table className="w-full text-sm">
        <caption className="sr-only">Số tiền nhận được nếu giữ sổ thêm</caption>
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1 font-medium">Giữ thêm</th>
            <th className="py-1 font-medium">Ngày</th>
            <th className="py-1 text-right font-medium">Nhận được</th>
            <th className="py-1 text-right font-medium">Lãi sau thuế</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {[...book.projections, ...(custom ? [custom] : [])].map((p, i) => (
            <tr key={`${p.months}-${i}`}>
              <td className="py-1">{horizonLabel(p.months)}</td>
              <td className="py-1 text-muted-foreground">{fmtDate(p.date, today)}</td>
              <td className="num py-1 text-right font-semibold">{money.format(p.value)}</td>
              <td className="num py-1 text-right text-positive">
                +{money.format(p.value - book.principal)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <label className="flex items-center gap-2 text-sm">
        <span className="shrink-0 text-muted-foreground">Xem sau</span>
        <Input
          inputMode="numeric"
          className="num w-20"
          value={customMonths}
          onChange={(e) => setCustomMonths(e.target.value.replace(/\D/g, "").slice(0, 3))}
          placeholder="18"
          aria-label="Số tháng muốn xem"
        />
        <span className="text-muted-foreground">tháng</span>
      </label>
      {book.note ? <p className="text-xs text-muted-foreground">{book.note}</p> : null}
    </article>
  );
}

function OpenBookPanel({
  open,
  onOpenChange,
  today,
  defaultTax,
  action,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  today: LocalDate;
  defaultTax: SavingsBookTaxProfileKey;
  action: SavingsPoolActions["openSavingsBook"];
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [rate, setRate] = useState("");
  const [compounding, setCompounding] = useState<Compounding>("monthly");
  const [tax, setTax] = useState<SavingsBookTaxProfileKey>(defaultTax);
  const [openDate, setOpenDate] = useState<string>(today);
  const [maturityDate, setMaturityDate] = useState<string>("");
  const [earlyRate, setEarlyRate] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };

  const preview = useMemo(() => {
    const principal = money.read(amount);
    const parsed = parseRatePercentInput(rate);
    if (!principal || principal <= 0 || !parsed.ok || !isLocalDate(openDate)) return null;
    return savingsBookProjections(
      { principal, ratePpm: parsed.value, compounding, taxProfile: tax, openDate },
      openDate,
      [12, 36, 60],
    );
  }, [money, amount, rate, compounding, tax, openDate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if (!name.trim()) v.name = ["Đặt tên cho sổ."];
    const amountError = money.error(amount, { required: true });
    const principal = money.read(amount) ?? 0;
    if (amountError) v.amount = [amountError];
    else if (principal <= 0) v.amount = ["Nhập số tiền gửi."];
    if (!parseRatePercentInput(rate).ok) v.ratePercent = ["Nhập lãi suất năm, ví dụ 0,3."];
    if (!isLocalDate(openDate)) v.openDate = ["Chọn ngày mở sổ."];
    if (maturityDate && (!isLocalDate(maturityDate) || maturityDate <= openDate))
      v.maturityDate = ["Ngày đáo hạn phải sau ngày mở sổ."];
    if (earlyRate.trim() && !parseRatePercentInput(earlyRate).ok)
      v.earlyRatePercent = ["Ví dụ 0,02."];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const r = await form.run((key, submitMoney) =>
      submitMoney(action, {
        idempotencyKey: key,
        name: name.trim(),
        amount: principal,
        ratePercent: rate,
        compounding,
        taxProfile: tax,
        openDate: openDate as LocalDate,
        maturityDate: maturityDate ? (maturityDate as LocalDate) : null,
        earlyRatePercent: earlyRate.trim() || null,
        note: note.trim() || null,
      }),
    );
    if (r?.ok) {
      toast.success("Đã mở sổ.");
      onOpenChange(false);
      router.refresh();
    } else focusFirstInvalid(ref.current);
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title="Mở sổ tiết kiệm"
      description="Sổ gửi là khoản riêng: không lấy từ Tiết kiệm tự do, không đổi số dư tài khoản."
      testId="savings-book-form"
    >
      <form ref={ref} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Tên sổ" error={firstError(all, "name")}>
          {(p) => (
            <Input
              {...p}
              value={name}
              maxLength={40}
              placeholder="Ví dụ: Sổ 1 năm SMBC"
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <Field label={money.label("Số tiền gửi")} error={firstError(all, "amount")}>
          {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
        </Field>
        <Field
          label="Lãi suất năm (%)"
          hint="Ví dụ 0,3 cho 0,3 %/năm."
          error={firstError(all, "ratePercent")}
        >
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              className="num"
              value={rate}
              placeholder="0,3"
              onChange={(e) => setRate(e.target.value)}
            />
          )}
        </Field>
        <Field label="Cách nhập lãi" error={firstError(all, "compounding")}>
          {(p) => (
            <NativeSelect
              {...p}
              value={compounding}
              onChange={(e) => setCompounding(e.target.value as Compounding)}
            >
              {SAVINGS_BOOK_COMPOUNDINGS.map((c) => (
                <option key={c} value={c}>
                  {SAVINGS_BOOK_COMPOUNDING_LABELS[c]}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Thuế lãi</span>
          <ChipGroup
            label="Thuế lãi"
            value={tax}
            onChange={setTax}
            options={[
              { value: "japan", label: SAVINGS_BOOK_TAX_LABELS.japan },
              { value: "exempt", label: SAVINGS_BOOK_TAX_LABELS.exempt },
            ]}
          />
        </div>
        <Field label="Ngày mở sổ" error={firstError(all, "openDate")}>
          {(p) => <DateInput {...p} className="num" value={openDate} onValueChange={setOpenDate} />}
        </Field>
        <Field
          label="Ngày đáo hạn (không bắt buộc)"
          hint="Sổ có kỳ hạn: app nhắc trước 7 ngày và tính lãi mất nếu rút sớm."
          error={firstError(all, "maturityDate")}
        >
          {(p) => (
            <DateInput
              {...p}
              className="num"
              value={maturityDate}
              onValueChange={setMaturityDate}
            />
          )}
        </Field>
        {maturityDate ? (
          <Field
            label="Lãi suất khi rút trước hạn (%/năm)"
            hint="中途解約利率 trên giấy tờ sổ, thường rất thấp. Bỏ trống = tính như 0 %."
            error={firstError(all, "earlyRatePercent")}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                className="num"
                value={earlyRate}
                placeholder="0,02"
                onChange={(e) => setEarlyRate(e.target.value)}
              />
            )}
          </Field>
        ) : null}
        <Field label="Ghi chú (không bắt buộc)" error={firstError(all, "note")}>
          {(p) => (
            <Input {...p} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          )}
        </Field>
        {preview ? (
          <div className="rounded-lg bg-muted p-3 text-sm" aria-live="polite">
            <div className="mb-1 font-medium">Nhận được sau (lãi nhập gốc, sau thuế)</div>
            <ul className="flex flex-col gap-0.5">
              {preview.map((p) => (
                <li key={p.months} className="flex justify-between gap-3">
                  <span>{horizonLabel(p.months)}</span>
                  <span className="num font-semibold">{money.format(p.value)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <Notice tone="info">
          Sổ chỉ ghi trong app, không tính vào Tiết kiệm tự do. Lãi được cộng vào gốc trong sổ.
        </Notice>
        <FormError message={form.formError} />
        <div className="sticky bottom-0 flex gap-2 border-t border-border bg-popover pt-3">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Hủy
          </Button>
          <Button type="submit" disabled={form.pending} className="flex-1 sm:ml-auto sm:flex-none">
            {form.pending ? "Đang lưu…" : "Mở sổ"}
          </Button>
        </div>
      </form>
    </SidePanel>
  );
}

/** D46: ghi một khoản bổ sung cũ (chưa gắn tài khoản) vào một tài khoản. */
function LinkAdjustmentPanel({
  adjustment,
  accounts,
  onOpenChange,
  action,
}: {
  adjustment: SavingsPoolVM["adjustments"][number];
  accounts: SavingsPoolVM["breakdown"]["accounts"];
  onOpenChange: (o: boolean) => void;
  action: SavingsPoolActions["linkSavingsAdjustment"];
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const usable = accounts.filter((a) => a.type !== "credit_card");
  const [accountId, setAccountId] = useState(
    (usable.find((a) => a.type === "bank") ?? usable[0])?.id ?? "",
  );
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId) return;
    const r = await form.run((_key, submitMoney) =>
      submitMoney(action, { id: adjustment.id, accountId }),
    );
    if (r?.ok) {
      toast.success(
        `Đã ghi vào tài khoản. Tiết kiệm tự do giờ là ${money.format(r.data.available)}.`,
      );
      onOpenChange(false);
      router.refresh();
    }
  };
  return (
    <SidePanel
      open
      onOpenChange={onOpenChange}
      title="Ghi khoản bổ sung vào tài khoản"
      description={`Khoản ${money.format(adjustment.amount)} này ghi trước khi Tiết kiệm tự do tính theo số dư tài khoản. Chỉ ghi nếu số tiền này chưa có trong số dư của tài khoản nào; nếu đã có thì để nguyên.`}
      testId="savings-link-form"
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Tài khoản đang giữ số tiền này">
          {(p) => (
            <NativeSelect {...p} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {usable.length === 0 ? <option value="">Chưa có tài khoản</option> : null}
              {usable.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({money.format(a.balance)})
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <Notice tone="info">
          App ghi một giao dịch điều chỉnh số dư {money.format(adjustment.amount)} vào tài khoản đó,
          ngày {fmtDate(adjustment.date, adjustment.date)}. Nếu tiền nằm ở nơi chưa có trong app (ví
          dụ tài khoản ở Việt Nam), hãy tạo tài khoản đó trước.
        </Notice>
        <FormError message={form.formError} />
        <div className="sticky bottom-0 flex gap-2 border-t border-border bg-popover pt-3">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Hủy
          </Button>
          <Button
            type="submit"
            disabled={form.pending || !accountId}
            className="flex-1 sm:ml-auto sm:flex-none"
          >
            {form.pending ? "Đang lưu…" : "Ghi vào tài khoản"}
          </Button>
        </div>
      </form>
    </SidePanel>
  );
}

function AdjustPanel({
  open,
  onOpenChange,
  today,
  accounts,
  action,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  today: LocalDate;
  accounts: SavingsPoolVM["breakdown"]["accounts"];
  action: SavingsPoolActions["adjustSavings"];
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState<string>(today);
  const [note, setNote] = useState("");
  // D44: tiền bổ sung phải nằm trong một tài khoản để số dư luôn khớp (ưu tiên ngân hàng).
  const usable = accounts.filter((a) => a.type !== "credit_card");
  const [accountId, setAccountId] = useState(
    (usable.find((a) => a.type === "bank") ?? usable[0])?.id ?? "",
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    const amountError = money.error(amount, { required: true });
    const value = money.read(amount) ?? 0;
    if (amountError) v.amount = [amountError];
    if (!accountId) v.accountId = ["Chọn tài khoản nhận tiền."];
    if (!isLocalDate(date)) v.date = ["Chọn ngày."];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const r = await form.run((key, submitMoney) =>
      submitMoney(action, {
        idempotencyKey: key,
        amount: value,
        accountId,
        date: date as LocalDate,
        note: note.trim() || null,
      }),
    );
    if (r?.ok) {
      toast.success(`Đã bổ sung. Tiết kiệm tự do giờ là ${money.format(r.data.available)}.`);
      onOpenChange(false);
      router.refresh();
    } else focusFirstInvalid(ref.current);
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title="Bổ sung tiết kiệm tự do"
      description="Tiền vào một tài khoản (ghi điều chỉnh số dư) nên Tiết kiệm tự do tăng đúng số đó. Lương, thưởng đã ghi là khoản thu thì không cần bổ sung nữa."
      testId="savings-adjust-form"
    >
      <form ref={ref} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field label={money.label("Số tiền bổ sung")} error={firstError(all, "amount")}>
          {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
        </Field>
        <Field label="Vào tài khoản" error={firstError(all, "accountId")}>
          {(p) => (
            <NativeSelect {...p} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {usable.length === 0 ? <option value="">Chưa có tài khoản</option> : null}
              {usable.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({money.format(a.balance)})
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <Field label="Ngày" error={firstError(all, "date")}>
          {(p) => <DateInput {...p} className="num" value={date} onValueChange={setDate} />}
        </Field>
        <Field label="Ghi chú (không bắt buộc)" error={firstError(all, "note")}>
          {(p) => (
            <Input
              {...p}
              value={note}
              maxLength={200}
              placeholder="Ví dụ: tiền thưởng cuối năm"
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
        <Notice tone="info">Cần lấy tiền ra thì dùng Rút khẩn cấp (phải nêu lý do).</Notice>
        <FormError message={form.formError} />
        <div className="sticky bottom-0 flex gap-2 border-t border-border bg-popover pt-3">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Hủy
          </Button>
          <Button type="submit" disabled={form.pending} className="flex-1 sm:ml-auto sm:flex-none">
            {form.pending ? "Đang lưu…" : "Bổ sung"}
          </Button>
        </div>
      </form>
    </SidePanel>
  );
}

function CloseBookDialog({
  book,
  today,
  onOpenChange,
  action,
}: {
  book: SavingsBookVM;
  today: LocalDate;
  onOpenChange: (o: boolean) => void;
  action: SavingsPoolActions["closeSavingsBook"];
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const [date, setDate] = useState<string>(today);
  const payout =
    isLocalDate(date) && date >= book.openDate ? savingsBookValue(book, date).value : null;
  const confirm = async () => {
    if (!isLocalDate(date) || date < book.openDate) return;
    const r = await form.run((_key, submitMoney) =>
      submitMoney(action, { id: book.id, closeDate: date as LocalDate }),
    );
    if (r?.ok) {
      toast.success(`Đã rút sổ, nhận ${money.format(r.data.book.payout ?? 0)}.`);
      onOpenChange(false);
      router.refresh();
    }
  };
  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title={`Rút sổ "${book.name}"?`}
      confirmLabel="Rút sổ"
      pendingLabel="Đang rút…"
      pending={form.pending}
      onConfirm={confirm}
      error={form.formError}
    >
      <div className="flex flex-col gap-3 text-sm">
        <Field label="Ngày rút">
          {(p) => <DateInput {...p} className="num" value={date} onValueChange={setDate} />}
        </Field>
        <p>
          {payout !== null ? (
            <>
              Nhận về <span className="num font-semibold">{money.format(payout)}</span> (gốc{" "}
              {money.format(book.principal)} + lãi sau thuế {money.format(payout - book.principal)}
              ).
            </>
          ) : (
            "Ngày rút phải từ ngày mở sổ trở đi."
          )}
        </p>
      </div>
    </ConfirmDialog>
  );
}

function DeleteBookDialog({
  book,
  onOpenChange,
  action,
}: {
  book: SavingsBookVM;
  onOpenChange: (o: boolean) => void;
  action: SavingsPoolActions["deleteSavingsBook"];
}) {
  const money = useMoney();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    setPending(true);
    const r = await action({ id: book.id });
    setPending(false);
    if (r.ok) {
      toast.success("Đã xóa sổ.");
      onOpenChange(false);
      router.refresh();
    } else setError(r.error.message);
  };
  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title={`Xóa sổ "${book.name}"?`}
      confirmLabel="Xóa sổ"
      pendingLabel="Đang xóa…"
      pending={pending}
      destructive
      onConfirm={confirm}
      error={error}
    >
      <p className="text-sm">
        Dùng khi nhập nhầm: sổ biến mất như chưa từng mở (gốc {money.format(book.principal)}, không
        tính lãi). Muốn ghi nhận cả lãi thì chọn Rút sổ.
      </p>
    </ConfirmDialog>
  );
}

function EmergencyPanel({
  open,
  onOpenChange,
  available,
  categories,
  action,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  available: number;
  categories: { id: string; name: string }[];
  action: SavingsPoolActions["emergencyWithdraw"];
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const existing = categories.find((c) => c.name.trim().toLocaleLowerCase("vi") === "khẩn cấp");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [categoryId, setCategoryId] = useState(existing?.id ?? "");
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    const amountError = money.error(amount, { required: true });
    const value = money.read(amount) ?? 0;
    if (amountError) v.amount = [amountError];
    else if (value > available) v.amount = [`Tối đa ${money.format(Math.max(0, available))}.`];
    if (reason.trim().length < 5) v.reason = ["Nói rõ lý do (ít nhất 5 ký tự)."];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const r = await form.run((key, submitMoney) =>
      submitMoney(action, {
        idempotencyKey: key,
        amount: value,
        reason: reason.trim(),
        categoryId: categoryId || null,
      }),
    );
    if (r?.ok) {
      toast.success(
        `Đã rút ${money.format(value)} vào hạn mức ${r.data.withdrawal.categoryName} kỳ này. ` +
          "Nhớ ghi khoản chi vào danh mục đó.",
      );
      onOpenChange(false);
      router.refresh();
    } else focusFirstInvalid(ref.current);
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title="Rút khẩn cấp từ tiết kiệm"
      description={`Tiết kiệm tự do đang có ${money.format(available)}.`}
      testId="savings-emergency-form"
    >
      <form ref={ref} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Notice tone="warning">
          Chỉ dùng khi thật sự cần. Số tiền được cộng vào hạn mức của danh mục bạn chọn trong kỳ
          này; tiêu không hết thì cuối kỳ tự về lại tiết kiệm.
        </Notice>
        <Field
          label={money.label("Số tiền cần rút")}
          hint={`Tối đa ${money.format(Math.max(0, available))}.`}
          error={firstError(all, "amount")}
        >
          {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
        </Field>
        <Field
          label="Lý do (bắt buộc)"
          hint="Ví dụ: sửa xe máy hỏng, viện phí, vé máy bay về quê gấp."
          error={firstError(all, "reason")}
        >
          {(p) => (
            <Textarea
              {...p}
              value={reason}
              maxLength={160}
              rows={3}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
        <Field label="Dùng cho danh mục" error={firstError(all, "categoryId")}>
          {(p) => (
            <NativeSelect {...p} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {existing ? null : <option value="">Khẩn cấp (tạo mới)</option>}
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <FormError message={form.formError} />
        <div className="sticky bottom-0 flex gap-2 border-t border-border bg-popover pt-3">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Hủy
          </Button>
          <Button
            type="submit"
            variant="destructive"
            disabled={form.pending}
            className="flex-1 sm:ml-auto sm:flex-none"
          >
            {form.pending ? "Đang rút…" : "Rút khẩn cấp"}
          </Button>
        </div>
      </form>
    </SidePanel>
  );
}
