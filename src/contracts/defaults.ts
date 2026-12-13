/**
 * Mẫu mặc định cho màn thiết lập ban đầu (người dùng sửa được trước khi lưu).
 * Tên theo D11; fixture dùng cùng danh sách này.
 */
import type { AccountType, CategoryKind, RolloverPolicy, SpendingGroup } from "./enums";

export interface DefaultCategoryTemplate {
  key: string;
  name: string;
  kind: CategoryKind;
  spendingGroup: SpendingGroup | null;
  rolloverPolicy: RolloverPolicy;
}

export const DEFAULT_CATEGORIES: readonly DefaultCategoryTemplate[] = [
  {
    key: "rent",
    name: "Tiền nhà",
    kind: "expense",
    spendingGroup: "fixed",
    rolloverPolicy: "return_unassigned",
  },
  {
    key: "dining",
    name: "Ăn ngoài",
    kind: "expense",
    spendingGroup: "flexible",
    rolloverPolicy: "carry",
  },
  {
    key: "groceries",
    name: "Siêu thị",
    kind: "expense",
    spendingGroup: "essential",
    rolloverPolicy: "carry",
  },
  {
    key: "train",
    name: "Tàu điện",
    kind: "expense",
    spendingGroup: "essential",
    rolloverPolicy: "return_unassigned",
  },
  {
    key: "shopping",
    name: "Mua sắm",
    kind: "expense",
    spendingGroup: "flexible",
    rolloverPolicy: "carry",
  },
  {
    key: "utilities",
    name: "Tiện ích",
    kind: "expense",
    spendingGroup: "fixed",
    rolloverPolicy: "return_unassigned",
  },
  {
    key: "fees",
    name: "Phí giao dịch",
    kind: "expense",
    spendingGroup: "one_off",
    rolloverPolicy: "return_unassigned",
  },
  { key: "income", name: "Thu nhập", kind: "income", spendingGroup: null, rolloverPolicy: "carry" },
] as const;

/** D5: tài khoản thanh khoản mặc định được tính vào dòng tiền; thẻ tín dụng thì không. */
export function defaultIncludeInCashflow(type: AccountType): boolean {
  return type !== "credit_card";
}

/** Nhãn tiếng Việt cho enum (UI có thể thay bằng copy của thiết kế). */
export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  cash: "Tiền mặt",
  bank: "Ngân hàng",
  ewallet: "Ví điện tử / PASMO",
  credit_card: "Thẻ tín dụng",
};

export const SPENDING_GROUP_LABELS: Record<SpendingGroup, string> = {
  fixed: "Cố định",
  essential: "Thiết yếu",
  flexible: "Linh hoạt",
  one_off: "Một lần",
};

export const ROLLOVER_POLICY_LABELS: Record<RolloverPolicy, string> = {
  carry: "Giữ sang kỳ sau",
  return_unassigned: "Trả về Chưa phân bổ",
  to_goal: "Chuyển vào quỹ mục tiêu",
};

/** Tên hiển thị của quỹ "Chưa phân bổ" (category NULL, D6). */
export const UNASSIGNED_LABEL = "Chưa phân bổ";
