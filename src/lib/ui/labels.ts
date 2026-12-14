import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  Coins,
  CreditCard,
  House,
  Landmark,
  ShoppingBag,
  ShoppingBasket,
  SlidersHorizontal,
  Tag,
  TrainFront,
  Undo2,
  Utensils,
  Wallet,
  Zap,
  HandCoins,
  type LucideIcon,
} from "lucide-react";
import type { AccountType, RolloverPolicy, TransactionType } from "@/contracts";
import type { Currency } from "@/domain/money";

/** Nhãn theo copy-vi (ưu tiên hơn nhãn mặc định trong contracts). */
export const ACCOUNT_TYPE_UI: Record<AccountType, { label: string; icon: LucideIcon }> = {
  cash: { label: "Tiền mặt", icon: Banknote },
  bank: { label: "Ngân hàng", icon: Landmark },
  ewallet: { label: "Ví/PASMO", icon: Wallet },
  credit_card: { label: "Thẻ tín dụng", icon: CreditCard },
  loan_receivable: { label: "Cho vay", icon: HandCoins },
  loan_payable: { label: "Đang nợ", icon: HandCoins },
};

export const TRANSACTION_TYPE_UI: Record<TransactionType, { label: string; icon: LucideIcon }> = {
  expense: { label: "Chi", icon: ArrowUpRight },
  income: { label: "Thu", icon: ArrowDownLeft },
  refund: { label: "Hoàn tiền", icon: Undo2 },
  transfer: { label: "Chuyển nội bộ", icon: ArrowLeftRight },
  adjustment: { label: "Điều chỉnh số dư", icon: SlidersHorizontal },
};

/** Thứ tự trong form: Chi · Thu · Hoàn tiền · Chuyển nội bộ · Điều chỉnh số dư (copy-vi). */
export const TRANSACTION_TYPE_ORDER: TransactionType[] = [
  "expense",
  "income",
  "refund",
  "transfer",
  "adjustment",
];

export const ROLLOVER_UI: Record<RolloverPolicy, string> = {
  carry: "Giữ sang kỳ kế tiếp",
  return_unassigned: "Trả về Chưa phân bổ",
  to_goal: "Chuyển vào quỹ mục tiêu · Sắp có",
};

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  "Tiền nhà": House,
  "Ăn ngoài": Utensils,
  "Siêu thị": ShoppingBasket,
  "Tàu điện": TrainFront,
  "Mua sắm": ShoppingBag,
  "Tiện ích": Zap,
  "Thu nhập": Coins,
};

export function categoryIcon(name: string): LucideIcon {
  return CATEGORY_ICONS[name] ?? Tag;
}

/** Tên đầy đủ của đơn vị tiền (copy-vi-currency). */
export const CURRENCY_NAMES: Record<Currency, string> = {
  JPY: "Yên Nhật (JPY)",
  VND: "Đồng Việt Nam (VND)",
};
