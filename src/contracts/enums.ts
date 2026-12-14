/**
 * Giá trị enum dùng chung cho schema DB (CHECK), Zod và view-model.
 * Đây là nguồn duy nhất: thêm giá trị mới ở đây rồi sinh migration.
 */

/** D5. `include_in_cashflow` mặc định bật với cash/bank/ewallet, tắt với credit_card. */
export const ACCOUNT_TYPES = ["cash", "bank", "ewallet", "credit_card"] as const;
/** Loại tài khoản người dùng tự tạo ở trang Tài khoản (form, thiết lập ban đầu). */
export type UserAccountType = (typeof ACCOUNT_TYPES)[number];
/**
 * D27: tài khoản đặc biệt của một khoản vay/nợ (chỉ tạo qua trang Vay & nợ). Số dư = số còn phải
 * thu (`loan_receivable`, dương) hoặc còn phải trả (`loan_payable`, âm). Chỉ nhận chuyển nội bộ.
 */
export const LOAN_ACCOUNT_TYPES = ["loan_receivable", "loan_payable"] as const;
export type LoanAccountType = (typeof LOAN_ACCOUNT_TYPES)[number];
/** Mọi loại tài khoản trong DB (`accounts.type`). */
export const ALL_ACCOUNT_TYPES = [...ACCOUNT_TYPES, ...LOAN_ACCOUNT_TYPES] as const;
export type AccountType = (typeof ALL_ACCOUNT_TYPES)[number];
export function isLoanAccountType(type: string): type is LoanAccountType {
  return (LOAN_ACCOUNT_TYPES as readonly string[]).includes(type);
}

/** D5. */
export const TRANSACTION_TYPES = ["income", "expense", "transfer", "refund", "adjustment"] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

/** Loại giao dịch có dòng tách theo danh mục (D5). */
export const CATEGORIZED_TRANSACTION_TYPES = ["income", "expense", "refund"] as const;
export type CategorizedTransactionType = (typeof CATEGORIZED_TRANSACTION_TYPES)[number];

export const CATEGORY_KINDS = ["expense", "income"] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

/** Nhóm chi tiêu (báo cáo Đợt 3: cố định / thiết yếu / linh hoạt / một lần). Chỉ áp dụng cho danh mục chi. */
export const SPENDING_GROUPS = ["fixed", "essential", "flexible", "one_off"] as const;
export type SpendingGroup = (typeof SPENDING_GROUPS)[number];

/** D6: cách xử lý phần dư khi chốt kỳ. */
export const ROLLOVER_POLICIES = ["carry", "return_unassigned", "to_goal"] as const;
export type RolloverPolicy = (typeof ROLLOVER_POLICIES)[number];

/** D4: ngân sách theo kỳ lương hoặc tháng dương lịch. */
export const BUDGET_MODES = ["pay_period", "calendar_month"] as const;
export type BudgetMode = (typeof BUDGET_MODES)[number];

export const PERIOD_STATUSES = ["open", "closed"] as const;
export type PeriodStatus = (typeof PERIOD_STATUSES)[number];

/** D7. */
export const PLANNED_DIRECTIONS = ["in", "out"] as const;
export type PlannedDirection = (typeof PLANNED_DIRECTIONS)[number];

/** D7: chỉ `planned` vào dự báo. */
export const PLANNED_STATUSES = ["planned", "matched", "cancelled"] as const;
export type PlannedStatus = (typeof PLANNED_STATUSES)[number];

/** D6: sổ cái ngân sách, chỉ thêm. */
/**
 * `goal_hold` (giữ tiền cho quỹ: từ kỳ/danh mục hoặc Chưa phân bổ → `to_goal_id`) và
 * `goal_release` (nhả tiền quỹ: `from_goal_id` → Chưa phân bổ của kỳ) hiện ở cột
 * Chuyển vào/ra của dòng danh mục, có nhãn tên quỹ (D14.1).
 */
export const MOVEMENT_KINDS = [
  "adjustment",
  "transfer",
  "advance",
  "rollover",
  "reversal",
  "goal_hold",
  "goal_release",
] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

/** D6: lý do tạo cờ xem lại cho kỳ đã chốt. */
export const REVIEW_FLAG_REASONS = [
  "transaction_created",
  "transaction_updated",
  "transaction_deleted",
  "movement_created",
  "movement_reversed",
  "allocation_changed",
] as const;
export type ReviewFlagReason = (typeof REVIEW_FLAG_REASONS)[number];

/** D18: cách đổi đơn vị tiền khi đã có dữ liệu. */
export const CURRENCY_CHANGE_MODES = ["relabel", "convert"] as const;
export type CurrencyChangeMode = (typeof CURRENCY_CHANGE_MODES)[number];
