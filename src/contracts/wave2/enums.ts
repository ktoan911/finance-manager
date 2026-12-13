/** Enum Đợt 2 (lập kế hoạch): nguồn duy nhất cho CHECK của `src/db/planning-schema.ts` và Zod. */

/** Loại lịch định kỳ. `bill`/`other_expense` là tiền ra, `salary`/`other_income` là tiền vào. */
export const RECURRING_KINDS = ["bill", "salary", "other_expense", "other_income"] as const;
export type RecurringKind = (typeof RECURRING_KINDS)[number];

/**
 * Tần suất. weekly/monthly/yearly trùng `RecurrenceFrequency.kind` của src/domain/planning/recurrence.ts.
 * `payday` = theo ngày nhận lương trong Cài đặt: backend đổi thành `{ kind: "monthly", dayOfMonth:
 * payDay }` lúc mở rộng (domain không đọc Cài đặt), nên đổi ngày lương thì lịch tự theo.
 */
export const RECURRENCE_FREQUENCIES = ["weekly", "monthly", "payday", "yearly"] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];

/** Ngoại lệ một lần: bỏ qua lần đó, hoặc sửa ngày/số tiền/tài khoản/ghi chú/xác nhận. */
/** Trùng `RecurrenceException.kind` của domain/planning. */
export const RECURRENCE_EXCEPTION_ACTIONS = ["skip", "modify"] as const;
export type RecurrenceExceptionAction = (typeof RECURRENCE_EXCEPTION_ACTIONS)[number];

/** Ngày trích nợ thẻ cùng tháng với ngày chốt hay tháng sau. */
export const CARD_PAYMENT_MONTHS = ["same_month", "next_month"] as const;
export type CardPaymentMonth = (typeof CARD_PAYMENT_MONTHS)[number];

/** `open` = chưa tới ngày chốt (số "Dự kiến"); `closed` = đã chốt, giữ số kỳ (D13.1). */
export const CARD_STATEMENT_STATUSES = ["open", "closed"] as const;
export type CardStatementStatus = (typeof CARD_STATEMENT_STATUSES)[number];

/** Phương pháp ngân sách (spec §6 Đợt 2). */
export const BUDGET_METHODS = [
  "envelope",
  "zero_based",
  "pay_yourself_first",
  "sinking_fund",
  "ratio_50_30_20",
  "kakeibo",
] as const;
export type BudgetMethod = (typeof BUDGET_METHODS)[number];

/** Nhóm của 50/30/20. */
export const RATIO_BUCKETS = ["needs", "wants", "savings"] as const;
export type RatioBucket = (typeof RATIO_BUCKETS)[number];

/** D13.2: nguồn thu nhập cơ sở của mẫu (lương thực tế đã khớp, hoặc lương kế hoạch). */
export const INCOME_BASIS_SOURCES = ["actual", "planned", "manual"] as const;
export type IncomeBasisSource = (typeof INCOME_BASIS_SOURCES)[number];

/** Một dòng thay đổi khi áp dụng mẫu: ghi hạn mức cơ bản danh mục, hoặc giữ tiền cho quỹ. */
export const TEMPLATE_ITEM_TARGETS = ["category_base", "goal_hold"] as const;
export type TemplateItemTarget = (typeof TEMPLATE_ITEM_TARGETS)[number];

/** Nhật ký khớp kế hoạch–giao dịch. `invalidated` = liên kết mất hiệu lực do sửa/xóa giao dịch. */
export const MATCH_EVENT_ACTIONS = ["match", "unmatch", "invalidated"] as const;
export type MatchEventAction = (typeof MATCH_EVENT_ACTIONS)[number];
