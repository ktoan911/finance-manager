"use client";

import { useMoney } from "@/components/providers/currency-provider";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowRight, History, LockKeyhole, TriangleAlert } from "lucide-react";
import {
  UNASSIGNED_LABEL,
  type AdvanceSummaryVM,
  type BudgetMovementSideVM,
  type BudgetMovementVM,
  type BudgetPeriodVM,
  type MovementKind,
} from "@/contracts";
import { tokyoDateOf, type LocalDate } from "@/domain/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { FormError } from "@/components/forms/field";
import { EmptyState } from "@/components/states/empty-state";
import { Notice } from "@/components/states/notice";
import { useActionForm } from "@/hooks/use-action-form";
import { fmtDate, fmtRange } from "@/lib/ui/format";
import type { BudgetContext } from "./budget-dialogs";

const KIND_LABEL: Record<MovementKind, string> = {
  adjustment: "Điều chỉnh",
  transfer: "Chuyển",
  advance: "Ứng",
  rollover: "Chuyển dư",
  reversal: "Khoản đảo",
  goal_hold: "Giữ tiền cho quỹ",
  goal_release: "Rút từ quỹ",
};

function sideText(side: BudgetMovementSideVM | null, vm: BudgetPeriodVM): string {
  if (!side) return "—";
  const name = side.goal ? side.goal.name : side.category ? side.category.name : UNASSIGNED_LABEL;
  if (side.period && side.period.start !== vm.period.start)
    return `${name} · ${fmtRange(side.period, vm.today)}`;
  return name;
}

// ---------------------------------------------------------------------------
// Bù kỳ sau
// ---------------------------------------------------------------------------

