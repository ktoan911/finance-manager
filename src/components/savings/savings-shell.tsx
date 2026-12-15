"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { cn } from "@/lib/utils";

export const SAVINGS_TABS = [
  { href: "/tiet-kiem/tong", label: "Tổng & sổ gửi", row: "main" },
  { href: "/tiet-kiem", label: "Máy tính", row: "main" },
  { href: "/tiet-kiem/so-sanh", label: "So sánh", row: "main" },
  { href: "/tiet-kiem/tinh-nguoc", label: "Tính ngược", row: "main" },
  { href: "/tiet-kiem/lai-suat", label: "Lãi suất", row: "more" },
  { href: "/tiet-kiem/dao-han", label: "Đáo hạn", row: "more" },
  { href: "/tiet-kiem/da-luu", label: "Đã lưu", row: "more" },
] as const;

function activeTab(pathname: string): string {
  const match = [...SAVINGS_TABS]
    .sort((a, b) => b.href.length - a.href.length)
    .find((t) => pathname === t.href || pathname.startsWith(`${t.href}/`));
  return match?.href ?? "/tiet-kiem";
}

/**
 * Khung chung: điều hướng con Máy tính / So sánh / Tính ngược (hàng chính) và Lãi suất / Đáo hạn /
 * Đã lưu (hàng phụ trên mobile). Liên kết thật (URL riêng cho từng màn), chạm ≥ 44 px.
 */
export function SavingsShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const current = activeTab(pathname);
  const link = (t: (typeof SAVINGS_TABS)[number]) => {
    const active = t.href === current;
    return (
      <li key={t.href}>
        <Link
          href={t.href}
          aria-current={active ? "page" : undefined}
          className={cn(
            "flex min-h-11 items-center rounded-lg px-3 text-sm font-medium whitespace-nowrap",
            active
              ? "bg-accent font-semibold text-accent-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {t.label}
        </Link>
      </li>
    );
  };
  const label = SAVINGS_TABS.find((t) => t.href === current)?.label ?? "Máy tính";
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={`Tiết kiệm · ${label}`}
        description={
          current === "/tiet-kiem/tong"
            ? "Tổng tiết kiệm tự cộng phần thu nhập chưa dành để tiêu; sổ gửi chỉ trích trong app."
            : "Bản tính thử: không thay đổi giao dịch hoặc số dư."
        }
        showAdd={false}
      />
      <nav aria-label="Tiết kiệm" className="flex flex-col gap-1 lg:flex-row lg:gap-1">
        <ul className="flex flex-wrap gap-1">
          {SAVINGS_TABS.filter((t) => t.row === "main").map(link)}
        </ul>
        <ul className="flex flex-wrap gap-1 border-t border-border pt-1 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-1">
          {SAVINGS_TABS.filter((t) => t.row === "more").map(link)}
        </ul>
      </nav>
      {children}
    </div>
  );
}
