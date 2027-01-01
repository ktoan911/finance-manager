import { ApproxVnd } from "@/components/common/approx-vnd";
import { ChevronDown } from "lucide-react";
import type { OverviewVM } from "@/contracts/view-models/overview";
import { formatMoney, type Currency } from "@/domain/money";
import { TextLink } from "@/components/common/text-link";
import { LiveRefresh } from "@/components/home/live-refresh";
import { allowanceOfOverview } from "@/lib/ui/daily-allowance";
import { fmtDate, fmtRange, shortfallText } from "@/lib/ui/format";
import { isoWeekday } from "@/domain/dates";
import { cn } from "@/lib/utils";

const WEEKDAY = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"] as const;

/** Số gọn cho ô ngày hẹp: ¥3.080 giữ nguyên, 1.028.000 ₫ → 1.028k. */
const compact = (n: number, currency: Currency) =>
  currency === "VND"
    ? `${Math.round(n / 1000).toLocaleString("vi-VN")}k`
    : n.toLocaleString("vi-VN");

/**
 * Số chính của trang chủ (D47). Một câu hỏi, một con số: "Hôm nay còn tiêu được ¥X". Mức của hôm
 * nay chốt từ đầu ngày, tiêu bao nhiêu thì con số giảm bấy nhiêu; thanh tiến độ cho thấy đã tiêu
 * bao nhiêu phần, phần dưới cho biết từ mai ngày đi làm, ngày nghỉ được
 * bao nhiêu (D68). Hai số phụ (ngân sách kỳ còn,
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
  const t = allowanceOfOverview(vm, currency);
  const next = t.fromTomorrow;
  const dayLabel =
    t.dayKind === "work" ? "ngày đi làm" : t.dayReason === "holiday" ? "ngày lễ" : "ngày nghỉ";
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
              Đã tiêu {fmt(t.spentToday)} / mức hôm nay {fmt(t.todayBudget)} · {dayLabel}
            </p>
          </>
        )}

        {next === null ? (
          <p className="text-sm font-medium" data-testid="daily-allowance">
            Hôm nay là ngày cuối của kỳ.
          </p>
        ) : (
          <div className="flex flex-col gap-2" data-testid="daily-allowance">
            <p className="num text-sm font-medium">
              Từ mai{t.leftToday > 0 ? ", nếu hôm nay không tiêu thêm" : ""}:{" "}
              {next.workDays > 0 ? (
                <>
                  ngày đi làm <span className="font-semibold">{fmt(next.work)}</span>/ngày
                </>
              ) : null}
              {next.workDays > 0 && next.offDays > 0 ? ", " : null}
              {next.offDays > 0 ? (
                <>
                  ngày nghỉ <span className="font-semibold">{fmt(next.off)}</span>/ngày
                </>
              ) : null}
              <span className="text-muted-foreground">
                {" "}
                · {t.days - 1} ngày nữa đến {fmtDate(periodEnd, today)}
              </span>
            </p>
            <ul className="grid grid-cols-7 gap-1" aria-label="Mức tiêu các ngày tới">
              {next.days.slice(0, 7).map((d) => (
                <li
                  key={d.date}
                  className={cn(
                    "num flex min-w-0 flex-col items-center rounded-lg border px-0.5 py-1.5 text-[0.6875rem]",
                    d.kind === "off"
                      ? "border-primary/40 bg-primary/15"
                      : "border-border bg-card text-muted-foreground",
                  )}
                >
                  <span className="font-medium">{WEEKDAY[isoWeekday(d.date) - 1]}</span>
                  <span>{Number(d.date.slice(8))}</span>
                  <span className="max-w-full truncate font-semibold text-foreground">
                    {compact(d.amount, currency)}
                  </span>
                  <span className="sr-only">{d.kind === "off" ? "ngày nghỉ" : "ngày đi làm"}</span>
                </li>
              ))}
            </ul>
            {t.workdaysReduced ? (
              <p className="type-caption font-medium text-muted-foreground">
                Đã tiêu lố nên các ngày đi làm bị giảm, ngày nghỉ được giữ lại.
              </p>
            ) : null}
            {t.daysOffRaised ? (
              <p className="type-caption font-medium text-muted-foreground">
                Những ngày trước tiêu chưa hết mức nên phần dư đã dồn sang các ngày nghỉ.
              </p>
            ) : null}
          </div>
        )}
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
              ? "ngân sách của các danh mục chi hằng ngày (đã trừ danh mục vượt hạn mức, không tính khoản cố định như tiền nhà)"
              : "tiền khả dụng đến kỳ lương (kỳ này chưa có ngân sách)"}
            {t.limitedByCash ? ", đã giới hạn theo tiền khả dụng" : ""}.
          </li>
          <li>
            Chia cho {t.days} ngày còn lại (tính cả hôm nay), bình thường mỗi ngày nghỉ bằng{" "}
            {String(vm.workCalendar.offRatio).replace(".", ",")} ngày đi làm ⇒ mức hôm nay (
            {dayLabel}){" "}
            <strong className="font-semibold text-foreground">{fmt(t.todayBudget)}</strong>.
          </li>
          <li>
            Đã tiêu hôm nay {fmt(t.spentToday)} ⇒ {over ? "vượt" : "còn"}{" "}
            <strong className={cn("font-semibold", over ? "text-negative" : "text-foreground")}>
              {fmt(Math.abs(t.leftToday))}
            </strong>
            .
          </li>
          {next !== null ? (
            <li>
              Từ mai còn {fmt(t.poolNow)} cho {next.workDays} ngày đi làm và {next.offDays} ngày
              nghỉ. Hôm nào tiêu lố thì trừ vào ngày đi làm trước, ngày nghỉ giữ nguyên; ngày đi làm
              đã giảm tới nửa mức bình thường mà vẫn thiếu thì mới giảm ngày nghỉ. Tiêu còn dư thì
              dồn phần dư sang các ngày nghỉ sau trong kỳ.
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
        <TextLink href="/dong-tien">Xem dòng tiền</TextLink>
        <TextLink href="/cai-dat#lich-nghi">Sửa lịch nghỉ</TextLink>
      </div>
    </section>
  );
}
