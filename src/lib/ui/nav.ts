import {
  Bell,
  FileText,
  Flame,
  Repeat,
  Send,
  ChartColumn,
  ChartNoAxesCombined,
  HandCoins,
  Handshake,
  House,
  Landmark,
  Layers,
  Lightbulb,
  PiggyBank,
  Plane,
  ListOrdered,
  Settings,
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

const HOME: NavItem = { href: "/", label: "Trang chủ", icon: House };
const TRANSACTIONS: NavItem = { href: "/giao-dich", label: "Giao dịch", icon: ListOrdered };
const BUDGET: NavItem = { href: "/ngan-sach", label: "Ngân sách", icon: Layers };
const CASHFLOW: NavItem = { href: "/dong-tien", label: "Dòng tiền", icon: ChartNoAxesCombined };
const GOALS: NavItem = { href: "/quy-muc-tieu", label: "Quỹ mục tiêu", icon: Target };
const SAVINGS: NavItem = { href: "/tiet-kiem", label: "Tiết kiệm", icon: PiggyBank };
const REPORTS: NavItem = { href: "/bao-cao", label: "Báo cáo", icon: ChartColumn };
/** D36: nhận xét định kỳ của AI (ngày/tuần/tháng/năm), có chấm đỏ khi chưa đọc. */
export const NOTIFICATIONS: NavItem = { href: "/thong-bao", label: "Thông báo", icon: Bell };

/**
 * Điều hướng chính (D26). Trợ lý không còn là một mục nav (UX #18): lối vào là nút "Hỏi Sổ Tiền"
 * đầu sidebar, nút giữa thanh dưới và ô hỏi trang chủ; trang `/tro-ly` mở từ nút ⤢ trong panel.
 * D31: "Tổng quan" đã gộp vào Trang chủ, Dòng tiền, Ngân sách và Báo cáo (`/tong-quan` → `/`).
 */
export const PRIMARY_NAV: readonly NavItem[] = [
  HOME,
  TRANSACTIONS,
  BUDGET,
  CASHFLOW,
  GOALS,
  SAVINGS,
  REPORTS,
  NOTIFICATIONS,
];

/** D38: công cụ (サブスク, gửi tiền về nhà, thử thách). */
export const TOOLS_NAV: readonly NavItem[] = [
  // D53: chế độ AI cố vấn tài chính riêng (chỉ khuyên, không ghi).
  { href: "/co-van", label: "AI cố vấn", icon: Lightbulb },
  { href: "/goi-dinh-ky", label: "サブスク", icon: Repeat },
  { href: "/gui-ve-nha", label: "Gửi về nhà", icon: Send },
  { href: "/tien-viet", label: "Tiền ở quê", icon: Landmark },
  { href: "/phieu-luong", label: "Phiếu lương", icon: FileText },
  { href: "/ve-nuoc", label: "Về nước", icon: Plane },
  { href: "/thu-thach", label: "Thử thách", icon: Flame },
];

/** Nhóm quản lý dưới đường phân cách. */
export const MANAGE_NAV: readonly NavItem[] = [
  { href: "/tai-khoan", label: "Tài khoản", icon: WalletCards },
  // UX #29: Chi hộ và chia tiền trước đây chỉ vào được qua một giao dịch.
  { href: "/nguoi", label: "Chi hộ", icon: HandCoins },
  // D27 (spec 2026-12-15 §5): Vay & nợ ngay sau "Chi hộ".
  { href: "/vay-no", label: "Vay & nợ", icon: Handshake },
  { href: "/cai-dat", label: "Cài đặt", icon: Settings },
];

/**
 * Thanh dưới mobile (D26): Trang chủ · Giao dịch · [nút Trợ lý ở giữa] · Ngân sách · Thêm.
 * `BOTTOM_NAV_START`/`BOTTOM_NAV_END` là hai mục mỗi bên nút Trợ lý; phần còn lại nằm trong "Thêm".
 */
export const BOTTOM_NAV_START: readonly NavItem[] = [HOME, TRANSACTIONS];
export const BOTTOM_NAV_END: readonly NavItem[] = [BUDGET];
export const MORE_NAV: readonly NavItem[] = [
  NOTIFICATIONS,
  CASHFLOW,
  GOALS,
  SAVINGS,
  REPORTS,
  ...TOOLS_NAV,
  ...MANAGE_NAV,
];

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
