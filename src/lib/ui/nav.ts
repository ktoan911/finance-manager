import {
  ChartColumn,
  ChartNoAxesCombined,
  HandCoins,
  House,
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

const ASSISTANT: NavItem = { href: "/tro-ly", label: "Trợ lý AI", icon: Sparkles };
const HOME: NavItem = { href: "/", label: "Trang chủ", icon: House };
const OVERVIEW: NavItem = { href: "/tong-quan", label: "Tổng quan", icon: LayoutDashboard };
const TRANSACTIONS: NavItem = { href: "/giao-dich", label: "Giao dịch", icon: ListOrdered };
const BUDGET: NavItem = { href: "/ngan-sach", label: "Ngân sách", icon: Layers };
const CASHFLOW: NavItem = { href: "/dong-tien", label: "Dòng tiền", icon: ChartNoAxesCombined };
const GOALS: NavItem = { href: "/quy-muc-tieu", label: "Quỹ mục tiêu", icon: Target };
const SAVINGS: NavItem = { href: "/tiet-kiem", label: "Tiết kiệm", icon: PiggyBank };
const REPORTS: NavItem = { href: "/bao-cao", label: "Báo cáo", icon: ChartColumn };
/** D27: trang Vay & nợ. */
const LOANS: NavItem = { href: "/vay-no", label: "Vay & nợ", icon: HandCoins };

/**
 * Điều hướng chính (D26: AI làm trung tâm): "Trợ lý AI" lên đầu, "Trang chủ" là trung tâm AI,
 * "Tổng quan" chi tiết cũ ở `/tong-quan`; các nhóm còn lại giữ nguyên thứ tự.
 */
export const PRIMARY_NAV: readonly NavItem[] = [
  ASSISTANT,
  HOME,
  OVERVIEW,
  TRANSACTIONS,
  BUDGET,
  CASHFLOW,
  GOALS,
  SAVINGS,
  LOANS,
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
  OVERVIEW,
  CASHFLOW,
  GOALS,
  SAVINGS,
  LOANS,
  REPORTS,
  ...MANAGE_NAV,
];

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
