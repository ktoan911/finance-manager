import Link from "next/link";
import {
  CalendarClock,
  ChevronRight,
  CreditCard,
  HandCoins,
  LockKeyhole,
  Target,
} from "lucide-react";
import { formatMoney, type Currency } from "@/domain/money";
import { fmtDate } from "@/lib/ui/format";
import {
  buildReminders,
  type LoanReminderLike,
  type ReminderItem,
  type ReminderKind,
} from "@/lib/ui/reminders";
import { cn } from "@/lib/utils";
import { getHomeReminderInput } from "@/server/queries/reminders";

const ICON: Record<ReminderKind, typeof CreditCard> = {
  card: CreditCard,
  bill: CalendarClock,
  close: LockKeyhole,
  goal: Target,
  loan: HandCoins,
};

function whenText(item: ReminderItem, today: ReminderItem["date"]): string {
  if (item.kind === "close") return "Đã hết kỳ";
  if (item.kind === "goal") return `Hạn ${fmtDate(item.date, today)}`;
  if (item.date < today) return `Quá hạn từ ${fmtDate(item.date, today)}`;
  if (item.date === today) return "Hôm nay";
  return fmtDate(item.date, today);
}

/**
 * D30 · dải "Cần chú ý" ở Trang chủ (UX đề xuất thêm 6): tối đa 4 việc sắp đến hạn, bấm để mở đúng
 * trang. Không có gì thì không vẽ. Component server tự tải dữ liệu; lỗi đọc thì ẩn (không làm hỏng
 * Trang chủ). Vay & nợ: truyền `loans` từ `getLoanReminders()` (D27) cùng `loansHref` khi có.
 */
export async function HomeReminders({
  currency,
  loans,
  loansHref,
  className,
}: {
  currency: Currency;
  loans?: readonly LoanReminderLike[];
  loansHref?: string;
  className?: string;
}) {
  let result: ReturnType<typeof buildReminders>;
  let today: ReminderItem["date"];
  try {
    const input = await getHomeReminderInput();
    today = input.today;
    result = buildReminders({ ...input, loans, loansHref });
  } catch (error) {
    // Thiếu nhắc không chặn Trang chủ; quyền truy cập vẫn do requireOwner ở trang quyết định.
    if (error && typeof error === "object" && "digest" in error) throw error;
    return null;
  }
  if (result.items.length === 0) return null;
  return (
    <section
      aria-labelledby="home-reminders-h"
      data-testid="home-reminders"
      className={cn(
        "flex flex-col gap-1 rounded-xl border border-border bg-card p-3 lg:p-4",
        className,
      )}
    >
      <h2 id="home-reminders-h" className="px-1 text-sm font-semibold text-muted-foreground">
        Cần chú ý
      </h2>
      <ul className="flex flex-col">
        {result.items.map((item) => {
          const Icon = ICON[item.kind];
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                className="flex min-h-11 items-center gap-3 rounded-lg px-1 py-1.5 hover:bg-muted focus-visible:bg-muted"
                data-testid={`reminder-${item.kind}`}
              >
                <Icon
                  aria-hidden="true"
                  className={cn(
                    "size-4 shrink-0",
                    item.overdue ? "text-negative" : "text-muted-foreground",
                  )}
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{item.label}</span>
                  <span
                    className={cn(
                      "num type-caption font-medium",
                      item.overdue ? "text-negative" : "text-muted-foreground",
                    )}
                  >
                    {whenText(item, today)}
                    {item.note ? ` · ${item.note}` : ""}
                    {item.kind === "goal" && item.amount !== null
                      ? ` ${formatMoney(item.amount, currency)}`
                      : ""}
                  </span>
                </span>
                {item.amount !== null && item.kind !== "goal" ? (
                  <span className="num shrink-0 text-sm font-semibold">
                    {formatMoney(item.amount, currency)}
                  </span>
                ) : null}
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              </Link>
            </li>
          );
        })}
      </ul>
      {result.hidden > 0 ? (
        <Link
          href="/dong-tien?tab=ke-hoach"
          className="inline-flex min-h-11 items-center self-start px-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          Xem thêm {result.hidden} mục
        </Link>
      ) : null}
    </section>
  );
}
