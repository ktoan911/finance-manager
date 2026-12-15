"use client";

/**
 * D36: trang Thông báo — nhận xét định kỳ của AI. Mỗi tối 21:00 (Tokyo) có bản của ngày; Chủ nhật
 * thêm tuần, ngày cuối tháng thêm tháng, 31/12 thêm năm. Mở trang thì đánh dấu đã đọc và tạo bù
 * kỳ bị lỡ. "Phân tích ngay" tạo bản tạm tính của kỳ đang chạy.
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Bot, ListChecks, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import {
  INSIGHT_KIND_LABELS,
  INSIGHT_KINDS,
  type GenerateInsightNowInput,
  type InsightKindKey,
  type InsightReportVM,
  type InsightsVM,
  type MarkInsightsReadInput,
} from "@/contracts/insights";
import { addDays } from "@/domain/dates";
import { ChipGroup } from "@/components/cashflow/w2-ui";
import { useMoney } from "@/components/providers/currency-provider";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface InsightsActions {
  catchUpInsights: () => Promise<Result<{ created: number }>>;
  generateInsightNow: (i: GenerateInsightNowInput) => Promise<Result<{ source: "ai" | "rules" }>>;
  markInsightsRead: (i: MarkInsightsReadInput) => Promise<Result<{ marked: true }>>;
}

type Filter = "all" | InsightKindKey;

const KIND_TONE: Record<InsightKindKey, string> = {
  day: "bg-accent text-accent-foreground",
  week: "bg-forecast-surface text-forecast",
  month: "bg-warning-surface text-warning",
  year: "bg-primary text-primary-foreground",
};

const CURRENT_LABEL: Record<InsightKindKey, string> = {
  day: "hôm nay",
  week: "tuần này",
  month: "tháng này",
  year: "năm nay",
};

function ReportCard({ report, isNew }: { report: InsightReportVM; isNew: boolean }) {
  const money = useMoney();
  const s = report.stats;
  const a = report.analysis;
  const partial = Boolean(s.asOf) && s.asOf < addDays(report.endExclusive, -1);
  const diff = s.spent - (s.previous?.spent ?? 0);
  const asOf = s.asOf ? s.asOf.slice(5).split("-").reverse().join("/") : "";
  return (
    <article
      data-testid="insight-report"
      className={cn(
        "flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs",
        isNew ? "border-primary/50 ring-1 ring-primary/20" : "border-border",
      )}
    >
      <header className="flex flex-wrap items-center gap-2">
        <span
          className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", KIND_TONE[report.kind])}
        >
          {INSIGHT_KIND_LABELS[report.kind]}
        </span>
        <h2 className="text-sm font-semibold first-letter:uppercase">{report.title}</h2>
        {partial ? (
          <span className="text-xs text-muted-foreground">(tạm tính đến {asOf})</span>
        ) : null}
        {isNew ? (
          <span className="ml-auto rounded-full bg-destructive px-2 py-0.5 text-[0.6875rem] font-semibold text-white">
            Mới
          </span>
        ) : null}
      </header>

      <p className="text-lg leading-snug font-semibold text-balance">{a.headline}</p>

      <dl className="grid grid-cols-3 gap-2 rounded-xl bg-muted/60 p-3 text-center">
        <div>
          <dt className="text-xs text-muted-foreground">Thu</dt>
          <dd className="num font-semibold text-positive">{money.format(s.income)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Chi</dt>
          <dd className="num font-semibold">{money.format(s.spent)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">So với kỳ trước</dt>
          <dd className={cn("num font-semibold", diff > 0 ? "text-negative" : "text-positive")}>
            {money.format(diff, { sign: "always" })}
          </dd>
        </div>
      </dl>

      {a.observations.length > 0 ? (
        <section aria-label="Nhận xét" className="flex flex-col gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
            <Sparkles aria-hidden="true" className="size-4 text-primary" />
            Nhận xét
          </h3>
          <ul className="flex flex-col gap-1.5 text-sm leading-relaxed">
            {a.observations.map((o, i) => (
              <li key={i} className="flex gap-2">
                <span
                  aria-hidden="true"
                  className="mt-2 size-1.5 shrink-0 rounded-full bg-primary"
                />
                <span>{o}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {a.suggestions.length > 0 ? (
        <section
          aria-label="Đề xuất"
          className="flex flex-col gap-2 rounded-xl border border-primary/25 bg-accent/30 p-3"
        >
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <ListChecks aria-hidden="true" className="size-4 text-primary" />
            Đề xuất
          </h3>
          <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm leading-relaxed">
            {a.suggestions.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ol>
        </section>
      ) : null}

      <footer className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Bot aria-hidden="true" className="size-3.5" />
        {report.source === "ai" ? "AI phân tích" : "Nhận xét theo luật (AI không trả lời)"} ·{" "}
        {s.transactionCount ?? 0} giao dịch
      </footer>
    </article>
  );
}

export function InsightsView({
  vm,
  actions,
  pushCard,
}: {
  vm: InsightsVM;
  actions: InsightsActions;
  /** D38: thẻ bật báo về điện thoại. */
  pushCard?: React.ReactNode;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [pending, startTransition] = useTransition();
  const [catchingUp, setCatchingUp] = useState(() => vm.missing.length > 0);
  // Giữ nhãn "Mới" cho bản chưa đọc lúc thấy lần đầu trong lần mở trang này (dù đã đánh dấu đọc).
  const unreadIds = (reports: InsightReportVM[]) => reports.filter((r) => !r.read).map((r) => r.id);
  const [newIds, setNewIds] = useState<ReadonlySet<string>>(() => new Set(unreadIds(vm.reports)));
  const [seenReports, setSeenReports] = useState(vm.reports);
  if (seenReports !== vm.reports) {
    setSeenReports(vm.reports);
    const fresh = unreadIds(vm.reports);
    if (fresh.length > 0) setNewIds(new Set([...newIds, ...fresh]));
  }
  const caughtUp = useRef(false);

  // Mở trang = đã đọc. Sau khi đánh dấu, làm mới để chấm đỏ trên menu tắt.
  useEffect(() => {
    const unread = vm.reports.filter((r) => !r.read).map((r) => r.id);
    if (unread.length === 0) return;
    void actions.markInsightsRead({ ids: unread.slice(0, 100) }).then(() => router.refresh());
  }, [actions, router, vm.reports]);

  // Tạo bù một lần nếu cron lỡ kỳ nào.
  useEffect(() => {
    if (caughtUp.current || vm.missing.length === 0) return;
    caughtUp.current = true;
    void actions.catchUpInsights().then((r) => {
      setCatchingUp(false);
      if (!r.ok) toast.error(r.error.message);
      router.refresh();
    });
  }, [actions, router, vm.missing.length]);

  const reports = filter === "all" ? vm.reports : vm.reports.filter((r) => r.kind === filter);
  const nowKind: InsightKindKey = filter === "all" ? "day" : filter;

  const generate = () =>
    startTransition(async () => {
      const r = await actions.generateInsightNow({ kind: nowKind });
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      toast.success(
        r.data.source === "ai"
          ? `Đã phân tích ${CURRENT_LABEL[nowKind]}.`
          : "AI chưa trả lời được; đã tạo nhận xét theo luật.",
      );
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3 rounded-2xl border border-primary/30 bg-linear-to-br from-primary/15 via-accent/30 to-card p-5 lg:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">Thông báo</h1>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              Mỗi tối 21:00 AI tự tổng hợp và phân tích chi tiêu trong ngày. Tối Chủ nhật có thêm
              bản tuần, tối ngày cuối tháng có bản tháng, tối 31/12 có bản năm.
            </p>
          </div>
          <Button
            type="button"
            onClick={generate}
            disabled={pending}
            data-testid="insight-generate"
          >
            {pending ? (
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <RefreshCw aria-hidden="true" className="size-4" />
            )}
            Phân tích {CURRENT_LABEL[nowKind]} ngay
          </Button>
        </div>
        <ChipGroup<Filter>
          label="Loại thông báo"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "Tất cả" },
            ...INSIGHT_KINDS.map((k) => ({ value: k, label: INSIGHT_KIND_LABELS[k] })),
          ]}
        />
      </section>

      {pushCard}

      {catchingUp ? (
        <Notice title="Đang phân tích kỳ bị lỡ…">
          AI đang tạo nhận xét cho{" "}
          {vm.missing.map((k) => INSIGHT_KIND_LABELS[k].toLowerCase()).join(", ")} (khoảng nửa
          phút).
        </Notice>
      ) : null}

      {reports.length === 0 && !catchingUp ? (
        <Notice title="Chưa có thông báo">
          Bản đầu tiên sẽ có vào 21:00 tối nay. Bạn cũng có thể bấm “Phân tích{" "}
          {CURRENT_LABEL[nowKind]} ngay”.
        </Notice>
      ) : null}

      <div className="flex flex-col gap-4">
        {reports.map((r) => (
          <ReportCard key={r.id} report={r} isNew={newIds.has(r.id)} />
        ))}
      </div>
    </div>
  );
}
