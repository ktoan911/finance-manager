"use client";

import { useMoney } from "@/components/providers/currency-provider";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, Ellipsis, Link2, Pencil, Plus, Trash2 } from "lucide-react";
import type {
  DeleteTransactionInput,
  DeleteTransactionResult,
  Result,
  TransactionListVM,
  TransactionRowVM,
} from "@/contracts";
import type {
  RestoreDeletedTransactionInput,
  RestoreDeletedTransactionResult,
} from "@/contracts/transaction-undo";
import type { LocalDate, PeriodKind } from "@/domain/dates";
import { ApproxVnd } from "@/components/common/approx-vnd";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { EmptyState } from "@/components/states/empty-state";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useQuickAdd } from "@/components/shell/quick-add-context";
import { TRANSACTION_TYPE_UI } from "@/lib/ui/labels";
import { fmtDate, fmtDateFull } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import { TransactionFilters } from "./transaction-filters";
import { useAiPrefill } from "@/hooks/use-ai-prefill";
import type { TransactionPrefill } from "./transaction-form";
import { TransactionSheet } from "./transaction-sheet";

const AI_EDIT_FORMS = ["transaction_edit"] as const;
import type { MatchActions } from "@/components/matching/match-panel";
import { TransactionMatchPanel } from "@/components/matching/transaction-match-panel";
import type { TransactionActions } from "./transaction-form";

export interface TransactionListActions
  extends
    TransactionActions,
    Partial<Pick<MatchActions, "findMatchCandidates" | "matchPlannedItem">> {
  deleteTransaction: (input: DeleteTransactionInput) => Promise<Result<DeleteTransactionResult>>;
  /** D30 · UX #28: hoàn tác ngay sau khi xóa (toast "Hoàn tác"). */
  restoreDeletedTransaction?: (
    input: RestoreDeletedTransactionInput,
  ) => Promise<Result<RestoreDeletedTransactionResult>>;
}

/** Toast "Đã xóa giao dịch." giữ nút Hoàn tác trong khoảng này. */
export const UNDO_TOAST_MS = 8_000;

export function describeTransaction(t: TransactionRowVM): string {
  if (t.feeOfTransactionId) return t.note ?? "Phí chuyển";
  return t.merchant ?? t.note ?? TRANSACTION_TYPE_UI[t.type].label;
}

function categoryText(t: TransactionRowVM): string {
  if (t.type === "transfer") return "Chuyển nội bộ";
  if (t.type === "adjustment") return "Điều chỉnh số dư";
  if (t.primaryCategory) return t.primaryCategory.name;
  if (t.splits.length > 1) return `${t.splits.length} danh mục`;
  return "—";
}

function accountText(t: TransactionRowVM): React.ReactNode {
  if (t.type === "transfer" && t.toAccount) {
    return (
      <span className="inline-flex items-center gap-1">
        {t.account.name}
        <ArrowRight aria-label="sang" className="size-3.5" />
        {t.toAccount.name}
      </span>
    );
  }
  return t.account.name;
}

function AmountCell({ t, filteredByAccount }: { t: TransactionRowVM; filteredByAccount: boolean }) {
  const money = useMoney();
  const value = t.type === "transfer" && !filteredByAccount ? t.amount : t.signedAmount;
  const positive = value > 0 && t.type !== "transfer";
  return (
    <span className={cn("num font-semibold whitespace-nowrap", positive && "text-positive")}>
      {money.format(value, { sign: positive ? "always" : "auto" })}
    </span>
  );
}

