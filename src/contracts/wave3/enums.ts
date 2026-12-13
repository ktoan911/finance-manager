/** Enum Đợt 3 (phân tích, nhập liệu, sao lưu): nguồn duy nhất cho CHECK của `src/db/import-schema.ts` và Zod. */

export const IMPORT_ENCODINGS = ["utf-8", "shift_jis"] as const;
export type ImportEncoding = (typeof IMPORT_ENCODINGS)[number];

export const CSV_DELIMITERS = ["comma", "semicolon", "tab"] as const;
export type CsvDelimiter = (typeof CSV_DELIMITERS)[number];

/** `draft` = đã đọc/xem trước, chưa ghi giao dịch; `committed` = đã nhập; `abandoned` = bỏ. */
export const IMPORT_BATCH_STATUSES = ["draft", "committed", "abandoned"] as const;
export type ImportBatchStatus = (typeof IMPORT_BATCH_STATUSES)[number];

/**
 * Trạng thái kiểm của một dòng:
 * - `valid`: hợp lệ, chưa thấy trùng.
 * - `error`: lỗi dữ liệu (xem `errors`).
 * - `duplicate_exact`: trùng mã ngoài và chi tiết khớp ("Đã có").
 * - `duplicate_conflict`: trùng mã ngoài nhưng dữ liệu khác (khóa, cần xem đối chiếu).
 * - `duplicate_suspect`: chỉ trùng fingerprint (gợi ý, D13.5).
 */
export const IMPORT_ROW_STATUSES = [
  "valid",
  "error",
  "duplicate_exact",
  "duplicate_conflict",
  "duplicate_suspect",
] as const;
export type ImportRowStatus = (typeof IMPORT_ROW_STATUSES)[number];

/** Quyết định của người dùng cho dòng. `keep_both` = giữ cả hai khi nghi trùng. */
export const IMPORT_ROW_DECISIONS = ["import", "skip", "keep_both"] as const;
export type ImportRowDecision = (typeof IMPORT_ROW_DECISIONS)[number];

export const CATEGORY_RULE_MATCH_TYPES = ["contains", "exact", "starts_with", "regex"] as const;
export type CategoryRuleMatchType = (typeof CATEGORY_RULE_MATCH_TYPES)[number];

export const ALERT_SCOPES = ["category", "total"] as const;
export type AlertScope = (typeof ALERT_SCOPES)[number];

/** `percent`: % của hạn mức sau điều chỉnh (dương); `amount`: số yên đã chi ròng. */
export const ALERT_THRESHOLD_TYPES = ["percent", "amount"] as const;
export type AlertThresholdType = (typeof ALERT_THRESHOLD_TYPES)[number];

export const ALERT_LEVELS = ["reached", "exceeded"] as const;
export type AlertLevel = (typeof ALERT_LEVELS)[number];

/** `split` = chia tiền (có phần của tôi); `paid_for_others` = chi hộ (phần của tôi có thể 0). */
export const COST_SHARE_KINDS = ["split", "paid_for_others"] as const;
export type CostShareKind = (typeof COST_SHARE_KINDS)[number];

export const RECONCILIATION_STATUSES = ["reconciled", "needs_review"] as const;
export type ReconciliationStatus = (typeof RECONCILIATION_STATUSES)[number];

export const RECONCILIATION_SOURCES = ["manual", "import"] as const;
export type ReconciliationSource = (typeof RECONCILIATION_SOURCES)[number];
