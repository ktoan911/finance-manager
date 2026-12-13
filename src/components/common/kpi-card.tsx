import { cn } from "@/lib/utils";

/**
 * Thẻ số liệu. `primary` = "Còn tiêu được đến kỳ lương" (48/56 desktop, 36/44 mobile);
 * phụ 28/36 · 24/32. Nhãn trạng thái tách dòng dưới số.
 */
export function KpiCard({
  label,
  value,
  caption,
  status,
  action,
  primary = false,
  className,
  testId,
}: {
  label: string;
  value: React.ReactNode;
  caption?: React.ReactNode;
  status?: React.ReactNode;
  action?: React.ReactNode;
  primary?: boolean;
  className?: string;
  testId?: string;
}) {
  return (
    <section
      data-testid={testId}
      aria-label={label}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-4 lg:p-5",
        primary && "border-primary/30 bg-accent/40",
        className,
      )}
    >
      <h2
        className={cn(
          "text-sm font-semibold",
          primary ? "text-accent-foreground" : "text-muted-foreground",
        )}
      >
        {label}
      </h2>
      <div
        className={cn(
          "num font-bold tracking-tight",
          primary ? "text-kpi lg:text-kpi-lg" : "text-kpi-2 font-[650] lg:text-kpi-2-lg",
        )}
      >
        {value}
      </div>
      {status ? <div className="text-sm">{status}</div> : null}
      {caption ? <p className="text-caption font-medium text-muted-foreground">{caption}</p> : null}
      {action ? <div className="mt-auto flex flex-wrap gap-x-4 gap-y-1 pt-1">{action}</div> : null}
    </section>
  );
}
