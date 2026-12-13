import { Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

const TONES = {
  info: "border-border bg-muted text-foreground",
  warning: "border-warning/40 bg-warning-surface text-warning",
  negative: "border-negative/40 bg-negative-surface text-negative",
  forecast: "border-forecast/40 bg-forecast-surface text-forecast",
} as const;

/** Khối thông báo trong trang (thiếu hụt, kỳ thiếu dữ liệu, cờ xem lại…). Luôn có chữ + icon. */
export function Notice({
  tone = "info",
  title,
  children,
  action,
  className,
  role,
}: {
  tone?: keyof typeof TONES;
  title?: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  role?: "status" | "alert";
}) {
  const Icon = tone === "info" || tone === "forecast" ? Info : TriangleAlert;
  return (
    <div
      role={role}
      className={cn(
        "flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center",
        TONES[tone],
        className,
      )}
    >
      <div className="flex flex-1 gap-3">
        <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
        <div className="min-w-0 text-sm">
          {title ? <p className="font-semibold">{title}</p> : null}
          {children ? (
            <div className={cn(title && "mt-0.5", "text-foreground")}>{children}</div>
          ) : null}
        </div>
      </div>
      {action ? <div className="flex shrink-0 flex-wrap gap-2">{action}</div> : null}
    </div>
  );
}
