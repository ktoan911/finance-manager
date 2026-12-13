"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import type {
  CreateReminderInput,
  SavingsBookVM,
  SavingsOverviewVM,
  SavingsReminderVM,
  SavingsScenarioDetailVM,
  StrategyValue,
} from "@/contracts/savings";
import { formatTerm } from "@/contracts/savings/labels";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { KpiCard } from "@/components/common/kpi-card";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { EmptyState } from "@/components/states/empty-state";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { addDays, formatDateFullVi, type LocalDate } from "@/domain/dates";
import { IntInput, moneyFor } from "./bits";
import { useSavings } from "./savings-context";

export interface MaturityActions {
  createReminder: (
    input: CreateReminderInput,
  ) => Promise<Result<{ id: string; remindOn: string; replayed: boolean }>>;
  deleteReminder: (input: { id: string }) => Promise<Result<{ id: string }>>;
}

const pad = (n: number) => String(n).padStart(2, "0");
const monthOf = (d: string) => d.slice(0, 7);
function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}
const monthLabel = (ym: string) => `Tháng ${ym.slice(5, 7)}/${ym.slice(0, 4)}`;

function handling(b: SavingsBookVM, endDate: string): string {
  if (b.status === "locked") return "Còn khóa sau ngày xem";
  if (b.rolledOver > 0 && b.toOrdinary > 0) return "Tái tục gốc · lãi về không kỳ hạn";
  if (b.rolledOver > 0) return "Tái tục gốc và lãi ròng";
  if (b.toOrdinary > 0) return "Về không kỳ hạn";
  return b.maturityDate === endDate ? "Khả dụng ngày xem" : "Khả dụng";
}

/** Phần nhận về tài khoản (không tái tục). Tái tục gốc và lãi không được tính là đã rút được. */
function toAccount(b: SavingsBookVM): number {
  return b.status === "locked" ? b.payout : b.payout - b.rolledOver;
}

