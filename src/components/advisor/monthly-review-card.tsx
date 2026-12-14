"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Loader2, RefreshCw, Sparkles, TriangleAlert } from "lucide-react";
import type { AdvisorTrend, MonthlyReviewVM } from "@/contracts/advisor";
import { Notice } from "@/components/states/notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMoney } from "@/components/providers/currency-provider";
import { retryAfterText } from "@/lib/advisor/plan-ui";
import { useRouter } from "next/navigation";
import { AllocationPlanner } from "./allocation-planner";
import { showAutoActionToasts, useAdvisorUndo } from "./auto-actions";
import type { AdvisorActions } from "./types";

const TREND: Record<AdvisorTrend, string> = {
  up: "Tăng",
  down: "Giảm",
  stable: "Ổn định",
  unknown: "Chưa rõ",
};

const TIME = new Intl.DateTimeFormat("vi-VN", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Tokyo",
});

const CARD = "flex min-w-0 flex-col gap-5 rounded-xl border border-border bg-card p-4 lg:p-6";

/**
 * Đánh giá tháng + phân bổ đề xuất (D26 §6, contract D25). Server gửi sẵn đánh giá mới nhất (nếu
 * có) để vẽ ngay; khi mở trang, thẻ gọi `ensure` để tạo lười đánh giá kỳ vừa đóng (idempotent).
 * AI lỗi vẫn hiện đủ số: lời nhận xét chuyển sang văn bản theo luật.
 */
export function MonthlyReviewCard({
  initialReview,
  actions,
}: {
  initialReview: MonthlyReviewVM | null;
  actions: AdvisorActions;
}) {
  const [review, setReview] = useState(initialReview);
  const [state, setState] = useState<"loading" | "ready" | "error">(
    initialReview ? "ready" : "loading",
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const ensure = useRef(actions.ensure);
  const router = useRouter();
  const undo = useAdvisorUndo();

  useEffect(() => {
    let alive = true;
    ensure
      .current()
      .then((res) => {
        if (!alive) return;
        if (res.ok) {
          if (res.data.review) setReview(res.data.review);
          setState("ready");
          // D25b §4: việc AI vừa tự làm khi mở app (tự phân bổ sau 3 ngày, nạp quỹ khi có tiền).
          if (res.data.autoActions?.length) {
            showAutoActionToasts(res.data.autoActions, undo, () => router.refresh());
            router.refresh();
          }
        } else {
          setLoadError(res.error.message);
          setState("error");
        }
      })
      .catch(() => {
        if (!alive) return;
        setLoadError("Mất kết nối tới server.");
        setState("error");
      });
    return () => {
      alive = false;
    };
    // `undo` (server action) và `router` ổn định; chỉ chạy lại khi bấm Thử lại.
  }, [attempt, undo, router]);

  if (review) return <ReviewBody review={review} onReview={setReview} actions={actions} />;

  if (state === "loading") {
    return (
      <section className={CARD} aria-busy="true" aria-label="Đang tải đánh giá tháng">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-7 w-3/4" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-2/3" />
        </div>
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-40 w-full" />
      </section>
    );
  }

  return (
    <section className={CARD} aria-labelledby="review-empty-h" data-testid="monthly-review">
      <h2 id="review-empty-h" className="type-block font-[650] lg:type-block-lg">
        Đánh giá tháng
      </h2>
      {state === "error" ? (
        <Notice
          tone="warning"
          title="Chưa tải được đánh giá tháng"
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAttempt((a) => a + 1)}
            >
              Thử lại
            </Button>
          }
        >
          {loadError}
        </Notice>
      ) : (
        <p className="text-sm text-muted-foreground">
          Chưa có đánh giá. Sổ Tiền tự đánh giá khi có ít nhất một kỳ ngân sách đã đóng có dữ liệu,
          rồi đề xuất cách chia thu nhập kỳ tới.
        </p>
      )}
    </section>
  );
}

