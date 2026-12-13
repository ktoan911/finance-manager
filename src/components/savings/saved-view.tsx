"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import type { SavingsOverviewVM, SavingsScenarioSummaryVM } from "@/contracts/savings";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { EmptyState } from "@/components/states/empty-state";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { formatDateFullVi } from "@/domain/dates";
import { moneyFor } from "./bits";
import { currencyBadge } from "./compare-view";
import { applyRateTable, draftFromInput, parseDraft } from "./draft-model";
import { SaveScenarioDialog, type SaveScenarioAction } from "./save-scenario-dialog";
import { useSavings } from "./savings-context";

export interface SavedActions {
  save: SaveScenarioAction;
  remove: (input: { id: string }) => Promise<Result<{ id: string; deletedReminders: number }>>;
}

export function SavedView({
  overview,
  actions,
}: {
  overview: SavingsOverviewVM;
  actions: SavedActions;
}) {
  const router = useRouter();
  const { draft, replaceDraft, result, stale, currency } = useSavings();
  const [toDelete, setToDelete] = useState<SavingsScenarioSummaryVM | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [pending, start] = useTransition();
  const current = result && !stale ? parseDraft(draft, currency).input : null;

  function copy(s: SavingsScenarioSummaryVM, withNewRates: boolean) {
    let next = draftFromInput(s.input, draft);
    if (withNewRates && s.rateTableId) {
      const table = overview.rateTables.find((t) => t.id === s.rateTableId);
      if (table) next = applyRateTable(next, table, Number(next.termMonths));
    }
    replaceDraft(next);
    router.push("/tiet-kiem");
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-block font-[650]">Kịch bản đã lưu</h2>
        {current ? (
          <Button type="button" onClick={() => setSaveOpen(true)}>
            <Plus aria-hidden="true" />
            Tạo kịch bản
          </Button>
        ) : (
          <Button asChild>
            <Link href="/tiet-kiem">
              <Plus aria-hidden="true" />
              Tạo kịch bản
            </Link>
          </Button>
        )}
      </div>
      {overview.scenarios.length === 0 ? (
        <EmptyState
          title="Chưa có kịch bản đã lưu"
          description="Chưa có kịch bản đã lưu. Thử một phép tính để bắt đầu."
          action={
            <Button asChild>
              <Link href="/tiet-kiem">Mở Máy tính</Link>
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-2" data-testid="scenario-list">
          {overview.scenarios.map((s) => (
            <li
              key={s.id}
              className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4"
              data-testid="scenario-item"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-semibold">
                  {s.name}
                  {s.currencyDiffers ? (
                    <span
                      className="ml-2 rounded border border-border px-1.5 text-caption font-semibold"
                      data-testid="currency-badge"
                    >
                      {currencyBadge(s.currency)}
                    </span>
                  ) : null}
                </h3>
                <span className="num text-lg font-semibold">
                  {s.bestFinalTotal !== null ? moneyFor(s.currency)(s.bestFinalTotal) : "—"}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-muted-foreground">Ngày tính</dt>
                  <dd className="num">{formatDateFullVi(s.calculatedOn)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Bảng lãi dùng</dt>
                  <dd>{s.rateTableLabel ?? "Nhập trực tiếp"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Tính đến</dt>
                  <dd className="num">{formatDateFullVi(s.endDate)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Phương án cao nhất</dt>
                  <dd>{s.bestLabel ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Thuế</dt>
                  <dd>{s.taxLabel}</dd>
                </div>
                {s.goalName ? (
                  <div>
                    <dt className="text-muted-foreground">Quỹ mục tiêu</dt>
                    <dd>{s.goalName}</dd>
                  </div>
                ) : null}
                {s.targetAmount !== null ? (
                  <div>
                    <dt className="text-muted-foreground">Mục tiêu</dt>
                    <dd className="num">{moneyFor(s.currency)(s.targetAmount)}</dd>
                  </div>
                ) : null}
                <div>
                  <dt className="text-muted-foreground">Nhắc đáo hạn</dt>
                  <dd>{s.reminderCount}</dd>
                </div>
              </dl>
              {s.note ? <p className="text-sm text-muted-foreground">{s.note}</p> : null}
              {s.rateTableChanged ? (
                <Notice tone="info">Bảng lãi nguồn đã đổi. Tính lại để xem số mới.</Notice>
              ) : null}
              {s.modelChanged ? (
                <Notice tone="info">Giả định của hệ thống đã đổi kể từ bản tính này.</Notice>
              ) : null}
              {s.goalId && !s.goalName ? (
                <Notice tone="info">
                  Quỹ liên kết đã thay đổi. Bản đã lưu dùng mục tiêu ban đầu.
                </Notice>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm">
                  <Link href={`/tiet-kiem/so-sanh?kich-ban=${s.id}`}>Mở kết quả cũ</Link>
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => copy(s, false)}>
                  {s.currencyDiffers ? "Tính lại theo đơn vị hiện tại" : "Sao chép để thử"}
                </Button>
                {s.rateTableId ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => copy(s, true)}>
                    Tính lại với bảng lãi mới
                  </Button>
                ) : null}
                <Button asChild size="sm" variant="outline">
                  <Link href={`/tiet-kiem/dao-han?kich-ban=${s.id}`}>Đáo hạn</Link>
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setToDelete(s)}>
                  Xóa kịch bản
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {overview.reminders.length > 0 ? (
        <section aria-label="Nhắc trước đáo hạn" className="flex flex-col gap-2">
          <h2 className="text-block font-[650]">Nhắc trước đáo hạn</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {overview.reminders.map((r) => (
              <li key={r.id} className="rounded-lg border border-border bg-card px-3 py-2">
                {r.due ? <strong>Đến hạn nhắc · </strong> : null}
                Nhắc vào {formatDateFullVi(r.remindOn)} · {r.bookLabel} ({r.scenarioName}) đáo hạn{" "}
                {formatDateFullVi(r.maturityDate)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={`Xóa kịch bản ${toDelete?.name ?? ""}?`}
        confirmLabel="Xóa kịch bản"
        cancelLabel="Hủy"
        destructive
        pending={pending}
        onConfirm={() =>
          start(async () => {
            if (!toDelete) return;
            const res = await actions.remove({ id: toDelete.id });
            if (!res.ok) {
              toast.error(res.error.message);
              return;
            }
            setToDelete(null);
            toast.success("Đã xóa kịch bản.");
            router.refresh();
          })
        }
      >
        {toDelete?.reminderCount ?? 0} lời nhắc đáo hạn gắn với bản này cũng sẽ bị xóa.
      </ConfirmDialog>
      {current && result ? (
        <SaveScenarioDialog
          open={saveOpen}
          onOpenChange={setSaveOpen}
          calc={current}
          computedCurrency={result.currency}
          goals={overview.goals}
          defaultGoalId={draft.goalId}
          save={actions.save}
          summary={`Gốc ${moneyFor(result.currency)(result.totalPrincipal)} · Tính đến ${formatDateFullVi(result.endDate)} · Thuế ${result.taxLabel}`}
        />
      ) : null}
    </div>
  );
}
