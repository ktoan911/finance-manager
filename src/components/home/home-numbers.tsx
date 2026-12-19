import { ApproxVnd } from "@/components/common/approx-vnd";
import { ChevronDown } from "lucide-react";
import type { OverviewVM } from "@/contracts/view-models/overview";
import { formatMoney, type Currency } from "@/domain/money";
import { TextLink } from "@/components/common/text-link";
import { dailyAllowance } from "@/lib/ui/daily-allowance";
import { fmtDate, fmtRange, shortfallText } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

/**
 * Số chính của trang chủ (UX #5, D26 rev 2). Một thẻ trả lời "hôm nay còn tiêu được bao nhiêu":
 * số lớn là mức mỗi ngày theo ngân sách (≈ ¥X/ngày), bên dưới hai con số đặt tên rõ ràng:
 * "Ngân sách còn" (được phép tiêu) và "Tiền khả dụng đến kỳ lương" (tiền thật sau các khoản phải
 * trả, trước đây gọi là "Còn tiêu được đến kỳ lương"), kèm giải thích vì sao hai số khác nhau.
 */
export function HomeNumbers({
  vm,
  currency,
  budgetHref,
  className,
}: {
  vm: OverviewVM;
  currency: Currency;
  budgetHref: string;
  className?: string;
}) {
  const fmt = (n: number) => formatMoney(n, currency);
  const today = vm.today;
  const budget = vm.budget;
  const available = vm.headline.availableUntilPayday;
  const daily = dailyAllowance({
    lines: budget.isPreview ? null : budget.lines,
    available,
    today,
    endExclusive: budget.isPreview ? vm.nextPayday : budget.period.endExclusive,
    currency,
  });

  return (
    <section
      aria-labelledby="home-numbers-h"
      data-testid="home-numbers"
      className={cn(
        "flex min-w-0 flex-col gap-4 rounded-xl border border-primary/30 bg-accent/40 p-4 lg:p-5",
        className,
      )}
    >
      <div className="flex flex-col gap-1">
        <h2 id="home-numbers-h" className="text-sm font-semibold text-accent-foreground">
          Hôm nay còn tiêu được
        </h2>
        <p className="num font-bold tracking-tight" data-testid="daily-allowance">
          <span className="type-kpi lg:type-kpi-lg">≈ {fmt(daily.perDay)}</span>
          <span className="text-base font-semibold text-muted-foreground">/ngày</span>
        </p>
        <ApproxVnd value={daily.perDay} testId="approx-vnd-daily" />
        <p className="num type-caption font-medium text-muted-foreground">
          {daily.basis === "budget"
            ? `Ngân sách chưa tiêu của các danh mục không cố định, chia cho ${daily.days} ngày còn lại của kỳ.`
            : `Chưa có ngân sách kỳ này: chia tiền khả dụng cho ${daily.days} ngày tới kỳ lương.`}
          {daily.limitedByCash ? " Đã giới hạn theo tiền khả dụng." : ""}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-3 border-t border-primary/20 pt-3">
        <div className="flex min-w-0 flex-col gap-0.5" data-testid="kpi-budget-left">
          <dt className="type-caption font-semibold text-muted-foreground">Ngân sách còn</dt>
          <dd
            className={cn(
              "num text-lg font-[650] whitespace-nowrap",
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
            ) : (
              <>
                <span className="num">
                  Đã chi {fmt(budget.totals.spent)} / {fmt(budget.totals.adjustedLimit)}
                </span>
                {budget.overspentCount > 0 ? (
                  <span className="block font-semibold text-over-budget">
                    {budget.overspentCount} danh mục vượt hạn mức
                  </span>
                ) : null}
              </>
            )}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5" data-testid="kpi-available">
          <dt className="type-caption font-semibold text-muted-foreground">
            Tiền khả dụng đến kỳ lương
          </dt>
          <dd
            className={cn(
              "num text-lg font-[650] whitespace-nowrap",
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
                Sau các khoản phải trả, đến{" "}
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
          Vì sao hai số khác nhau?
        </summary>
        <p className="text-muted-foreground">
          <strong className="font-semibold text-foreground">Ngân sách còn</strong> là phần bạn định
          tiêu trong kỳ mà chưa tiêu.{" "}
          <strong className="font-semibold text-foreground">Tiền khả dụng</strong> là tiền thật
          trong các tài khoản sau khi trừ các khoản phải trả tới kỳ lương, gồm cả phần để dành, nên
          thường lớn hơn. Phần ngân sách chưa tiêu đến cuối kỳ về{" "}
          <TextLink href="/tiet-kiem">Tiết kiệm tự do</TextLink>, không thành tiền tiêu thêm.
        </p>
        <p className="mt-2 text-muted-foreground">
          Luôn có: tổng số dư tài khoản = Tiết kiệm tự do + ngân sách kỳ này còn lại + tiền đang giữ
          trong quỹ mục tiêu.
        </p>
      </details>

      <div className="-mt-2 flex flex-wrap gap-x-4">
        <TextLink href={budgetHref}>
          {budget.isPreview ? "Thiết lập ngân sách" : "Xem ngân sách"}
        </TextLink>
        <TextLink href="/dong-tien#cau-thanh">Xem cách tính</TextLink>
      </div>
    </section>
  );
}
