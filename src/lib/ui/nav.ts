import {
  ChartColumn,
  ChartNoAxesCombined,
  House,
  Layers,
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

const ASSISTANT: NavItem = { href: "/tro-ly", label: "Trợ lý AI", icon: Sparkles };
const HOME: NavItem = { href: "/", label: "Trang chủ", icon: House };
const TRANSACTIONS: NavItem = { href: "/giao-dich", label: "Giao dịch", icon: ListOrdered };
const BUDGET: NavItem = { href: "/ngan-sach", label: "Ngân sách", icon: Layers };
const CASHFLOW: NavItem = { href: "/dong-tien", label: "Dòng tiền", icon: ChartNoAxesCombined };
const GOALS: NavItem = { href: "/quy-muc-tieu", label: "Quỹ mục tiêu", icon: Target };
const SAVINGS: NavItem = { href: "/tiet-kiem", label: "Tiết kiệm", icon: PiggyBank };
const REPORTS: NavItem = { href: "/bao-cao", label: "Báo cáo", icon: ChartColumn };

/**
 * Điều hướng chính (D26: AI làm trung tâm): "Trợ lý AI" lên đầu, "Trang chủ" là trung tâm AI.
 * D31: "Tổng quan" đã gộp vào Trang chủ, Dòng tiền, Ngân sách và Báo cáo (`/tong-quan` → `/`).
 */
export const PRIMARY_NAV: readonly NavItem[] = [
  ASSISTANT,
  HOME,
  TRANSACTIONS,
  BUDGET,
  CASHFLOW,
  GOALS,
  SAVINGS,
  REPORTS,
];

/** Nhóm quản lý dưới đường phân cách. */
export const MANAGE_NAV: readonly NavItem[] = [
  { href: "/tai-khoan", label: "Tài khoản", icon: WalletCards },
  { href: "/cai-dat", label: "Cài đặt", icon: Settings },
];

/**
 * Thanh dưới mobile (D26): Trang chủ · Giao dịch · [nút Trợ lý ở giữa] · Ngân sách · Thêm.
 * `BOTTOM_NAV_START`/`BOTTOM_NAV_END` là hai mục mỗi bên nút Trợ lý; phần còn lại nằm trong "Thêm".
 */
export const BOTTOM_NAV_START: readonly NavItem[] = [HOME, TRANSACTIONS];
export const BOTTOM_NAV_END: readonly NavItem[] = [BUDGET];
export const MORE_NAV: readonly NavItem[] = [
  ASSISTANT,
  CASHFLOW,
  GOALS,
  SAVINGS,
  REPORTS,
  ...MANAGE_NAV,
];

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