function ReminderDialog({
  book,
  scenarioId,
  strategy,
  today,
  onClose,
  create,
}: {
  book: SavingsBookVM;
  scenarioId: string;
  strategy: StrategyValue;
  today: LocalDate;
  onClose: () => void;
  create: MaturityActions["createReminder"];
}) {
  const router = useRouter();
  const [days, setDays] = useState("7");
  const [key] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const n = /^\d+$/.test(days) ? Number(days) : NaN;
  const remind = Number.isFinite(n) && n <= 60 ? addDays(book.maturityDate, -n) : null;
  const passed = remind !== null && remind < today;
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Nhắc về ${book.label} vào ${remind ? formatDateFullVi(remind) : "—"}?`}
      confirmLabel="Lưu nhắc"
      cancelLabel="Hủy"
      pending={pending || remind === null || passed}
      error={error}
      onConfirm={() =>
        start(async () => {
          const res = await create({
            idempotencyKey: key,
            scenarioId,
            strategy,
            bookId: book.id,
            daysBefore: n,
          });
          if (!res.ok) {
            setError(res.error.message);
            return;
          }
          toast.success(`Đã đặt nhắc vào ${formatDateFullVi(res.data.remindOn as LocalDate)}.`);
          onClose();
          router.refresh();
        })
      }
    >
      <div className="flex flex-col gap-3">
        <p>Khoản này dự kiến đáo hạn ngày {formatDateFullVi(book.maturityDate)}.</p>
        <Field
          label="Số ngày nhắc trước"
          hint="Mặc định 7 ngày."
          error={remind === null ? "Số ngày nhắc trước từ 0 đến 60." : undefined}
        >
          {(p) => <IntInput {...p} value={days} onValueChange={setDays} suffix="ngày" />}
        </Field>
        {passed ? (
          <FormError message="Ngày dự kiến nhắc đã qua. Chọn ngày mới hoặc xem khoản đáo hạn ngay." />
        ) : remind ? (
          <p className="text-sm text-muted-foreground">Nhắc vào {formatDateFullVi(remind)}.</p>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}

export function MaturityView({
  overview,
  saved,
  actions,
}: {
  overview: SavingsOverviewVM;
  saved: SavingsScenarioDetailVM | null;
  actions: MaturityActions;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { result, today } = useSavings();
  const vm = saved?.result ?? result;
  const [showAfter, setShowAfter] = useState(false);
  const [reminderFor, setReminderFor] = useState<SavingsBookVM | null>(null);
  const [pending, start] = useTransition();

  function setParam(updates: Record<string, string | null>) {
    const sp = new URLSearchParams(search.toString());
    for (const [k, v] of Object.entries(updates)) {
      if (v === null) sp.delete(k);
      else sp.set(k, v);
    }
    router.replace(`${pathname}${sp.size ? `?${sp}` : ""}`);
  }

  const scenarioPicker = (
    <Field label="Chọn kịch bản" className="min-w-56">
      {(p) => (
        <NativeSelect
          {...p}
          value={saved?.id ?? ""}
          onChange={(e) => setParam({ "kich-ban": e.target.value || null, thang: null })}
        >
          <option value="">Bản tính đang mở</option>
          {overview.scenarios.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </NativeSelect>
      )}
    </Field>
  );

  if (!vm || vm.noDeposits) {
    return (
      <div className="flex flex-col gap-4">
        {overview.scenarios.length > 0 ? scenarioPicker : null}
        <EmptyState
          title="Chưa có lịch đáo hạn"
          description="Tính một phương án ở Máy tính hoặc mở kịch bản đã lưu để xem các mốc đáo hạn."
          action={
            <Button asChild>
              <Link href="/tiet-kiem">Mở Máy tính</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const formatYen = moneyFor(vm.currency);
  const withBooks = vm.strategies.filter((s) => s.books.length > 0);
  const strategyKey =
    (search.get("chien-luoc") as StrategyValue | null) ??
    vm.best ??
    withBooks[0]?.key ??
    "separate_books";
  const strategy =
    vm.strategies.find((s) => s.key === strategyKey) ?? withBooks[0] ?? vm.strategies[0]!;
  const books = strategy.books;
  const firstUpcoming =
    books
      .map((b) => b.maturityDate)
      .filter((d) => d >= today)
      .sort()[0] ?? books.map((b) => b.maturityDate).sort()[0];
  const month = /^\d{4}-\d{2}$/.test(search.get("thang") ?? "")
    ? search.get("thang")!
    : monthOf(firstUpcoming ?? today);
  const inMonth = books
    .filter((b) => monthOf(b.maturityDate) === month && (showAfter || b.maturityDate <= vm.endDate))
    .sort((a, b) =>
      a.maturityDate < b.maturityDate
        ? -1
        : a.maturityDate > b.maturityDate
          ? 1
          : a.id.localeCompare(b.id),
    );
  const nextMonthWithBooks = books
    .map((b) => monthOf(b.maturityDate))
    .filter((m) => m > month && (showAfter || m <= monthOf(vm.endDate)))
    .sort()[0];
  const arriving = inMonth
    .filter((b) => b.status === "matured")
    .reduce((s, b) => s + toAccount(b), 0);
  const reminders: SavingsReminderVM[] = saved?.reminders ?? [];
  const due = overview.reminders.filter((r) => r.due);

  return (
    <div className="flex flex-col gap-4">
      {due.length > 0 ? (
        <Notice tone="warning" title="Nhắc trước đáo hạn">
          <ul>
            {due.map((r) => (
              <li key={r.id}>
                {r.bookLabel} ({r.scenarioName}) dự kiến đáo hạn ngày{" "}
                {formatDateFullVi(r.maturityDate)}.
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        {scenarioPicker}
        <Field label="Chọn chiến lược" className="min-w-56">
          {(p) => (
            <NativeSelect
              {...p}
              value={strategy.key}
              onChange={(e) => setParam({ "chien-luoc": e.target.value, thang: null })}
            >
              {vm.strategies.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Chọn tháng">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Tháng trước"
          onClick={() => setParam({ thang: shiftMonth(month, -1) })}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <h2
          className="num min-w-36 text-center text-block font-[650]"
          aria-live="polite"
          data-testid="maturity-month"
        >
          {monthLabel(month)}
        </h2>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Tháng sau"
          onClick={() => setParam({ thang: shiftMonth(month, 1) })}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
        <Button type="button" variant="ghost" onClick={() => setParam({ thang: monthOf(today) })}>
          Về tháng hiện tại
        </Button>
        <label className="ml-auto flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-5"
            checked={showAfter}
            onChange={(e) => setShowAfter(e.target.checked)}
          />
          Xem các mốc sau tầm nhìn
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard
          label="Tiền về trong tháng"
          value={<span className="num">{formatYen(arriving)}</span>}
          caption="Không tính phần được tái tục."
          testId="kpi-arriving"
        />
        <KpiCard
          label="Sắp đáo hạn"
          value={`${inMonth.length} khoản`}
          caption={monthLabel(month)}
        />
        <KpiCard
          label="Còn khóa"
          value={<span className="num">{formatYen(strategy.lockedPrincipal)}</span>}
          caption={
            strategy.lockedPrincipal > 0
              ? `Gốc đáo hạn sau ${formatDateFullVi(vm.endDate)}`
              : "Không có khoản còn khóa sau ngày xem"
          }
        />
      </div>
      <p className="text-sm text-muted-foreground">
        Trạng thái sổ mang tính mô phỏng. Số dư ứng dụng và giao dịch thực giữ nguyên.
        {saved ? "" : " Lưu kịch bản để đặt nhắc."}
      </p>

      {inMonth.length === 0 ? (
        <EmptyState
          title="Chưa có khoản đáo hạn trong tháng này."
          description={monthLabel(month)}
          action={
            nextMonthWithBooks ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setParam({ thang: nextMonthWithBooks })}
              >
                Đến tháng có mốc tiếp theo
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="flex flex-col gap-2" data-testid="maturity-list">
          {inMonth.map((b) => {
            const reminder = reminders.find(
              (r) => r.bookId === b.id && r.strategy === strategy.key,
            );
            return (
              <li
                key={b.id}
                className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-semibold">
                    <span className="num">{formatDateFullVi(b.maturityDate)}</span> · {b.label}
                  </h3>
                  <span className="text-sm font-medium">
                    {b.maturityDate > vm.endDate ? "Sau tầm nhìn · " : ""}
                    {handling(b, vm.endDate)}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-muted-foreground">Ngày mở sổ</dt>
                    <dd className="num">
                      {formatDateFullVi(b.openDate)} · {formatTerm(b.termMonths)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Gốc</dt>
                    <dd className="num">{formatYen(b.principal)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Lãi trước thuế · Thuế</dt>
                    <dd className="num">
                      {formatYen(b.grossInterest)} · {formatYen(b.tax)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Lãi ròng</dt>
                    <dd className="num">{formatYen(b.netInterest)}</dd>
                  </div>
                  <div className="-order-1 sm:order-none">
                    <dt className="text-muted-foreground">Về tài khoản</dt>
                    <dd className="num">{formatYen(toAccount(b))}</dd>
                  </div>
                  <div className="-order-1 sm:order-none">
                    <dt className="text-muted-foreground">Tiền tái tục</dt>
                    <dd className="num">{formatYen(b.rolledOver)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Tổng khi đáo hạn</dt>
                    <dd className="num">{formatYen(b.payout)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Ngày đáo hạn kỳ tiếp theo</dt>
                    <dd className="num">
                      {b.nextMaturityDate ? formatDateFullVi(b.nextMaturityDate) : "—"}
                    </dd>
                  </div>
                  {b.status === "locked" ? (
                    <div className="col-span-2">
                      <dt className="text-muted-foreground">Số còn khóa · nếu rút hết ngày xem</dt>
                      <dd className="num">
                        {formatYen(b.principal)} ·{" "}
                        {b.earlyBreakPayout !== null
                          ? `${formatYen(b.earlyBreakPayout)}${b.earlyBreakFallback ? " (tạm dùng lãi không kỳ hạn)" : ""}`
                          : "Chưa tính được"}
                      </dd>
                    </div>
                  ) : null}
                </dl>
                {saved && b.maturityDate >= today ? (
                  reminder ? (
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span>Nhắc vào {formatDateFullVi(reminder.remindOn)}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() =>
                          start(async () => {
                            const res = await actions.deleteReminder({ id: reminder.id });
                            if (!res.ok) toast.error(res.error.message);
                            else {
                              toast.success("Đã tắt nhắc.");
                              router.refresh();
                            }
                          })
                        }
                      >
                        Tắt nhắc
                      </Button>
                    </div>
                  ) : (
                    <div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setReminderFor(b)}
                      >
                        Nhắc trước đáo hạn
                      </Button>
                    </div>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {reminderFor && saved ? (
        <ReminderDialog
          book={reminderFor}
          scenarioId={saved.id}
          strategy={strategy.key}
          today={today}
          onClose={() => setReminderFor(null)}
          create={actions.createReminder}
        />
      ) : null}
    </div>
  );
}
