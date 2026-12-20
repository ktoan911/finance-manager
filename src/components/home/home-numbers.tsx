import { ApproxVnd } from "@/components/common/approx-vnd";
import { ChevronDown } from "lucide-react";
import type { OverviewVM } from "@/contracts/view-models/overview";
import { formatMoney, type Currency } from "@/domain/money";
import { TextLink } from "@/components/common/text-link";
import { LiveRefresh } from "@/components/home/live-refresh";
import { todayAllowance } from "@/lib/ui/daily-allowance";
import { fmtDate, fmtRange, shortfallText } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

/**
 * Số chính của trang chủ (D47). Một câu hỏi, một con số: "Hôm nay còn tiêu được ¥X". Mức của hôm
 * nay chốt từ đầu ngày, tiêu bao nhiêu thì con số giảm bấy nhiêu; thanh tiến độ cho thấy đã tiêu
 * bao nhiêu phần, dòng dưới cho biết từ mai mỗi ngày được bao nhiêu. Hai số phụ (ngân sách kỳ còn,
 * tiền khả dụng đến kỳ lương) nằm gọn một hàng; cách tính để trong phần mở rộng. Tự làm mới khi
 * có giao dịch mới, khi quay lại trang và khi sang ngày (LiveRefresh).
 */
export function HomeNumbers({
  vm,
  currency,
  budgetHref,
  updatedAt,
  className,
}: {
  vm: OverviewVM;
  currency: Currency;
  budgetHref: string;
  /** "HH:MM" giờ Tokyo lúc tính số liệu. */
  updatedAt: string;
  className?: string;
}) {
  const fmt = (n: number) => formatMoney(n, currency);
  const today = vm.today;
  const budget = vm.budget;
  const available = vm.headline.availableUntilPayday;
  const t = todayAllowance({
    lines: budget.isPreview ? null : budget.lines,
    spentToday: new Map(vm.spentToday.map((s) => [s.categoryId, s.amount])),
    available,
    today,
    endExclusive: budget.isPreview ? vm.nextPayday : budget.period.endExclusive,
    currency,
  });
  const over = t.leftToday < 0;
  const empty = t.todayBudget === 0 && t.spentToday === 0;
  const usedPct =
    t.todayBudget > 0
      ? Math.min(100, Math.round((t.spentToday / t.todayBudget) * 100))
      : over
        ? 100
        : 0;
  const periodEnd = budget.isPreview ? vm.nextPayday : budget.period.endExclusive;

  return (
    <section
      aria-labelledby="home-numbers-h"
      data-testid="home-numbers"
      className={cn(
        "flex min-w-0 flex-col gap-4 rounded-xl border border-primary/30 bg-accent/40 p-4 lg:p-5",
        className,
      )}
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h2 id="home-numbers-h" className="text-sm font-semibold text-accent-foreground">
            {over ? "Hôm nay đã vượt" : "Hôm nay còn tiêu được"}
          </h2>
          <LiveRefresh updatedAt={updatedAt} />
        </div>
        <p
          className={cn(
            "num type-kpi font-bold tracking-tight lg:type-kpi-lg",
            over && "text-negative",
          )}
          data-testid="today-left"
          aria-live="polite"
        >
          {fmt(over ? -t.leftToday : t.leftToday)}
        </p>
        <ApproxVnd value={Math.abs(t.leftToday)} testId="approx-vnd-daily" />

        {empty ? (
          <p className="type-caption font-medium text-muted-foreground">
            {budget.isPreview
              ? "Chưa có ngân sách và tiền khả dụng đến kỳ lương đã hết."
              : "Ngân sách các danh mục chi hằng ngày kỳ này đã hết."}{" "}
            <TextLink href={budgetHref} className="min-h-0">
              {budget.isPreview ? "Thiết lập ngân sách" : "Xem ngân sách"}
            </TextLink>
          </p>
        ) : (
          <>
            <div
              role="img"
              aria-label={`Đã tiêu ${usedPct}% mức của hôm nay`}
              className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-muted"
              data-testid="today-progress"
            >
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-500",
                  over ? "bg-negative" : usedPct >= 80 ? "bg-warning" : "bg-positive",
                )}
                style={{ width: `${usedPct}%` }}
              />
            </div>
            <p
              className="num type-caption font-medium text-muted-foreground"
              data-testid="today-spent"
            >
              Đã tiêu {fmt(t.spentToday)} / mức hôm nay {fmt(t.todayBudget)}
            </p>
          </>
        )}

        <p className="num text-sm font-medium" data-testid="daily-allowance">
          {t.fromTomorrow === null ? (
            <>Hôm nay là ngày cuối của kỳ.</>
          ) : (
            <>
              Từ mai: <span className="font-semibold">{fmt(t.fromTomorrow)}</span>/ngày
              <span className="text-muted-foreground">
                {" "}
                · {t.days - 1} ngày nữa đến {fmtDate(periodEnd, today)}
              </span>
            </>
          )}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-3 border-t border-primary/20 pt-3">
        <div className="flex min-w-0 flex-col gap-0.5" data-testid="kpi-budget-left">
          <dt className="type-caption font-semibold text-muted-foreground">Ngân sách còn</dt>
          <dd
            className={cn(
              "num text-base font-[650] whitespace-nowrap",
              !budget.isPreview && budget.totals.remaining < 0 && "text-negative",
            )}
          >
            {budget.isPreview ? "—" : fmt(budget.totals.remaining)}
          </dd>
          {budget.isPreview ? null : (
            <dd>
              <ApproxVnd value={budget.totals.remaining} testId="approx-vnd-budget-left" />
            </dd>
          )}
          <dd className="type-caption text-muted-foreground">
            {budget.isPreview ? (
              `Chưa có ngân sách cho ${fmtRange(budget.period, today)}.`
            ) : budget.overspentCount > 0 ? (
              <span className="font-semibold text-over-budget">
                {budget.overspentCount} danh mục vượt hạn mức
              </span>
            ) : (
              <span className="num">cả kỳ, đã chi {fmt(budget.totals.spent)}</span>
            )}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5" data-testid="kpi-available">
          <dt className="type-caption font-semibold text-muted-foreground">
            Tiền khả dụng đến kỳ lương
          </dt>
          <dd
            className={cn(
              "num text-base font-[650] whitespace-nowrap",
              available < 0 && "text-negative",
            )}
          >
            {fmt(available)}
          </dd>
          <dd>
            <ApproxVnd value={available} testId="approx-vnd-available" />
          </dd>
          <dd className="type-caption text-muted-foreground">
            {vm.shortfall ? (
              <span className="font-semibold text-negative">
                {shortfallText(vm.shortfall, today, currency)}
              </span>
            ) : (
              <>
                sau các khoản phải trả, đến{" "}
                <span className="num">{fmtDate(vm.nextPayday, today)}</span>
              </>
            )}
          </dd>
        </div>
      </dl>

      <details className="group text-sm">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-medium text-primary [&::-webkit-details-marker]:hidden">
          <ChevronDown
            aria-hidden="true"
            className="size-4 transition-transform group-open:rotate-180"
          />
          Cách tính
        </summary>
        <ol className="num flex list-decimal flex-col gap-1.5 pl-5 text-muted-foreground">
          <li>
            Đầu hôm nay còn{" "}
            <strong className="font-semibold text-foreground">{fmt(t.poolStart)}</strong>{" "}
            {t.basis === "budget"
              ? "ngân sách của các danh mục chi hằng ngày (không tính khoản cố định như tiền nhà)"
              : "tiền khả dụng đến kỳ lương (kỳ này chưa có ngân sách)"}
            {t.limitedByCash ? ", đã giới hạn theo tiền khả dụng" : ""}.
          </li>
          <li>
            Chia cho {t.days} ngày còn lại (tính cả hôm nay) ⇒ mức hôm nay{" "}
            <strong className="font-semibold text-foreground">{fmt(t.todayBudget)}</strong>.
          </li>
          <li>
            Đã tiêu hôm nay {fmt(t.spentToday)} ⇒ {over ? "vượt" : "còn"}{" "}
            <strong className={cn("font-semibold", over ? "text-negative" : "text-foreground")}>
              {fmt(Math.abs(t.leftToday))}
            </strong>
            .
          </li>
          {t.fromTomorrow !== null ? (
            <li>
              Từ mai: {fmt(t.poolNow)} còn lại ÷ {t.days - 1} ngày ≈ {fmt(t.fromTomorrow)}/ngày.
              Tiêu ít hơn mức thì các ngày sau được nhiều hơn, tiêu quá thì các ngày sau giảm.
            </li>
          ) : null}
        </ol>
        <p className="mt-2 text-muted-foreground">
          <strong className="font-semibold text-foreground">Ngân sách còn</strong> là phần định tiêu
          trong kỳ mà chưa tiêu.{" "}
          <strong className="font-semibold text-foreground">Tiền khả dụng</strong> là tiền thật
          trong tài khoản sau các khoản phải trả tới kỳ lương, gồm cả phần để dành, nên thường lớn
          hơn. Ngân sách chưa tiêu hết kỳ về <TextLink href="/tiet-kiem">Tiết kiệm tự do</TextLink>.
        </p>
      </details>

      <div className="-mt-2 flex flex-wrap gap-x-4">
        <TextLink href={budgetHref}>
          {budget.isPreview ? "Thiết lập ngân sách" : "Xem ngân sách"}
        </TextLink>
        <TextLink href="/dong-tien#cau-thanh">Xem dòng tiền</TextLink>
      </div>
    </section>
  );
}
