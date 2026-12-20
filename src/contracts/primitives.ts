/**
 * Schema Zod nền dùng chung cho input của action (và kiểm tra dữ liệu ngoài).
 * Output của các schema tiền là `Yen` (đã kiểm phạm vi D3), ngày là `LocalDate` (D4).
 */
import { z } from "zod";
import {
  isBusinessDate,
  isLocalDate,
  MAX_BUSINESS_YEAR,
  MIN_BUSINESS_YEAR,
  type LocalDate,
} from "@/domain/dates";
import { isYen, parseYenInput, type Yen } from "@/domain/money";
import {
  ACCOUNT_TYPES,
  BUDGET_MODES,
  CATEGORIZED_TRANSACTION_TYPES,
  CATEGORY_KINDS,
  MOVEMENT_KINDS,
  PLANNED_DIRECTIONS,
  PLANNED_STATUSES,
  ROLLOVER_POLICIES,
  SPENDING_GROUPS,
  TRANSACTION_TYPES,
} from "./enums";

// ---------------------------------------------------------------------------
// Tiền
// ---------------------------------------------------------------------------

/** Nhận số, hoặc chuỗi người dùng gõ (FormData) → đọc bằng `parseYenInput`. */
const coerceYen = (allowNegative: boolean) => (value: unknown) => {
  if (typeof value !== "string") return value;
  const parsed = parseYenInput(value, { allowNegative });
  return parsed.ok ? parsed.value : value;
};

const yenNumber = z
  .number({ error: "Số tiền phải là số" })
  .refine(isYen, { message: "Số tiền phải là số nguyên trong phạm vi cho phép" })
  .transform((v) => (v === 0 ? 0 : v) as Yen);

/** Số tiền có dấu (số dư đầu, điều chỉnh). */
export const yenSchema = z.preprocess(coerceYen(true), yenNumber);

/** Số tiền > 0 (giao dịch, dòng tách, movement, kế hoạch). */
export const positiveYenSchema = z.preprocess(
  coerceYen(false),
  yenNumber.refine((v) => v > 0, { message: "Số tiền phải lớn hơn 0" }),
);

/** Số tiền ≥ 0 (hạn mức cơ bản, dự phòng). */
export const nonNegativeYenSchema = z.preprocess(
  coerceYen(false),
  yenNumber.refine((v) => v >= 0, { message: "Số tiền không được âm" }),
);

/** Số tiền ≠ 0 có dấu (điều chỉnh số dư, điều chỉnh ngân sách). */
export const nonZeroYenSchema = z.preprocess(
  coerceYen(true),
  yenNumber.refine((v) => v !== 0, { message: "Số tiền phải khác 0" }),
);

// ---------------------------------------------------------------------------
// Ngày, id, chuỗi
// ---------------------------------------------------------------------------

export const localDateSchema = z
  .string({ error: "Ngày không hợp lệ" })
  .refine(isBusinessDate, {
    message: `Ngày phải có dạng YYYY-MM-DD, có thật và trong năm ${MIN_BUSINESS_YEAR}–${MAX_BUSINESS_YEAR}`,
  })
  .transform((v) => v as LocalDate);

/** Ngày kỹ thuật (1900–2200): chỉ cho đầu mút `endExclusive` được tính từ ngày nghiệp vụ (có thể vượt 1 ngày). */
export const rangeEdgeDateSchema = z
  .string({ error: "Ngày không hợp lệ" })
  .refine(isLocalDate, { message: "Ngày phải có dạng YYYY-MM-DD và có thật" })
  .transform((v) => v as LocalDate);

/** Id bản ghi (UUID do app sinh, hoặc id fixture dễ đọc). */
export const idSchema = z.string().trim().min(1, "Thiếu id").max(64);

/** D5: khóa idempotency là UUID do client tạo (`crypto.randomUUID()`), mỗi lần mở form một khóa. */
/** D23: phiên bản đơn vị tiền tại thời điểm người dùng nhập số tiền. */
export const moneyWriteBase = z.object({
  moneyEpoch: z.number().int().nonnegative(),
  /**
   * D53: lý do khi thao tác lấn vào quỹ khẩn cấp (20 % Tiết kiệm tự do). Thiếu mà thao tác lấn vào
   * quỹ thì máy chủ trả lỗi trường `emergencyReason` để form hỏi lý do rồi gửi lại.
   */
  emergencyReason: z.string().trim().max(200).optional(),
});
export type MoneyWriteBase = z.input<typeof moneyWriteBase>;

export const idempotencyKeySchema = z.uuid({ error: "idempotencyKey phải là UUID" });

export const nameSchema = z
  .string()
  .trim()
  .min(1, "Không được để trống")
  .max(60, "Tối đa 60 ký tự");

/**
 * Chuỗi tự do tùy chọn: `undefined` = không đổi (khi sửa), `null` hoặc `""` = xóa.
 * Output: `string | null | undefined`.
 */
export const optionalTextSchema = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Tối đa ${max} ký tự`)
    .nullish()
    .transform((v) => (v === "" ? null : v));

export const noteSchema = optionalTextSchema(500);
export const merchantSchema = optionalTextSchema(100);
export const reasonSchema = z.string().trim().max(200, "Tối đa 200 ký tự").default("");

export const payDaySchema = z.coerce
  .number()
  .int("Ngày lương phải là số nguyên")
  .min(1, "Ngày lương từ 1 đến 31")
  .max(31, "Ngày lương từ 1 đến 31");

// ---------------------------------------------------------------------------
// Enum
// ---------------------------------------------------------------------------

export const accountTypeSchema = z.enum(ACCOUNT_TYPES);
export const transactionTypeSchema = z.enum(TRANSACTION_TYPES);
export const categorizedTransactionTypeSchema = z.enum(CATEGORIZED_TRANSACTION_TYPES);
export const categoryKindSchema = z.enum(CATEGORY_KINDS);
export const spendingGroupSchema = z.enum(SPENDING_GROUPS);
export const rolloverPolicySchema = z.enum(ROLLOVER_POLICIES);
export const budgetModeSchema = z.enum(BUDGET_MODES);
export const plannedDirectionSchema = z.enum(PLANNED_DIRECTIONS);
export const plannedStatusSchema = z.enum(PLANNED_STATUSES);
export const movementKindSchema = z.enum(MOVEMENT_KINDS);

/** Chuyển lỗi Zod thành `fieldErrors` của `Result`. */
export function zodFieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_form";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}
