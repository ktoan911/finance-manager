import Link from "next/link";
import { Banknote, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * D39: lối vào "Nhận lương" ở Trang chủ / Ngân sách. `due` (3 ngày đầu kỳ, chưa làm) ⇒ thẻ nổi bật;
 * đã làm ⇒ dòng nhỏ "Xem lại".
 */
export function PaydayCard({
  due,
  done,
  className,
}: {
  due: boolean;
  done: boolean;
  className?: string;
}) {
  if (due) {
    return (
      <section
        aria-label="Nhận lương"
        className={cn(
          "flex flex-wrap items-center gap-3 rounded-2xl border border-primary/40 bg-linear-to-br from-primary/15 via-accent/30 to-card p-4",
          className,
        )}
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Banknote aria-hidden="true" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Lương về rồi?</p>
          <p className="text-sm text-muted-foreground">
            Cho app biết tháng này bạn nhận bao nhiêu và muốn tiết kiệm bao nhiêu, app chia ngân
            sách.
          </p>
        </div>
        <Link
          href="/nhan-luong"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          Nhận lương
        </Link>
      </section>
    );
  }
  return (
    <Link
      href="/nhan-luong"
      className={cn(
        "inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium hover:bg-muted",
        className,
      )}
    >
      {done ? (
        <CheckCircle2 aria-hidden="true" className="size-4 text-positive" />
      ) : (
        <Banknote aria-hidden="true" className="size-4 text-primary" />
      )}
      {done ? "Đã nhận lương kỳ này · Xem lại" : "Nhận lương"}
    </Link>
  );
}
