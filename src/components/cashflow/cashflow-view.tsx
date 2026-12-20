"use client";

import { showCurrencyChanged } from "@/hooks/use-action-form";

import { useMoney, useMoneyEpoch } from "@/components/providers/currency-provider";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Plus, ShoppingBag } from "lucide-react";
import type {
  CancelPlannedItemInput,
  CashflowVM,
  FormOptionsVM,
  PlannedItemRef,
  PlannedItemResult,
  Result,
} from "@/contracts";
import type { RecurringListVM } from "@/contracts/wave2";
import { diffDays, type DateRange, type LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PageHeader } from "@/components/shell/page-header";
import { MatchPanel, UnmatchDialog, type MatchActions } from "@/components/matching/match-panel";
import { RecurringTab } from "@/components/recurring/recurring-tab";
import type { RecurringActions } from "@/components/recurring/recurring-form";
import { SimulationPanel } from "@/components/simulation/simulation-panel";
import type { SimulationActions } from "@/components/simulation/simulation-form";
import { fmtDate } from "@/lib/ui/format";
import { ForecastTab } from "./forecast-tab";
import { PlanTab } from "./plan-tab";
import type { PlanContext, PlanSourceFilter, VirtualPlan } from "./plan-sources";
import { PlannedFormSheet, type PlannedActions } from "./planned-form";
import { useAiPrefill, type AiPrefill } from "@/hooks/use-ai-prefill";

const AI_CASHFLOW_FORMS = ["plan_item", "recurring"] as const;
import { LinkTabs } from "./w2-ui";
import type { DebitWarning } from "@/domain/automation";

export type CashflowTab = "du-bao" | "ke-hoach" | "dinh-ky";

export interface CashflowActions extends PlannedActions, MatchActions, SimulationActions {
  cancelPlannedItem: (input: CancelPlannedItemInput) => Promise<Result<PlannedItemResult>>;
  recurring: RecurringActions;
}

/** D49: tên tab bằng lời thường cho người mới. */
const TAB_LABEL: Record<CashflowTab, string> = {
  "du-bao": "Tổng quan",
  "ke-hoach": "Sắp thu/chi",
  "dinh-ky": "Định kỳ",
};

/** D49: mỗi tab một câu nói trang này để làm gì. */
const TAB_DESCRIPTION: Record<CashflowTab, string> = {
  "du-bao": "Từ hôm nay đến ngày lương: còn tiêu được bao nhiêu và sắp phải trả gì.",
  "ke-hoach":
    "Các khoản sắp thu hoặc sắp chi. Khi đã trả hay đã nhận thật, bấm Khớp để khoản đó không bị tính hai lần.",
  "dinh-ky":
    "Khoản lặp lại hằng tuần, hằng tháng hay hằng năm: lương, tiền nhà, hóa đơn, gói định kỳ. App tự đưa từng lần vào dự báo.",
};

/**
 * Màn Dòng tiền (D49): tab Tổng quan / Sắp thu-chi / Định kỳ (`?tab=`), giữ khoảng thời gian và ngày đang
 * chọn trên URL. "Nếu mua món này?" mở ngăn bên trên desktop, màn hình riêng trên mobile.
 */
