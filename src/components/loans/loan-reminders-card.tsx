import type { LoanRemindersVM } from "@/contracts/loans";
import { formatMoney, type Currency } from "@/domain/money";
import { TextLink } from "@/components/common/text-link";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

/**
 * Nhắc trang chủ (D27): khoản vay/nợ quá hạn hoặc đến hạn trong 7 ngày tới. Không có gì để nhắc
 * thì không hiện.
 */
export function LoanRemindersCard({ vm, currency }: { vm: LoanRemindersVM; currency: Currency }) {
  if (vm.items.length === 0) return null;
  const fmt = (n: number) => formatMoney(n, currency);
  return (
    <section
      aria-labelledby="home-loans-h"
      data-testid="home-loan-reminders"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:p-5"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="home-loans-h" className="text-sm font-semibold text-muted-foreground">
          Vay & nợ đến hạn
        </h2>
        <TextLink href="/vay-no">Xem vay & nợ</TextLink>
      </div>
      <ul className="flex flex-col gap-2">
        {vm.items.slice(0, 4).map((d) => (
          <li key={`${d.loanId}:${d.date}`} className="flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">
                {d.direction === "lent"
                  ? `${d.counterpartyName} trả tôi`
                  : `Trả ${d.counterpartyName}`}
              </span>
              <span
                className={cn(
                  "num type-caption font-medium",
                  d.overdue ? "text-negative" : "text-muted-foreground",
                )}
              >
                {d.overdue ? "Quá hạn từ " : "Hạn "}
                {fmtDate(d.date, vm.today)}
              </span>
            </span>
            <span
              className={cn(
                "num shrink-0 text-sm font-semibold",
                d.direction === "borrowed" && "text-negative",
              )}
            >
              {d.direction === "borrowed" ? "−" : "+"}
              {fmt(d.amount)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
