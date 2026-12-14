import {
  ChartColumn,
  ChartNoAxesCombined,
  Layers,
  LayoutDashboard,
  PiggyBank,
  ListOrdered,
  Settings,
  Sparkles,
  Target,
  WalletCards,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Nhãn "Sắp có" (Đợt 2–3). */
  soon?: boolean;
}

/** Điều hướng chính theo design-spec (thứ tự cố định). */
export const PRIMARY_NAV: readonly NavItem[] = [
  { href: "/", label: "Tổng quan", icon: LayoutDashboard },
  { href: "/giao-dich", label: "Giao dịch", icon: ListOrdered },
  { href: "/ngan-sach", label: "Ngân sách", icon: Layers },
  { href: "/dong-tien", label: "Dòng tiền", icon: ChartNoAxesCombined },
  { href: "/quy-muc-tieu", label: "Quỹ mục tiêu", icon: Target },
  { href: "/tiet-kiem", label: "Tiết kiệm", icon: PiggyBank },
  { href: "/bao-cao", label: "Báo cáo", icon: ChartColumn },
  { href: "/tro-ly", label: "Trợ lý AI", icon: Sparkles },
];

/** Nhóm quản lý dưới đường phân cách. */
export const MANAGE_NAV: readonly NavItem[] = [
  { href: "/tai-khoan", label: "Tài khoản", icon: WalletCards },
  { href: "/cai-dat", label: "Cài đặt", icon: Settings },
];

/** Thanh dưới mobile: bốn mục thường dùng; phần còn lại nằm trong "Thêm". */
export const BOTTOM_NAV = PRIMARY_NAV.slice(0, 4);
export const MORE_NAV: readonly NavItem[] = [...PRIMARY_NAV.slice(4), ...MANAGE_NAV];

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