export function CashflowView({
  tab,
  vm,
  options,
  plan,
  recurring,
  recurringRange,
  payDay,
  cardsWithSchedule,
  initialDay,
  initialSource,
  initialOccurrenceKey,
  actions,
  filter,
  debitWarnings = [],
}: {
  /** D51 · C1: tài khoản sắp thiếu tiền khi bị trừ tự động. */
  debitWarnings?: DebitWarning[];
  tab: CashflowTab;
  vm: CashflowVM;
  options: FormOptionsVM;
  plan: PlanContext;
  recurring: RecurringListVM;
  recurringRange: DateRange & { label: string };
  payDay: number;
  cardsWithSchedule: string[];
  initialDay: LocalDate | null;
  initialSource: PlanSourceFilter;
  initialOccurrenceKey: string | null;
  actions: CashflowActions;
  filter: React.ReactNode;
}) {
  const money = useMoney();
  const router = useRouter();
  const moneyEpoch = useMoneyEpoch();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const today = vm.today;

  const tabHref = (t: CashflowTab) => {
    const p = new URLSearchParams(searchParams.toString());
    ["tab", "khoan", "them", "lan", "nguon", "loai", "tt", "tk", "ngay"].forEach((k) =>
      p.delete(k),
    );
    if (t !== "du-bao") p.set("tab", t);
    const q = p.toString();
    return q ? `${pathname}?${q}` : pathname;
  };

  const openParam = searchParams.get("khoan");
  const [editing, setEditing] = useState<PlannedItemRef | "new" | null>(() => {
    if (searchParams.get("them") === "1") return "new";
    return vm.plannedItems.find((p) => p.id === openParam) ?? null;
  });
  const [formKey, setFormKey] = useState(0);
  const [cancelling, setCancelling] = useState<PlannedItemRef | null>(null);
  const [cancelPending, setCancelPending] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [matching, setMatching] = useState<PlannedItemRef | null>(null);
  const [unmatching, setUnmatching] = useState<PlanContext["matched"][number] | null>(null);
  const [simOpen, setSimOpen] = useState(false);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [planFill, setPlanFill] = useState<AiPrefill | undefined>(undefined);
  const [ruleFill, setRuleFill] = useState<AiPrefill | undefined>(undefined);
  // UX #14: thẻ "Mở form điền sẵn" của trợ lý → khoản kế hoạch mới / lịch định kỳ mới đã điền sẵn.
  useAiPrefill(AI_CASHFLOW_FORMS, (p) => {
    if (p.form === "recurring") {
      setRuleFill(p);
      setRuleOpen(true);
    } else {
      setPlanFill(p);
      setFormKey((k) => k + 1);
      setEditing("new");
    }
  });

  const openForm = (p: PlannedItemRef | "new") => {
    setFormKey((k) => k + 1);
    setEditing(p);
  };
  const closeForm = (o: boolean) => {
    if (o) return;
    setEditing(null);
    setPlanFill(undefined);
    if (searchParams.has("them") || searchParams.has("khoan")) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("them");
      params.delete("khoan");
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    }
  };

  const cancel = async () => {
    if (!cancelling) return;
    setCancelPending(true);
    setCancelError(null);
    try {
      const r = await actions.cancelPlannedItem({ id: cancelling.id });
      if (r.ok) {
        toast.success("Đã hủy kế hoạch.");
        setCancelling(null);
        router.refresh();
      } else setCancelError(r.error.message);
    } catch {
      setCancelError("Chưa xác nhận được kết quả. Thử lại để kiểm tra trạng thái thao tác.");
    } finally {
      setCancelPending(false);
    }
  };

  /** D19: lần định kỳ ảo chỉ ghi thành kế hoạch khi người dùng thao tác; khớp = ghi rồi mở ngăn khớp. */
  const [virtualPending, setVirtualPending] = useState<string | null>(null);
  const matchVirtual = async (v: VirtualPlan) => {
    if (virtualPending) return;
    setVirtualPending(v.occurrenceKey);
    try {
      const r = await actions.recurring.modifyOccurrence({
        moneyEpoch,
        ruleId: v.ruleId,
        originalDate: v.originalDate,
      });
      if (!r.ok) {
        if (!showCurrencyChanged(r.error)) toast.error(r.error.message);
        return;
      }
      const occ = r.data.rule.upcoming.find((o) => o.key === v.occurrenceKey);
      if (!occ?.plannedItemId) {
        toast.error("Chưa tạo được khoản kế hoạch cho lần này. Thử lại.");
        return;
      }
      setMatching({
        id: occ.plannedItemId,
        date: occ.date,
        label: v.label,
        direction: v.direction,
        amount: occ.amount,
        account: occ.account,
        category: null,
        confirmed: occ.confirmed,
        overdue: occ.date < today,
        daysFromToday: diffDays(today, occ.date),
      });
      router.refresh();
    } catch {
      toast.error("Chưa xác nhận được kết quả. Thử lại để kiểm tra trạng thái thao tác.");
    } finally {
      setVirtualPending(null);
    }
  };

  const headerActions =
    tab === "dinh-ky" ? (
      <Button type="button" onClick={() => setRuleOpen(true)} data-testid="add-recurring">
        <Plus aria-hidden="true" />
        Thêm khoản định kỳ
      </Button>
    ) : (
      <>
        {tab === "du-bao" ? (
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => setSimOpen(true)}
              className="hidden lg:inline-flex"
              data-testid="open-simulation"
            >
              <ShoppingBag aria-hidden="true" />
              Nếu mua món này?
            </Button>
            <Button asChild variant="outline" className="lg:hidden">
              <Link href="/dong-tien/mo-phong" data-testid="open-simulation-mobile">
                <ShoppingBag aria-hidden="true" />
                Nếu mua món này?
              </Link>
            </Button>
          </>
        ) : null}
        <Button type="button" onClick={() => openForm("new")} data-testid="add-planned">
          <Plus aria-hidden="true" />
          Thêm khoản sắp thu/chi
        </Button>
      </>
    );

  return (
    <div className="flex flex-col gap-5 lg:gap-6">
      <PageHeader title="Dòng tiền" description={TAB_DESCRIPTION[tab]} actions={headerActions} />
      <LinkTabs
        label="Phần của Dòng tiền"
        items={(Object.keys(TAB_LABEL) as CashflowTab[]).map((t) => ({
          href: tabHref(t),
          label: TAB_LABEL[t],
          active: t === tab,
          testId: `tab-${t}`,
        }))}
      />
      {/* D49: tab Tổng quan luôn tính từ hôm nay; bộ lọc thời gian chỉ ở hai tab danh sách. */}
      {tab === "du-bao" ? null : filter}

      {tab === "du-bao" ? (
        <ForecastTab
          debitWarnings={debitWarnings}
          vm={vm}
          plan={plan}
          initialDay={initialDay}
          onOpenPlanned={openForm}
          onAddPlanned={() => openForm("new")}
        />
      ) : tab === "ke-hoach" ? (
        <PlanTab
          vm={vm}
          plan={plan}
          initialSource={initialSource}
          range={recurringRange}
          onEdit={openForm}
          onMatch={setMatching}
          onCancel={(p) => {
            setCancelError(null);
            setCancelling(p);
          }}
          onUnmatch={setUnmatching}
          onMatchVirtual={matchVirtual}
          virtualPending={virtualPending}
          onAdd={() => openForm("new")}
        />
      ) : (
        <RecurringTab
          vm={recurring}
          range={recurringRange}
          rangeLabel={recurringRange.label}
          today={today}
          payDay={payDay}
          horizonEndExclusive={vm.horizonEndExclusive}
          accounts={options.accounts}
          categories={options.categories}
          actions={actions.recurring}
          createOpen={ruleOpen}
          onCreateOpenChange={(o) => {
            setRuleOpen(o);
            if (!o) setRuleFill(undefined);
          }}
          createPrefill={ruleFill}
          initialOccurrenceKey={initialOccurrenceKey}
        />
      )}

      {editing ? (
        <PlannedFormSheet
          key={formKey}
          open
          onOpenChange={closeForm}
          initial={editing === "new" ? undefined : editing}
          prefill={editing === "new" ? planFill : undefined}
          today={today}
          accounts={options.accounts}
          categories={options.categories}
          actions={actions}
        />
      ) : null}

      {matching ? (
        <MatchPanel
          key={matching.id}
          open
          onOpenChange={(o) => !o && setMatching(null)}
          planned={matching}
          today={today}
          actions={actions}
        />
      ) : null}

      <UnmatchDialog
        item={unmatching}
        today={today}
        onOpenChange={(o) => !o && setUnmatching(null)}
        unmatchPlannedItem={actions.unmatchPlannedItem}
      />

      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={`Hủy kế hoạch ${cancelling?.label ?? ""}?`}
        cancelLabel="Quay lại"
        confirmLabel="Hủy kế hoạch"
        pending={cancelPending}
        destructive
        error={cancelError}
        onConfirm={cancel}
      >
        {cancelling ? (
          <p className="num">
            {money.format(cancelling.amount)} vào ngày {fmtDate(cancelling.date, today)} sẽ rời dự
            báo.
          </p>
        ) : null}
      </ConfirmDialog>

      <SimulationPanel
        open={simOpen}
        onOpenChange={setSimOpen}
        today={today}
        nextPayday={vm.nextPayday}
        accounts={options.accounts}
        categories={options.categories}
        cardsWithSchedule={cardsWithSchedule}
        actions={actions}
      />
    </div>
  );
}
