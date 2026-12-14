"use client";

import { useMoney } from "@/components/providers/currency-provider";
import Link from "next/link";
import { useState } from "react";
import { useAiPrefill, type AiPrefill } from "@/hooks/use-ai-prefill";

const AI_GOAL_FORMS = ["goal"] as const;
import { ArrowLeft, Plus } from "lucide-react";
import type { CategoryRef } from "@/contracts";
import type { GoalDetailVM, GoalLedgerKind, GoalsListVM, GoalSummaryVM } from "@/contracts/wave2";
import { tokyoDateOf, type LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/states/empty-state";
import { Notice } from "@/components/states/notice";
import { LinkTabs, SectionHeader, StatusPill, linkClass } from "@/components/cashflow/w2-ui";
import { JarTransferButton, type JarActions } from "@/components/jars/jar-transfer-dialog";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import {
  ArchiveGoalDialog,
  GoalFormPanel,
  GoalMovementPanel,
  goalDateLabel,
  type GoalActions,
  type PeriodOption,
} from "./goal-forms";

const LEDGER_LABEL: Record<GoalLedgerKind, string> = {
  hold: "Nạp",
  release: "Rút",
  rollover: "Chuyển dư",
  spending: "Chi bằng quỹ",
  reversal: "Đảo",
  template: "Áp dụng mẫu",
};

/** Thanh tiến độ 0 → mục tiêu (`--chart-1`), luôn kèm số và tỉ lệ bằng chữ (charts.md). */
function Progress({ goal }: { goal: GoalSummaryVM }) {
  const money = useMoney();
  const pct = Math.min(100, goal.progressPct ?? 0);
  return (
    <div className="flex flex-col gap-1">
      <div
        role="img"
        aria-label={goal.targetAmount ? `Đã giữ ${pct}% mục tiêu` : "Chưa có mục tiêu"}
        className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-chart-1" style={{ width: `${pct}%` }} />
      </div>
      <p className="num type-caption font-medium text-muted-foreground">
        {money.format(goal.held)}
        {goal.targetAmount
          ? ` / ${money.format(goal.targetAmount)} · ${goal.progressPct ?? 0}%`
          : ""}
      </p>
    </div>
  );
}

function goalPills(g: GoalSummaryVM, today: LocalDate) {
  return (
    <span className="flex flex-wrap gap-1">
      {g.achieved ? <StatusPill tone="positive">Đã đạt mục tiêu</StatusPill> : null}
      {g.overdueShortfall ? (
        <StatusPill tone="negative">Hết hạn ngày {fmtDate(g.targetDate!, today)}</StatusPill>
      ) : null}
      {g.archived ? <StatusPill>Đã lưu trữ</StatusPill> : null}
    </span>
  );
}

function SavingsGoalLink({ goalId }: { goalId: string }) {
  return (
    <Button asChild variant="outline" size="sm">
      <Link href={`/tiet-kiem/tinh-nguoc?quy=${encodeURIComponent(goalId)}`}>
        Tính cách gửi tiết kiệm
      </Link>
    </Button>
  );
}

function GoalList({
  vm,
  selectedId,
  today,
  compact = false,
}: {
  vm: GoalsListVM;
  selectedId?: string;
  today: LocalDate;
  compact?: boolean;
}) {
  const q = vm.filter === "archived" ? "?loc=da-luu-tru" : "";
  return (
    <ul className={cn("grid gap-3", !compact && "lg:grid-cols-2")} data-testid="goal-list">
      {vm.goals.map((g) => (
        <li
          key={g.id}
          className={cn(
            "flex flex-col rounded-xl border bg-card hover:border-primary/50",
            selectedId === g.id ? "border-primary bg-accent/40" : "border-border",
          )}
        >
          <Link
            href={`/quy-muc-tieu/${encodeURIComponent(g.id)}${q}`}
            aria-current={selectedId === g.id ? "page" : undefined}
            className="flex min-h-11 flex-1 flex-col gap-2 rounded-xl p-4"
          >
            <span className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold">{g.name}</span>
              <span className="type-caption font-medium text-muted-foreground">
                {goalDateLabel(g)}
              </span>
            </span>
            <Progress goal={g} />
            {goalPills(g, today)}
          </Link>
          {!compact && !g.archived ? (
            <div className="px-4 pb-4">
              <SavingsGoalLink goalId={g.id} />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function FilterTabs({ filter }: { filter: GoalsListVM["filter"] }) {
  return (
    <LinkTabs
      label="Bộ lọc quỹ"
      items={[
        { href: "/quy-muc-tieu", label: "Đang dùng", active: filter === "active" },
        {
          href: "/quy-muc-tieu?loc=da-luu-tru",
          label: "Đã lưu trữ",
          active: filter === "archived",
        },
      ]}
    />
  );
}

/** `/quy-muc-tieu`: danh sách ưu tiên số đang giữ, tiến độ và hạn. */
export function GoalsListView({
  vm,
  today,
  actions,
  hint,
  jarActions,
}: {
  vm: GoalsListVM;
  today: LocalDate;
  actions: Pick<GoalActions, "createGoal" | "updateGoal">;
  /** D26: thẻ gợi ý AI ngay dưới tiêu đề. */
  hint?: React.ReactNode;
  /** D29: "Chuyển giữa các hũ". */
  jarActions?: JarActions;
}) {
  const money = useMoney();
  const [creating, setCreating] = useState(false);
  const [aiFill, setAiFill] = useState<AiPrefill | undefined>(undefined);
  // UX #14: `?ai=1&form=goal&name=…&targetAmount=…` từ trợ lý → mở form tạo quỹ đã điền sẵn.
  useAiPrefill(AI_GOAL_FORMS, (p) => {
    setAiFill(p);
    setCreating(true);
  });
  return (
    <div className="flex flex-col gap-5" data-testid="goals-view">
      <PageHeader
        title="Quỹ mục tiêu"
        actions={
          <>
            {jarActions ? <JarTransferButton actions={jarActions} today={today} /> : null}
            <Button type="button" onClick={() => setCreating(true)} data-testid="create-goal">
              <Plus aria-hidden="true" />
              Tạo quỹ
            </Button>
          </>
        }
      />
      {hint}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterTabs filter={vm.filter} />
        <p className="num text-sm" data-testid="goals-total">
          Tổng đang giữ <span className="type-kpi-2 font-[650]">{money.format(vm.totalHeld)}</span>
        </p>
      </div>
      {vm.goals.length === 0 ? (
        vm.filter === "active" ? (
          <EmptyState
            title="Chưa có quỹ. Tạo quỹ để dành tiền cho một mục tiêu."
            description="Tiền nạp được giữ khỏi số còn tiêu được, vẫn nằm trong tài khoản của bạn."
            action={
              <Button type="button" onClick={() => setCreating(true)}>
                Tạo quỹ
              </Button>
            }
          />
        ) : (
          <EmptyState title="Chưa có quỹ đã lưu trữ." />
        )
      ) : (
        <GoalList vm={vm} today={today} />
      )}
      {creating ? (
        <GoalFormPanel
          open
          onOpenChange={(o) => {
            setCreating(o);
            if (!o) setAiFill(undefined);
          }}
          prefill={aiFill}
          goal={null}
          today={today}
          actions={actions}
        />
      ) : null}
    </div>
  );
}

/** `/quy-muc-tieu/[id]`: desktop có cột danh sách bên trái, mobile chỉ chi tiết. */
export function GoalDetailView({
  list,
  detail,
  today,
  periods,
  categories,
  actions,
  jarActions,
}: {
  list: GoalsListVM;
  detail: GoalDetailVM;
  today: LocalDate;
  periods: PeriodOption[];
  categories: CategoryRef[];
  actions: GoalActions;
  /** D29: "Chuyển sang hũ khác" (nguồn là quỹ này). */
  jarActions?: JarActions;
}) {
  const money = useMoney();
  const g = detail.goal;
  const [panel, setPanel] = useState<"edit" | "date" | "hold" | "release" | "archive" | null>(null);
  const [aiFill, setAiFill] = useState<AiPrefill | undefined>(undefined);
  // UX #14: `?ai=1&form=goal&panel=hold|release|edit|archive&amount=…` → mở đúng ngăn đã điền sẵn.
  useAiPrefill(AI_GOAL_FORMS, (p) => {
    const target = (["edit", "hold", "release", "archive"] as const).find((x) => x === p.panel);
    setAiFill(p);
    setPanel(target ?? "hold");
  });
  const backHref = list.filter === "archived" ? "/quy-muc-tieu?loc=da-luu-tru" : "/quy-muc-tieu";
  const next = g.contributionPlan[0];
  return (
    <div className="grid gap-5 lg:grid-cols-12 lg:gap-6" data-testid="goal-detail-view">
      <aside className="hidden flex-col gap-3 lg:col-span-4 lg:flex" aria-label="Danh sách quỹ">
        <h2 className="type-block font-[650]">Quỹ mục tiêu</h2>
        <FilterTabs filter={list.filter} />
        <p className="num text-sm">Tổng đang giữ {money.format(list.totalHeld)}</p>
        <GoalList vm={list} selectedId={g.id} today={today} compact />
      </aside>
      <div className="flex flex-col gap-5 lg:col-span-8">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              asChild
              variant="ghost"
              size="icon"
              aria-label="Quay lại danh sách quỹ"
              className="lg:hidden"
            >
              <Link href={backHref}>
                <ArrowLeft aria-hidden="true" />
              </Link>
            </Button>
            <div className="min-w-0">
              <h1 className="type-page font-bold tracking-tight lg:type-page-lg">{g.name}</h1>
              <p className="text-sm text-muted-foreground">
                {goalDateLabel(g)}
                {g.note ? ` · ${g.note}` : ""}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {!g.archived ? (
              <>
                <Button type="button" onClick={() => setPanel("hold")} data-testid="goal-hold">
                  Nạp quỹ
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPanel("release")}
                  disabled={g.held <= 0}
                  data-testid="goal-release"
                >
                  Rút quỹ
                </Button>
                {jarActions ? (
                  <JarTransferButton
                    actions={jarActions}
                    today={today}
                    initialFrom={`goal:${g.id}`}
                    label="Chuyển sang hũ khác"
                  />
                ) : null}
                <Button type="button" variant="outline" onClick={() => setPanel("edit")}>
                  Sửa
                </Button>
                <Button type="button" variant="ghost" onClick={() => setPanel("archive")}>
                  Lưu trữ
                </Button>
                <SavingsGoalLink goalId={g.id} />
              </>
            ) : null}
          </div>
        </header>
        {goalPills(g, today)}

        <section
          aria-label="Tiến độ"
          className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-3 lg:p-5"
          data-testid="goal-progress"
        >
          <div>
            <p className="text-sm text-muted-foreground">Đang giữ</p>
            <p className="num type-kpi-2 font-[650] lg:type-kpi-2-lg">{money.format(g.held)}</p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Số tiền mục tiêu</p>
            <p className="num type-kpi-2 font-[650] lg:type-kpi-2-lg">
              {g.targetAmount ? money.format(g.targetAmount) : "—"}
            </p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Còn cần</p>
            <p className="num type-kpi-2 font-[650] lg:type-kpi-2-lg">
              {money.format(g.remainingToTarget)}
            </p>
          </div>
          <div className="sm:col-span-3">
            <Progress goal={g} />
          </div>
        </section>

        {g.overdueShortfall ? (
          <Notice
            tone="negative"
            title={`Hết hạn ngày ${fmtDate(g.targetDate!, today)}. Còn cần ${money.format(g.overdueShortfall)}.`}
            action={
              <Button type="button" variant="outline" onClick={() => setPanel("date")}>
                Đổi hạn mục tiêu
              </Button>
            }
          />
        ) : !g.targetDate && !g.achieved ? (
          <Notice
            tone="info"
            title="Chưa đặt hạn. Thêm hạn để xem lịch góp."
            action={
              <Button type="button" variant="outline" onClick={() => setPanel("date")}>
                Đổi hạn mục tiêu
              </Button>
            }
          />
        ) : null}

        {g.contributionPlan.length > 0 ? (
          <section aria-labelledby="plan-title" className="flex flex-col gap-2">
            <SectionHeader id="plan-title" title="Lịch góp" />
            <p className="num text-sm">
              {g.contributionPlan.length} kỳ còn lại · Gợi ý góp mỗi kỳ{" "}
              {next ? money.format(next.amount) : "—"}
            </p>
            <details className="rounded-xl border border-border bg-card p-3 text-sm">
              <summary className="min-h-11 cursor-pointer content-center font-medium text-primary">
                Xem lịch góp
              </summary>
              <table className="mt-2 w-full">
                <caption className="sr-only">Lịch góp dự kiến theo kỳ</caption>
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th scope="col" className="py-1 text-left font-medium">
                      Kỳ ngân sách
                    </th>
                    <th scope="col" className="py-1 text-right font-medium">
                      Góp
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {g.contributionPlan.map((c) => (
                    <tr key={c.period.start} className="border-b border-border">
                      <th scope="row" className="num py-1 text-left font-medium">
                        {c.period.label}
                      </th>
                      <td className="num py-1 text-right">{money.format(c.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 type-caption text-muted-foreground">
                Phần lẻ do làm tròn được góp vào kỳ cuối.
              </p>
            </details>
          </section>
        ) : null}

        <section aria-labelledby="history-title" className="flex flex-col gap-2">
          <SectionHeader id="history-title" title="Lịch sử" />
          {detail.history.length === 0 ? (
            <EmptyState title="Quỹ này chưa có hoạt động." />
          ) : (
            <div
              className="overflow-x-auto rounded-xl border border-border bg-card"
              tabIndex={0}
              role="region"
              aria-label="Bảng lịch sử quỹ"
            >
              <table className="w-full text-sm" data-testid="goal-history">
                <caption className="sr-only">Lịch sử nạp, rút và chuyển dư của quỹ</caption>
                <thead className="bg-muted">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left font-semibold">
                      Ngày
                    </th>
                    <th scope="col" className="px-3 py-2 text-left font-semibold">
                      Loại
                    </th>
                    <th scope="col" className="px-3 py-2 text-left font-semibold">
                      Nguồn/đích
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">
                      Số tiền
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">
                      Sau
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {detail.history.map((e) => {
                    // UX #20 (D12): dd/MM theo ngày Tokyo, có năm khi khác năm hiện tại.
                    const day = fmtDate(tokyoDateOf(e.createdAt), today);
                    return (
                      <tr key={e.id} className="border-t border-border">
                        <td className="num px-3 py-1">{day}</td>
                        <td className="px-3 py-1">{LEDGER_LABEL[e.kind]}</td>
                        <td className="px-3 py-1">
                          {e.transactionId ? (
                            <Link
                              href={`/giao-dich?q=${encodeURIComponent(e.transactionId)}`}
                              className={linkClass}
                            >
                              Xem giao dịch
                            </Link>
                          ) : e.period ? (
                            <Link
                              href={`/ngan-sach?range=payPeriod&anchor=${e.period.start}&lich-su=1`}
                              className={linkClass}
                            >
                              {e.category?.name ?? "Chưa phân bổ"} · {e.period.label}
                            </Link>
                          ) : (
                            <span>{e.reason || "—"}</span>
                          )}
                        </td>
                        <td className="num px-3 py-1 text-right font-semibold">
                          {money.format(e.amount, { sign: "always" })}
                        </td>
                        <td className="num px-3 py-1 text-right">{money.format(e.heldAfter)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {panel === "edit" || panel === "date" ? (
        <GoalFormPanel
          open
          onOpenChange={(o) => !o && setPanel(null)}
          goal={g}
          today={today}
          actions={actions}
          prefill={aiFill}
          focusDate={panel === "date"}
        />
      ) : null}
      {panel === "hold" || panel === "release" ? (
        <GoalMovementPanel
          open
          onOpenChange={(o) => !o && setPanel(null)}
          kind={panel}
          prefill={aiFill}
          goal={g}
          periods={periods}
          categories={categories}
          actions={actions}
        />
      ) : null}
      <ArchiveGoalDialog
        goal={g}
        rolloverSources={detail.rolloverSourceCategories}
        open={panel === "archive"}
        onOpenChange={(o) => !o && setPanel(null)}
        archiveGoal={actions.archiveGoal}
      />
    </div>
  );
}
