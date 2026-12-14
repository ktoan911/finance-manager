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
  /** D6a: gợi ý hạn mức mặc định (null với danh mục thu). Người dùng sửa khi thiết lập. */
  defaultLimit: number | null;
  /** D30: chỉ gợi ý, mặc định KHÔNG chọn ở màn thiết lập (người dùng tick nếu cần). */
  optional?: boolean;
}

export const DEFAULT_CATEGORIES: readonly DefaultCategoryTemplate[] = [
  {
    key: "rent",
    name: "Tiền nhà",
    kind: "expense",
    spendingGroup: "fixed",
    rolloverPolicy: "return_unassigned",
    defaultLimit: 85_000,
  },
  {
    key: "dining",
    name: "Ăn ngoài",
    kind: "expense",
    spendingGroup: "flexible",
    rolloverPolicy: "carry",
    defaultLimit: 30_000,
  },
  {
    key: "groceries",
    name: "Siêu thị",
    kind: "expense",
    spendingGroup: "essential",
    rolloverPolicy: "carry",
    defaultLimit: 40_000,
  },
  {
    key: "train",
    name: "Tàu điện",
    kind: "expense",
    spendingGroup: "essential",
    rolloverPolicy: "return_unassigned",
    defaultLimit: 8_000,
  },
  {
    key: "shopping",
    name: "Mua sắm",
    kind: "expense",
    spendingGroup: "flexible",
    rolloverPolicy: "carry",
    defaultLimit: 15_000,
  },
  {
    key: "utilities",
    name: "Tiện ích",
    kind: "expense",
    spendingGroup: "fixed",
    rolloverPolicy: "return_unassigned",
    defaultLimit: 12_000,
  },
  {
    key: "fees",
    name: "Phí giao dịch",
    kind: "expense",
    spendingGroup: "one_off",
    rolloverPolicy: "return_unassigned",
    defaultLimit: 1_000,
  },
  {
    // D30 (UX đề xuất thêm 7): người Việt ở Nhật thường gửi tiền về nhà mỗi tháng.
    key: "remittance",
    name: "Gửi tiền về nhà",
    kind: "expense",
    spendingGroup: "fixed",
    rolloverPolicy: "carry",
    defaultLimit: null,
    optional: true,
  },
  {
    key: "income",
    name: "Thu nhập",
    kind: "income",
    spendingGroup: null,
    rolloverPolicy: "carry",
    defaultLimit: null,
  },
] as const;

/** D5: tài khoản thanh khoản mặc định được tính vào dòng tiền; thẻ tín dụng thì không. */
export function defaultIncludeInCashflow(type: AccountType): boolean {
  return type !== "credit_card" && type !== "loan_receivable" && type !== "loan_payable";
}

/** Nhãn tiếng Việt cho enum (UI có thể thay bằng copy của thiết kế). */
export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  cash: "Tiền mặt",
  bank: "Ngân hàng",
  ewallet: "Ví điện tử / PASMO",
  credit_card: "Thẻ tín dụng",
  loan_receivable: "Cho vay",
  loan_payable: "Đang nợ",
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