function RowMenu({
  t,
  onEdit,
  onDelete,
  onMatch,
}: {
  t: TransactionRowVM;
  onEdit: () => void;
  onDelete: () => void;
  /** Đợt 2: "Khớp với kế hoạch" (chỉ thu/chi/chuyển chưa khớp). */
  onMatch?: () => void;
}) {
  const canMatch =
    onMatch &&
    !t.matchedPlannedItemId &&
    !t.feeOfTransactionId &&
    ["expense", "income", "transfer"].includes(t.type);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Thao tác với ${describeTransaction(t)}`}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onSelect={onEdit}
          disabled={Boolean(t.feeOfTransactionId)}
          className="min-h-11"
        >
          <Pencil aria-hidden="true" />
          Sửa giao dịch
        </DropdownMenuItem>
        {canMatch ? (
          <DropdownMenuItem onSelect={onMatch} className="min-h-11">
            <Link2 aria-hidden="true" />
            Khớp với kế hoạch
          </DropdownMenuItem>
        ) : null}
        {t.matchedPlannedItemId ? (
          <DropdownMenuItem asChild className="min-h-11">
            <Link href="/dong-tien?tab=ke-hoach#ngoai">
              <Link2 aria-hidden="true" />
              Xem kế hoạch đã khớp
            </Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={onDelete} variant="destructive" className="min-h-11">
          <Trash2 aria-hidden="true" />
          Xóa giao dịch
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Tổng chi của một ngày, ở dòng đầu nhóm ngày. */
function DaySpending({ amount, filtered }: { amount: number; filtered: boolean }) {
  const money = useMoney();
  return (
    <span data-testid="day-spending">
      {amount < 0 ? "Được hoàn " : filtered ? "Chi theo bộ lọc " : "Đã tiêu "}
      <span className="num font-semibold text-foreground">{money.format(Math.abs(amount))}</span>
    </span>
  );
}

/** Trang Giao dịch (phần client): bộ lọc, danh sách, sửa/xóa, phân trang. */
export function TransactionList({
  vm,
  today,
  payDay,
  defaultKind,
  actions,
}: {
  vm: TransactionListVM;
  today: LocalDate;
  payDay: number;
  defaultKind: PeriodKind;
  actions: TransactionListActions;
}) {
  const money = useMoney();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { openQuickAdd } = useQuickAdd();
  const [editing, setEditing] = useState<TransactionRowVM | null>(null);
  const [editPrefill, setEditPrefill] = useState<TransactionPrefill | undefined>(undefined);
  // UX #14: thẻ "Mở form điền sẵn" của trợ lý (sửa giao dịch): mở ngăn sửa đã điền sẵn.
  useAiPrefill(AI_EDIT_FORMS, (p) => {
    const item = vm.items.find((t) => t.id === p.id);
    if (!item) return;
    setEditPrefill(p);
    setEditing(item);
  });
  const [viewing, setViewing] = useState<TransactionRowVM | null>(null);
  const [matching, setMatching] = useState<TransactionRowVM | null>(null);
  const [deleting, setDeleting] = useState<TransactionRowVM | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const filteredByAccount = Boolean(vm.query.accountId);
  const hasFilters = Boolean(
    vm.query.accountId || vm.query.categoryId || vm.query.type || vm.query.q,
  );
  const { page, totalPages } = vm.pagination;
  const pageHref = (p: number) => {
    const params = new URLSearchParams(searchParams.toString());
    if (p > 1) params.set("page", String(p));
    else params.delete("page");
    return `${pathname}?${params.toString()}`;
  };

  const confirmDelete = async () => {
    if (!deleting || deletePending) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      const target = deleting;
      const result = await actions.deleteTransaction({ id: target.id });
      if (result.ok) {
        const restore = actions.restoreDeletedTransaction;
        const deletedAt = result.data.deletedAt;
        // Giao dịch đã khớp kế hoạch: xóa đã đưa kế hoạch về "dự kiến", hoàn tác sẽ đếm hai lần.
        if (restore && !target.matchedPlannedItemId) {
          toast.success("Đã xóa giao dịch.", {
            duration: UNDO_TOAST_MS,
            action: {
              label: "Hoàn tác",
              onClick: async () => {
                try {
                  const r = await restore({ id: target.id, deletedAt });
                  if (r.ok) {
                    toast.success("Đã khôi phục giao dịch.");
                    router.refresh();
                  } else toast.error(r.error.message || "Chưa hoàn tác được.");
                } catch {
                  toast.error("Chưa hoàn tác được. Thử lại nhé.");
                }
              },
            },
          });
        } else {
          toast.success(
            target.matchedPlannedItemId
              ? "Đã xóa giao dịch. Kế hoạch đã khớp trở lại trạng thái dự kiến."
              : "Đã xóa giao dịch.",
          );
        }
        setDeleting(null);
        router.refresh();
      } else {
        setDeleteError(result.error.message || "Chưa xóa được. Thử lại nhé.");
      }
    } catch {
      setDeleteError("Chưa xác nhận được kết quả. Thử lại để lấy trạng thái thao tác.");
    } finally {
      setDeletePending(false);
    }
  };

  const spendingOf = new Map(vm.dailySpending.map((d) => [d.date, d.amount]));
  // Đang lọc riêng thu / chuyển / điều chỉnh thì tổng chi luôn 0, không hiện.
  const showDaySpending =
    !vm.query.type || vm.query.type === "expense" || vm.query.type === "refund";

  // Nhóm theo ngày (bảng desktop và danh sách mobile).
  const groups: { date: LocalDate; items: TransactionRowVM[] }[] = [];
  for (const t of vm.items) {
    const last = groups[groups.length - 1];
    if (last && last.date === t.date) last.items.push(t);
    else groups.push({ date: t.date, items: [t] });
  }

  return (
    <div className="flex flex-col gap-4">
      <TransactionFilters
        key={searchParams.toString()}
        query={vm.query}
        payDay={payDay}
        today={today}
        accounts={vm.options.accounts}
        categories={vm.options.categories}
        defaultKind={defaultKind}
      />

      <p className="text-sm text-muted-foreground" aria-live="polite">
        <span className="num">{vm.pagination.totalItems}</span> giao dịch · Thu{" "}
        <span className="num font-medium text-foreground">{money.format(vm.totals.income)}</span>{" "}
        <ApproxVnd value={vm.totals.income} testId="approx-vnd-income" /> · Chi{" "}
        <span className="num font-medium text-foreground">{money.format(vm.totals.spending)}</span>{" "}
        <ApproxVnd value={vm.totals.spending} testId="approx-vnd-spending" />
        {vm.totals.spendingAfterToday ? (
          // #31: Trang chủ/Báo cáo chỉ tính chi đến hết hôm nay; nói rõ phần ghi trước cho ngày sau.
          <>
            {" "}
            (gồm <span className="num">{money.format(vm.totals.spendingAfterToday)}</span> ghi cho
            ngày sau hôm nay)
          </>
        ) : null}
      </p>

      {vm.items.length === 0 ? (
        hasFilters ? (
          <EmptyState
            title="Không có giao dịch khớp bộ lọc."
            action={
              <Button variant="outline" asChild>
                <Link
                  href={`${pathname}?${(() => {
                    const p = new URLSearchParams(searchParams.toString());
                    for (const k of ["account", "category", "type", "q", "page"]) p.delete(k);
                    return p.toString();
                  })()}`}
                >
                  Xóa bộ lọc
                </Link>
              </Button>
            }
          />
        ) : (
          <EmptyState
            title="Chưa có giao dịch trong khoảng này."
            action={
              <Button type="button" onClick={openQuickAdd}>
                <Plus aria-hidden="true" />
                Thêm giao dịch
              </Button>
            }
          />
        )
      ) : (
        <>
          {/* Desktop: bảng */}
          <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block">
            <table className="w-full text-sm" data-testid="transactions-table">
              <caption className="sr-only">Danh sách giao dịch, mới nhất trước</caption>
              <thead className="bg-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Ngày
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Nội dung
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Tài khoản
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Danh mục
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    Số tiền
                  </th>
                  <th scope="col" className="w-14 px-2 py-3">
                    <span className="sr-only">Thao tác</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <Fragment key={g.date}>
                    <tr className="border-t border-border bg-muted/50">
                      <th
                        scope="colgroup"
                        colSpan={6}
                        className="px-4 py-2 text-left type-caption font-semibold text-muted-foreground"
                      >
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="num">{fmtDate(g.date, today)}</span>
                          {showDaySpending ? (
                            <DaySpending
                              amount={spendingOf.get(g.date) ?? 0}
                              filtered={hasFilters}
                            />
                          ) : null}
                        </span>
                      </th>
                    </tr>
                    {g.items.map((t) => (
                      <tr key={t.id} className="border-t border-border">
                        <td className="num px-4 py-1 text-muted-foreground">
                          {fmtDate(t.date, today)}
                        </td>
                        <th scope="row" className="px-4 py-1 text-left font-medium">
                          <button
                            type="button"
                            className="min-h-11 text-left underline-offset-4 hover:underline"
                            onClick={() => setViewing(t)}
                          >
                            {describeTransaction(t)}
                          </button>
                        </th>
                        <td className="px-4 py-1">{accountText(t)}</td>
                        <td className="px-4 py-1 text-muted-foreground">{categoryText(t)}</td>
                        <td className="px-4 py-1 text-right">
                          <AmountCell t={t} filteredByAccount={filteredByAccount} />
                        </td>
                        <td className="px-2 py-1 text-right">
                          <RowMenu
                            t={t}
                            onEdit={() => setEditing(t)}
                            onDelete={() => setDeleting(t)}
                            onMatch={actions.findMatchCandidates ? () => setMatching(t) : undefined}
                          />
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile: danh sách theo ngày */}
          <div className="flex flex-col gap-4 md:hidden" data-testid="transactions-list">
            {groups.map((g) => (
              <section key={g.date} aria-label={fmtDateFull(g.date)}>
                <div className="mb-1 flex items-baseline justify-between gap-3 px-1 type-caption font-semibold text-muted-foreground">
                  <h2 className="num">{fmtDate(g.date, today)}</h2>
                  {showDaySpending ? (
                    <DaySpending amount={spendingOf.get(g.date) ?? 0} filtered={hasFilters} />
                  ) : null}
                </div>
                <ul className="divide-y divide-border rounded-xl border border-border bg-card">
                  {g.items.map((t) => (
                    <li key={t.id} className="flex items-center gap-2 py-1 pr-1 pl-3">
                      <button
                        type="button"
                        onClick={() => setViewing(t)}
                        className="flex min-h-12 min-w-0 flex-1 flex-col items-start text-left"
                      >
                        <span className="flex w-full items-baseline justify-between gap-2">
                          <span className="truncate font-medium">{describeTransaction(t)}</span>
                          <AmountCell t={t} filteredByAccount={filteredByAccount} />
                        </span>
                        <span className="truncate type-caption font-medium text-muted-foreground">
                          {accountText(t)} · {categoryText(t)}
                        </span>
                      </button>
                      <RowMenu
                        t={t}
                        onEdit={() => setEditing(t)}
                        onDelete={() => setDeleting(t)}
                        onMatch={actions.findMatchCandidates ? () => setMatching(t) : undefined}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

          {totalPages > 1 ? (
            <nav aria-label="Phân trang" className="flex items-center justify-between gap-2">
              {page > 1 ? (
                <Button variant="outline" asChild>
                  <Link href={pageHref(page - 1)}>Trang trước</Link>
                </Button>
              ) : (
                <Button variant="outline" disabled>
                  Trang trước
                </Button>
              )}
              <span className="num text-sm text-muted-foreground">
                Trang {page}/{totalPages}
              </span>
              {page < totalPages ? (
                <Button variant="outline" asChild>
                  <Link href={pageHref(page + 1)}>Trang sau</Link>
                </Button>
              ) : (
                <Button variant="outline" disabled>
                  Trang sau
                </Button>
              )}
            </nav>
          ) : null}
        </>
      )}

      {/* Chi tiết */}
      <Dialog open={viewing !== null} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="sm:max-w-md">
          {viewing ? (
            <>
              <DialogHeader>
                <DialogTitle className="text-lg font-semibold">
                  {describeTransaction(viewing)}
                </DialogTitle>
                <DialogDescription className="num">
                  {TRANSACTION_TYPE_UI[viewing.type].label} · {fmtDateFull(viewing.date)}
                </DialogDescription>
              </DialogHeader>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">Số tiền</dt>
                <dd className="num text-right font-semibold">{money.format(viewing.amount)}</dd>
                <dt className="text-muted-foreground">Tài khoản</dt>
                <dd className="text-right">{accountText(viewing)}</dd>
                {viewing.splits.map((s, i) => (
                  <div key={s.id} className="contents">
                    <dt className="text-muted-foreground">
                      {viewing.splits.length > 1
                        ? `Dòng ${i + 1} · ${s.category.name}`
                        : s.category.name}
                    </dt>
                    <dd className="num text-right">{money.format(s.amount)}</dd>
                  </div>
                ))}
                {viewing.fee ? (
                  <>
                    <dt className="text-muted-foreground">
                      Phí chuyển · {viewing.fee.category.name}
                    </dt>
                    <dd className="num text-right">{money.format(viewing.fee.amount)}</dd>
                  </>
                ) : null}
                {viewing.feeOfTransactionId ? (
                  <>
                    <dt className="text-muted-foreground">Liên kết</dt>
                    <dd className="text-right">Phí của một giao dịch chuyển nội bộ</dd>
                  </>
                ) : null}
                {viewing.note ? (
                  <>
                    <dt className="text-muted-foreground">Ghi chú</dt>
                    <dd className="text-right">{viewing.note}</dd>
                  </>
                ) : null}
              </dl>
              <div className="flex flex-wrap justify-end gap-2">
                {viewing.type === "expense" ? (
                  <Button variant="outline" asChild>
                    <Link href={`/nguoi?giao-dich=${encodeURIComponent(viewing.id)}`}>
                      Chi hộ, chia tiền
                    </Link>
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  onClick={() => {
                    setDeleting(viewing);
                    setViewing(null);
                  }}
                >
                  <Trash2 aria-hidden="true" />
                  Xóa giao dịch
                </Button>
                {!viewing.feeOfTransactionId ? (
                  <Button
                    onClick={() => {
                      setEditing(viewing);
                      setViewing(null);
                    }}
                  >
                    <Pencil aria-hidden="true" />
                    Sửa giao dịch
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <TransactionSheet
        open={editing !== null}
        onOpenChange={(o) => {
          if (!o) {
            setEditing(null);
            setEditPrefill(undefined);
          }
        }}
        initial={editing ?? undefined}
        prefill={editPrefill}
        today={today}
        accounts={vm.options.accounts}
        categories={vm.options.categories}
        actions={actions}
        currentRange={{ start: vm.range.start, endExclusive: vm.range.endExclusive }}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => {
          if (!o) {
            setDeleting(null);
            setDeleteError(null);
          }
        }}
        title="Xóa giao dịch này?"
        confirmLabel="Xóa giao dịch"
        pendingLabel="Đang xóa…"
        pending={deletePending}
        destructive
        onConfirm={confirmDelete}
        error={deleteError}
      >
        {deleting ? (
          <>
            <p className="num font-medium">
              {describeTransaction(deleting)} · {fmtDateFull(deleting.date)} ·{" "}
              {money.format(deleting.amount)}
            </p>
            <p>Số dư, chi tiêu và ngân sách liên quan sẽ được tính lại.</p>
            {deleting.fee ? (
              <p className="font-semibold">
                Khoản phí {money.format(deleting.fee.amount)} đi kèm cũng sẽ được xóa.
              </p>
            ) : null}
            {deleting.inClosedPeriod ? (
              <p className="font-semibold">
                Kỳ đã chốt chứa ngày {fmtDate(deleting.date, today)} sẽ cần xem lại.
              </p>
            ) : null}
          </>
        ) : null}
      </ConfirmDialog>
      {matching && actions.findMatchCandidates && actions.matchPlannedItem ? (
        <TransactionMatchPanel
          key={matching.id}
          open
          onOpenChange={(o) => !o && setMatching(null)}
          transaction={matching}
          today={today}
          actions={{
            findMatchCandidates: actions.findMatchCandidates,
            matchPlannedItem: actions.matchPlannedItem,
          }}
        />
      ) : null}
    </div>
  );
}
