import { cn } from "@/lib/utils";
import { AddTransactionButton } from "./add-transaction-button";

/**
 * Tên trang + hành động ở góc phải. Bộ lọc thời gian đặt ngay bên dưới (children của trang).
 * `actions` hiện cả desktop và mobile; nút "Thêm giao dịch" ở góc phải trên desktop (`showAdd`).
 */
export function PageHeader({
  title,
  description,
  actions,
  className,
  showAdd = true,
}: {
  showAdd?: boolean;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex flex-wrap items-start justify-between gap-3", className)}>
      <div className="min-w-0">
        <h1 className="type-page font-bold tracking-tight lg:type-page-lg">{title}</h1>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        {showAdd ? <AddTransactionButton className="hidden lg:inline-flex" /> : null}
      </div>
    </header>
  );
}
