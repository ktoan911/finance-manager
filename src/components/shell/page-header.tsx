import { cn } from "@/lib/utils";

/**
 * Tên trang + hành động ở góc phải. Bộ lọc thời gian đặt ngay bên dưới (children của trang).
 * `actions` hiện cả desktop và mobile; nút "Thêm giao dịch" desktop do layout thêm qua `showAdd`.
 */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex flex-wrap items-start justify-between gap-3", className)}>
      <div className="min-w-0">
        <h1 className="text-page font-bold tracking-tight lg:text-page-lg">{title}</h1>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