/** "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000" kèm tên danh mục; nhiều danh mục thì từng dòng. */
export function AdvanceSummaryLine({
  summary,
  today,
  historyHref,
  onOpenHistory,
}: {
  summary: AdvanceSummaryVM;
  today: LocalDate;
  historyHref?: string;
  onOpenHistory?: () => void;
}) {
  const money = useMoney();
  const items =
    summary.items.length > 0
      ? summary.items
      : [
          {
            category: null,
            amount: summary.owedToNextPeriod,
            nextPeriodBase: summary.owedToNextPeriod,
            nextPeriodRemaining: summary.nextPeriodRemaining,
          },
        ];
  return (
    <section
      aria-label="Bù kỳ sau"
      className="flex flex-col gap-2 rounded-xl border border-forecast/30 bg-forecast-surface px-4 py-3"
      data-testid="advance-summary"
    >
      {items.map((it, i) => (
        <p key={it.category?.id ?? i} className="num flex flex-wrap items-baseline gap-x-2 text-sm">
          <strong className="text-base text-forecast">Bù kỳ sau {money.format(it.amount)}</strong>
          <span aria-hidden="true" className="text-muted-foreground">
            ·
          </span>
          <strong className="text-base">Kỳ sau còn {money.format(it.nextPeriodRemaining)}</strong>
          {it.category ? <span className="text-muted-foreground">· {it.category.name}</span> : null}
        </p>
      ))}
      <p className="num type-caption font-medium text-muted-foreground">
        Kỳ sau {fmtRange(summary.nextPeriod, today)}
        {onOpenHistory ? (
          <>
            {" · "}
            <button
              type="button"
              onClick={onOpenHistory}
              className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
            >
              Xem khoản ứng
            </button>
          </>
        ) : historyHref ? (
          <>
            {" · "}
            <Link
              href={historyHref}
              className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
            >
              Xem khoản ứng
            </Link>
          </>
        ) : null}
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Lịch sử phân bổ
// ---------------------------------------------------------------------------

export function HistoryDialog({
  ctx,
  open,
  onOpenChange,
}: {
  ctx: BudgetContext;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const money = useMoney();
  const { vm, actions } = ctx;
  const router = useRouter();
  const form = useActionForm();
  const [reversing, setReversing] = useState<BudgetMovementVM | null>(null);
  const byId = new Map(vm.movements.map((m) => [m.id, m]));

  const confirmReverse = async () => {
    if (!reversing) return;
    const r = await form.run((key) =>
      actions.reverseMovement({ idempotencyKey: key, movementId: reversing.id, reason: "" }),
    );
    if (r?.ok) {
      toast.success("Đã đảo khoản phân bổ.");
      setReversing(null);
      router.refresh();
    }
  };

  return (
    <>
      <ResponsiveDialog
        open={open}
        onOpenChange={onOpenChange}
        title="Lịch sử phân bổ"
        description={`Kỳ ${fmtRange(vm.period, vm.today)}`}
        className="sm:max-w-2xl"
        testId="history-dialog"
      >
        {vm.movements.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có thay đổi phân bổ trong kỳ này.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {vm.movements.map((m) => {
              const reversedBy = m.reversedByMovementId
                ? byId.get(m.reversedByMovementId)
                : undefined;
              const day = tokyoDateOf(m.createdAt);
              return (
                <li key={m.id} className="flex flex-col gap-1 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="num text-sm text-muted-foreground">
                      {fmtDate(day, vm.today)} ·{" "}
                      <span className="font-medium text-foreground">{KIND_LABEL[m.kind]}</span>
                    </span>
                    <span className="num font-semibold">{money.format(m.amount)}</span>
                  </div>
                  <p className="flex flex-wrap items-center gap-1 text-sm">
                    {sideText(m.from, vm)}
                    <ArrowRight aria-label="sang" className="size-4 text-muted-foreground" />
                    {sideText(m.to, vm)}
                  </p>
                  {m.reason ? <p className="text-sm text-muted-foreground">{m.reason}</p> : null}
                  <div className="flex flex-wrap items-center gap-2">
                    {m.reversedByMovementId ? (
                      <Badge variant="outline">
                        Đã đảo
                        {reversedBy
                          ? ` ngày ${fmtDate(tokyoDateOf(reversedBy.createdAt), vm.today)}`
                          : ""}
                      </Badge>
                    ) : m.kind === "reversal" ? (
                      <Badge variant="outline">Khoản đảo</Badge>
                    ) : (
                      <Badge variant="secondary">Đang áp dụng</Badge>
                    )}
                    {m.touchesClosedPeriod ? (
                      <Badge variant="outline" className="gap-1">
                        <LockKeyhole aria-hidden="true" className="size-3" />
                        Kỳ đã chốt
                      </Badge>
                    ) : null}
                    {m.canReverse ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="ml-auto"
                        onClick={() => setReversing(m)}
                      >
                        Đảo khoản
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </ResponsiveDialog>
      <ConfirmDialog
        open={reversing !== null}
        onOpenChange={(o) => !o && setReversing(null)}
        title="Đảo khoản phân bổ này?"
        confirmLabel="Xác nhận đảo"
        pendingLabel="Đang lưu…"
        pending={form.pending}
        onConfirm={confirmReverse}
        error={form.formError}
      >
        {reversing ? (
          <>
            <p className="num">
              Sổ Tiền sẽ ghi khoản đảo {money.format(reversing.amount)} và giữ khoản gốc trong lịch
              sử.
            </p>
            {reversing.touchesClosedPeriod ? (
              <p className="font-semibold">Kỳ đã chốt bị ảnh hưởng sẽ cần xem lại.</p>
            ) : null}
          </>
        ) : null}
      </ConfirmDialog>
    </>
  );
}

// ---------------------------------------------------------------------------
// Chốt kỳ
// ---------------------------------------------------------------------------

export function ClosePeriodDialog({
  ctx,
  open,
  onOpenChange,
  onCoverShortfall,
}: {
  ctx: BudgetContext;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCoverShortfall: (categoryId: string) => void;
}) {
  const money = useMoney();
  const { vm, actions } = ctx;
  const router = useRouter();
  const form = useActionForm();
  const { closing } = vm;
  const label = fmtRange(vm.period, vm.today);
  const hasShortfall = closing.overspent.length > 0;

  const submit = async () => {
    const r = await form.run(() => actions.closePeriod({ periodStart: vm.period.start }));
    if (r?.ok) {
      toast.success(`Đã chốt kỳ ${label}.`);
      onOpenChange(false);
      router.refresh();
    }
  };

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Chốt kỳ ${label}?`}
      description="Xem các khoản dư và nơi chuyển đến trước khi chốt."
      initialFocus="[data-cancel]"
    >
      {closing.blockers.length > 0 ? (
        <Notice tone="warning" title="Chưa chốt được kỳ này">
          <ul className="list-disc pl-4">
            {closing.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      <section aria-label="Thâm hụt chưa bù" className="flex flex-col gap-2">
        <h3 className="font-semibold">Thâm hụt chưa bù</h3>
        {hasShortfall ? (
          <ul className="flex flex-col gap-2">
            {closing.overspent.map((o) => (
              <li
                key={o.category.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-over-budget/40 bg-over-budget-surface px-3 py-2"
              >
                <span className="num text-sm">
                  <strong>{o.category.name}</strong> thiếu{" "}
                  <strong className="text-over-budget">{money.format(-o.remaining)}</strong>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onCoverShortfall(o.category.id)}
                >
                  Bù thâm hụt
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Không có danh mục thâm hụt.</p>
        )}
      </section>
      <section aria-label="Phần dư và nơi chuyển đến" className="flex flex-col gap-2">
        <h3 className="font-semibold">Phần dư và nơi chuyển đến</h3>
        {closing.rolloverPreview.length > 0 ? (
          <ul className="divide-y divide-border text-sm">
            {closing.rolloverPreview.map((r) => (
              <li
                key={r.category.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <span className="flex items-center gap-1">
                  {r.category.name}
                  <ArrowRight aria-label="sang" className="size-4 text-muted-foreground" />
                  {r.destinationLabel}
                </span>
                <span className="num font-semibold">{money.format(r.amount)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Không có phần dư để chuyển.</p>
        )}
      </section>
      {hasShortfall ? (
        <p className="flex gap-2 rounded-lg border border-warning/40 bg-warning-surface px-3 py-2 text-sm text-warning">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            {closing.overspent
              .map((o) => `${o.category.name} thiếu ${money.format(-o.remaining)}`)
              .join(", ")}
            . Khoản thiếu sẽ nằm trong số liệu chốt và không tự chuyển sang kỳ sau.
          </span>
        </p>
      ) : null}
      <FormError message={form.formError} />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          data-cancel
          onClick={() => onOpenChange(false)}
          disabled={form.pending}
        >
          Hủy
        </Button>
        <Button type="button" onClick={submit} disabled={form.pending || !closing.canClose}>
          {form.pending ? "Đang chốt kỳ…" : hasShortfall ? "Tiếp tục chốt" : "Xác nhận chốt kỳ"}
        </Button>
      </div>
    </ResponsiveDialog>
  );
}

// ---------------------------------------------------------------------------
// Cờ xem lại
// ---------------------------------------------------------------------------

export function ReviewFlagBanner({
  ctx,
  onCreateAdjustment,
}: {
  ctx: BudgetContext;
  onCreateAdjustment: (flagIds: string[]) => void;
}) {
  const { vm, actions } = ctx;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const unresolved = vm.reviewFlags.filter((f) => f.resolvedAt === null);
  if (unresolved.length === 0) return null;
  const closedDay =
    vm.period.status === "closed" && vm.closing.closedAt
      ? fmtDate(tokyoDateOf(vm.closing.closedAt), vm.today)
      : null;

  const resolve = async (id: string) => {
    setPendingId(id);
    try {
      const r = await actions.resolveReviewFlag({ flagId: id });
      if (r.ok) {
        toast.success("Đã đánh dấu đã xử lý.");
        router.refresh();
      } else toast.error(r.error.message);
    } catch {
      toast.error("Chưa lưu được. Thử lại nhé.");
    } finally {
      setPendingId(null);
    }
  };

  return (
    <>
      <Notice
        tone="warning"
        role="status"
        title="Kỳ đã chốt có thay đổi cần xem lại"
        action={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
              Xem thay đổi
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => onCreateAdjustment(unresolved.map((f) => f.id))}
            >
              Tạo điều chỉnh
            </Button>
          </>
        }
      >
        Có <span className="num font-semibold">{unresolved.length}</span> thay đổi sau khi chốt
        {closedDay ? ` ngày ${closedDay}` : ""}.
      </Notice>
      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        title="Thay đổi sau khi chốt"
        description={`Kỳ ${fmtRange(vm.period, vm.today)}`}
      >
        <ul className="divide-y divide-border">
          {vm.reviewFlags.map((f) => (
            <li
              key={f.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
            >
              <span>
                <span className="num text-muted-foreground">
                  {fmtDate(tokyoDateOf(f.createdAt), vm.today)} ·{" "}
                </span>
                {f.message}
              </span>
              {f.resolvedAt ? (
                <Badge variant="secondary">Đã xử lý</Badge>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pendingId === f.id}
                  onClick={() => resolve(f.id)}
                >
                  {pendingId === f.id ? "Đang lưu…" : "Đánh dấu đã xử lý"}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </ResponsiveDialog>
    </>
  );
}

// ---------------------------------------------------------------------------
// Chưa có ngân sách (D6a)
// ---------------------------------------------------------------------------

export function BudgetSetupPanel({ ctx }: { ctx: BudgetContext }) {
  const money = useMoney();
  const { vm, actions } = ctx;
  const router = useRouter();
  const form = useActionForm();
  const [open, setOpen] = useState(false);
  const label = fmtRange(vm.period, vm.today);
  const setup = vm.setup;

  const submit = async () => {
    const r = await form.run((key) =>
      actions.setupBudgetPeriod({ idempotencyKey: key, periodStart: vm.period.start }),
    );
    if (r?.ok) {
      toast.success(
        r.replayed ? `Ngân sách kỳ ${label} đã có.` : `Đã thiết lập ngân sách cho kỳ ${label}.`,
      );
      setOpen(false);
      router.refresh();
    }
  };

  return (
    <>
      <EmptyState
        icon={<History aria-hidden="true" />}
        title={`Chưa có ngân sách cho ${label}.`}
        description="Các số bên dưới là bản dự kiến theo hạn mức mặc định."
        action={
          <Button type="button" onClick={() => setOpen(true)} data-testid="setup-budget">
            Thiết lập ngân sách
          </Button>
        }
      />
      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        title={`Thiết lập ngân sách cho kỳ ${label}`}
        description="Xem trước hạn mức cơ bản lấy từ hạn mức mặc định của các danh mục chi đang dùng."
        initialFocus="[data-cancel]"
      >
        {setup && setup.previewAllocations.length > 0 ? (
          <table className="w-full text-sm">
            <caption className="sr-only">Hạn mức cơ bản sẽ tạo</caption>
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="py-2 text-left font-semibold">
                  Danh mục
                </th>
                <th scope="col" className="py-2 text-right font-semibold">
                  Hạn mức cơ bản
                </th>
              </tr>
            </thead>
            <tbody>
              {setup.previewAllocations.map((a) => (
                <tr key={a.category.id} className="border-b border-border">
                  <th scope="row" className="py-2 text-left font-medium">
                    {a.category.name}
                  </th>
                  <td className="num py-2 text-right">{money.format(a.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" className="py-2 text-left">
                  Tổng
                </th>
                <td className="num py-2 text-right font-semibold">
                  {money.format(setup.previewTotal)}
                </td>
              </tr>
            </tfoot>
          </table>
        ) : (
          <p className="text-sm">
            Chưa có danh mục chi nào đặt hạn mức mặc định. Bạn có thể thêm hạn mức cơ bản sau khi
            tạo kỳ.
          </p>
        )}
        {setup && setup.categoriesWithoutDefault.length > 0 ? (
          <p className="text-sm text-muted-foreground">
            Chưa có hạn mức mặc định: {setup.categoriesWithoutDefault.map((c) => c.name).join(", ")}
            .
          </p>
        ) : null}
        <FormError message={form.formError} />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            data-cancel
            onClick={() => setOpen(false)}
            disabled={form.pending}
          >
            Hủy
          </Button>
          <Button type="button" onClick={submit} disabled={form.pending}>
            {form.pending ? "Đang lưu…" : "Xác nhận tạo kỳ"}
          </Button>
        </div>
      </ResponsiveDialog>
    </>
  );
}