function ReviewBody({
  review,
  onReview,
  actions,
}: {
  review: MonthlyReviewVM;
  onReview: (r: MonthlyReviewVM) => void;
  actions: AdvisorActions;
}) {
  const money = useMoney();
  const id = useId();
  const a = review.assessment;
  const n = review.narrative;
  const [busy, setBusy] = useState<"regenerate" | "dismiss" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [hidden, setHidden] = useState(review.status === "dismissed");
  // UX #6: thu gọn mặc định (trang chủ để xem số và ghi chi); liên kết "/#phan-bo" mở sẵn.
  const [open, setOpen] = useState(false);
  const hashTarget = useRef<string | null>(null);
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (target === "phan-bo" || target === "danh-gia") {
      hashTarget.current = target;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- đọc hash một lần sau hydrate
      setOpen(true);
    }
  }, []);
  useEffect(() => {
    if (!open || !hashTarget.current) return;
    document.getElementById(hashTarget.current)?.scrollIntoView({ block: "start" });
    hashTarget.current = null;
  }, [open]);

  async function regenerate() {
    setBusy("regenerate");
    setMessage(null);
    try {
      const res = await actions.regenerate({ periodStart: review.period.start });
      if (res.ok) onReview(res.data);
      else if (res.error.code === "CONFLICT" && typeof res.error.details?.retryAfterMs === "number")
        setMessage(`${res.error.message} ${retryAfterText(res.error.details.retryAfterMs)}`);
      else setMessage(res.error.message);
    } catch {
      setMessage("Mất kết nối tới server. Thử lại nhé.");
    } finally {
      setBusy(null);
    }
  }

  async function dismiss() {
    setBusy("dismiss");
    setMessage(null);
    try {
      const res = await actions.dismiss({ periodStart: review.period.start });
      if (res.ok) {
        onReview(res.data);
        setHidden(true);
        setOpen(false);
      } else setMessage(res.error.message);
    } catch {
      setMessage("Mất kết nối tới server. Thử lại nhé.");
    } finally {
      setBusy(null);
    }
  }

  const deltaTotal = a.totalSpent - a.medianTotalSpent;
  const detailsId = `${id}-details`;
  const lead = leadSentence(n.title, review.period.label);
  // Câu theo luật thường đã nêu số để dành; khi đó không lặp dòng tóm tắt.
  const showSummary = !lead.includes(money.format(a.saved));

  return (
    <section className={CARD} aria-labelledby={`${id}-h`} data-testid="monthly-review">
      <div className="flex flex-wrap items-start justify-between gap-2">
        {/* UX #21: tiêu đề tất định theo kỳ; câu của AI đứng dưới, không hiện tên model. */}
        <h2 id={`${id}-h`} className="type-block font-[650] lg:type-block-lg">
          Đánh giá kỳ {review.period.label}
        </h2>
        {n.source === "ai" ? (
          <Badge variant="secondary" className="gap-1">
            <Sparkles aria-hidden="true" className="size-3" />
            AI diễn giải
          </Badge>
        ) : (
          <Badge variant="outline">Theo luật</Badge>
        )}
      </div>

      {hidden ? (
        <div className="-mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          Bạn đã ẩn đánh giá này.
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setHidden(false);
              setOpen(true);
            }}
          >
            Xem lại
          </Button>
        </div>
      ) : (
        <>
          <div className="-mt-2 flex flex-col gap-1">
            <p className="text-pretty">{lead}</p>
            <p
              className="num type-caption text-muted-foreground"
              data-testid="review-summary"
              hidden={!showSummary}
            >
              Đã chi {money.format(a.totalSpent)} · để dành được{" "}
              <span className={a.saved < 0 ? "text-negative" : "font-semibold text-positive"}>
                {money.format(a.saved)}
              </span>
              {a.savingsRatePct !== null
                ? ` (${a.savingsRatePct.toLocaleString("vi-VN")} % thu nhập)`
                : ""}
            </p>
          </div>
          <Button
            type="button"
            variant={open ? "ghost" : "outline"}
            className="self-start"
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen((v) => !v)}
            data-testid="review-toggle"
          >
            <ChevronDown
              aria-hidden="true"
              className={open ? "rotate-180 transition-transform" : "transition-transform"}
            />
            {open ? "Thu gọn" : "Xem đánh giá & phân bổ"}
          </Button>
        </>
      )}

      <div id={detailsId} hidden={!open || hidden} className="flex flex-col gap-5">
        {open && !hidden ? (
          <>
            {n.source === "rules" ? (
              <Notice tone="info" title="Nhận xét theo luật">
                {n.fallbackReason
                  ? n.fallbackReason.replace(/\.?$/, ".")
                  : "Trợ lý AI chưa diễn giải được."}{" "}
                Mọi con số vẫn đầy đủ và tính từ dữ liệu của bạn.
              </Notice>
            ) : null}
            {a.dataStatus === "insufficient_data" && a.dataNote ? (
              <Notice tone="info">{a.dataNote}</Notice>
            ) : null}

            <dl className="grid grid-cols-3 gap-3 rounded-lg bg-muted/60 p-3">
              <div className="flex min-w-0 flex-col">
                <dt className="type-caption text-muted-foreground">Thu nhập</dt>
                <dd className="num truncate font-semibold">{money.format(a.income.amount)}</dd>
              </div>
              <div className="flex min-w-0 flex-col">
                <dt className="type-caption text-muted-foreground">Đã chi</dt>
                <dd className="num truncate font-semibold">{money.format(a.totalSpent)}</dd>
                <dd className="type-caption text-muted-foreground">
                  {deltaTotal === 0 ? (
                    "Bằng trung vị"
                  ) : (
                    <>
                      <span className="num whitespace-nowrap">
                        {money.format(deltaTotal, { sign: "always" })}
                      </span>{" "}
                      so với trung vị
                    </>
                  )}
                </dd>
              </div>
              <div className="flex min-w-0 flex-col">
                <dt className="type-caption text-muted-foreground">Để dành được</dt>
                <dd
                  className={`num truncate font-semibold ${a.saved < 0 ? "text-negative" : "text-positive"}`}
                >
                  {money.format(a.saved)}
                </dd>
                {a.savingsRatePct !== null ? (
                  <dd className="type-caption text-muted-foreground">
                    <span className="num">{a.savingsRatePct.toLocaleString("vi-VN")} %</span> thu
                    nhập
                  </dd>
                ) : null}
              </div>
            </dl>

            {n.highlights.length > 0 ? (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">Điểm chính</h3>
                <ul className="flex flex-col gap-1.5 text-sm">
                  {n.highlights.map((h) => (
                    <li key={h} className="flex gap-2">
                      <span
                        aria-hidden="true"
                        className="mt-2 size-1.5 shrink-0 rounded-full bg-primary"
                      />
                      <span className="num">{h}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {a.flags.length > 0 ? (
              <ul className="flex flex-wrap gap-2" aria-label="Cờ chi tiêu">
                {a.flags.map((f) => (
                  <li
                    key={`${f.code}-${f.refId}`}
                    className="num inline-flex items-center gap-1.5 rounded-full border border-warning/40 bg-warning-surface px-2.5 py-1 type-caption font-medium text-warning"
                  >
                    <TriangleAlert aria-hidden="true" className="size-3.5" />
                    {f.message}
                  </li>
                ))}
              </ul>
            ) : null}

            {n.recommendations.length > 0 ? (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">Khuyến nghị</h3>
                <ol className="flex flex-col gap-1.5 text-sm">
                  {n.recommendations.map((r, i) => (
                    <li key={r.text} className="flex gap-2">
                      <span
                        aria-hidden="true"
                        className="num flex size-5 shrink-0 items-center justify-center rounded-full bg-accent type-caption font-semibold text-accent-foreground"
                      >
                        {i + 1}
                      </span>
                      <span className="num">{r.text}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}

            <CategoryDetails review={review} />

            <hr className="border-border" />
            <AllocationPlanner
              review={review}
              actions={actions}
              onApplied={(r) =>
                onReview({
                  ...review,
                  status: "applied",
                  appliedVariant: r.variant,
                  appliedAt: r.appliedAt,
                })
              }
            />
          </>
        ) : null}
      </div>

      {open && !hidden ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void regenerate()}
            disabled={busy !== null || !review.canRegenerate}
            data-testid="regenerate-review"
          >
            {busy === "regenerate" ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <RefreshCw aria-hidden="true" />
            )}
            Đánh giá lại
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void dismiss()}
            disabled={busy !== null}
          >
            Ẩn đánh giá
          </Button>
          {/* D31 (ui-pages): Kakeibo hạ cấp thành ghi chú cuối kỳ, mở từ đánh giá tháng. */}
          <Link
            href={`/ngan-sach/kakeibo?ky=${review.period.start}`}
            className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
            data-testid="review-kakeibo-link"
          >
            Ghi chú cuối kỳ
          </Link>
          <p className="num ml-auto type-caption text-muted-foreground">
            {!review.canRegenerate && review.regenerateAvailableAt
              ? `Đánh giá lại được từ ${TIME.format(review.regenerateAvailableAt)}`
              : `Tính từ ${a.historyPeriods.length} kỳ`}
          </p>
        </div>
      ) : null}
      <p role="status" className="text-sm text-warning empty:hidden">
        {busy === "regenerate" ? "Đang đánh giá lại, có thể mất vài giây…" : message}
      </p>
    </section>
  );
}

/**
 * Câu dẫn của đánh giá: bỏ tiền tố "Kỳ 25/10–24/11:" vì tiêu đề thẻ đã ghi kỳ (UX #21), viết hoa
 * chữ đầu.
 */
export function leadSentence(title: string, periodLabel: string): string {
  const prefix = `Kỳ ${periodLabel}`;
  let t = title.trim();
  if (t.startsWith(prefix)) t = t.slice(prefix.length).replace(/^\s*[:·,–-]\s*/, "");
  return t ? t.charAt(0).toLocaleUpperCase("vi-VN") + t.slice(1) : title;
}

function CategoryDetails({ review }: { review: MonthlyReviewVM }) {
  const money = useMoney();
  const cats = review.assessment.categories;
  if (cats.length === 0) return null;
  return (
    <details className="group rounded-lg border border-border">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <ChevronDown
          aria-hidden="true"
          className="size-4 transition-transform group-open:rotate-180"
        />
        Chi tiết theo danh mục ({cats.length})
      </summary>
      <div className="overflow-x-auto border-t border-border">
        <table className="w-full text-sm">
          <caption className="sr-only">
            Chi theo danh mục kỳ {review.period.label} so với trung vị{" "}
            {review.assessment.historyPeriods.length} kỳ
          </caption>
          <thead className="bg-muted">
            <tr className="text-left">
              <th scope="col" className="px-3 py-2 font-semibold">
                Danh mục
              </th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Kỳ vừa qua
              </th>
              <th scope="col" className="hidden px-3 py-2 text-right font-semibold sm:table-cell">
                Trung vị
              </th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Chênh
              </th>
              <th scope="col" className="hidden px-3 py-2 font-semibold sm:table-cell">
                Xu hướng
              </th>
            </tr>
          </thead>
          <tbody>
            {cats.map((c) => (
              <tr key={c.id} className="border-t border-border">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  {c.category.name}
                </th>
                <td className="num px-3 py-2 text-right">{money.format(c.last)}</td>
                <td className="num hidden px-3 py-2 text-right text-muted-foreground sm:table-cell">
                  {money.format(c.median)}
                </td>
                <td
                  className={`num px-3 py-2 text-right ${c.deltaVsMedian > 0 ? "text-negative" : c.deltaVsMedian < 0 ? "text-positive" : ""}`}
                >
                  {c.deltaVsMedian === 0
                    ? "—"
                    : `${money.format(c.deltaVsMedian, { sign: "always" })}${c.deltaPct !== null ? ` (${c.deltaPct.toLocaleString("vi-VN")} %)` : ""}`}
                </td>
                <td className="hidden px-3 py-2 text-muted-foreground sm:table-cell">
                  {TREND[c.trend]}
                  {c.overLimitCount > 0 ? ` · vượt ${c.overLimitCount} kỳ` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
