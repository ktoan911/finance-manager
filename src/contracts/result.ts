/**
 * Kết quả trả về của mọi server action (và các query có thể thất bại có kiểm soát).
 * Query dùng cho trang thường trả thẳng view-model và ném `AppError`.
 */

export const ERROR_CODES = [
  /** Chưa đăng nhập. */
  "UNAUTHORIZED",
  /** Đã đăng nhập nhưng không phải chủ sở hữu. */
  "FORBIDDEN",
  /** Dữ liệu vào sai (kèm `fieldErrors`). */
  "VALIDATION",
  "NOT_FOUND",
  /** Xung đột trạng thái/ràng buộc (ví dụ đã chốt, đã đảo, trùng). */
  "CONFLICT",
  /** Thao tác bị chặn vì kỳ đã chốt (dùng movement `adjustment` thay thế). */
  "PERIOD_CLOSED",
  /** Đã lưu trữ (tài khoản/danh mục), không dùng cho giao dịch mới. */
  "ARCHIVED",
  /** Phần thân chưa được backend hiện thực. */
  "NOT_IMPLEMENTED",
  "INTERNAL",
  /** D56 (chỉ phía máy): mất mạng, khoản ghi đã vào hàng đợi trên máy, tự gửi khi có mạng. */
  "OFFLINE_QUEUED",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const WARNING_CODES = [
  /** D6: ứng làm kỳ nguồn `remaining < 0`; UI phải xác nhận lại. */
  "SOURCE_PERIOD_NEGATIVE",
  /** Chuyển ngân sách làm danh mục nguồn âm. */
  "SOURCE_CATEGORY_NEGATIVE",
  /** D6: thay đổi chạm kỳ đã chốt → đã tạo `period_review_flags`. */
  "CLOSED_PERIOD_FLAGGED",
  /** D6: khi chốt kỳ còn danh mục `remaining < 0` (không tự chuyển). */
  "OVERSPENT_CATEGORIES",
  /** Khoản kế hoạch có ngày trong quá khứ mà chưa khớp. */
  "PLANNED_ITEM_OVERDUE",
  /** Ngày giao dịch ở tương lai. */
  "FUTURE_DATE",
] as const;
export type WarningCode = (typeof WARNING_CODES)[number];

export interface Warning {
  code: WarningCode;
  /** Câu tiếng Việt hiển thị được ngay. */
  message: string;
  /** Dữ liệu kèm theo để UI dựng thông điệp riêng (id kỳ, danh mục, số tiền…). */
  details?: Record<string, string | number | boolean | null>;
}

export interface AppErrorShape {
  code: ErrorCode;
  /** Câu tiếng Việt hiển thị được ngay. */
  message: string;
  /** Lỗi theo trường, khóa là đường dẫn trường (`"splits.0.amount"`), giá trị là các câu lỗi. */
  fieldErrors?: Record<string, string[]>;
  /**
   * Dữ liệu máy đọc được kèm lỗi (ví dụ CONFLICT do `expectedSourceRemaining` lệch:
   * `{ currentSourceRemaining, expectedSourceRemaining }`).
   */
  details?: Record<string, string | number | boolean | null>;
}

export type Ok<T> = {
  ok: true;
  data: T;
  /** Cảnh báo không chặn thao tác (D6: ứng làm kỳ nguồn âm…). */
  warnings?: Warning[];
  /** `true` khi là lần gửi lại cùng `idempotencyKey`: trả kết quả gốc, không tạo bản ghi mới (D5). */
  replayed?: boolean;
};

export type Err = { ok: false; error: AppErrorShape };

export type Result<T> = Ok<T> | Err;

export function ok<T>(data: T, extra: { warnings?: Warning[]; replayed?: boolean } = {}): Ok<T> {
  const result: Ok<T> = { ok: true, data };
  if (extra.warnings && extra.warnings.length > 0) result.warnings = extra.warnings;
  if (extra.replayed) result.replayed = true;
  return result;
}

export function err(code: ErrorCode, message: string, fieldErrors?: Record<string, string[]>): Err {
  return { ok: false, error: fieldErrors ? { code, message, fieldErrors } : { code, message } };
}

/** Lỗi có mã, ném ở server (query, requireOwner, repo) rồi được đổi thành `Err` ở biên action. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly fieldErrors?: Record<string, string[]>;
  readonly details?: Record<string, string | number | boolean | null>;

  constructor(
    code: ErrorCode,
    message: string,
    fieldErrors?: Record<string, string[]>,
    details?: Record<string, string | number | boolean | null>,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    if (fieldErrors) this.fieldErrors = fieldErrors;
    if (details) this.details = details;
  }

  toShape(): AppErrorShape {
    const shape: AppErrorShape = { code: this.code, message: this.message };
    if (this.fieldErrors) shape.fieldErrors = this.fieldErrors;
    if (this.details) shape.details = this.details;
    return shape;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export const CURRENCY_CHANGED_MESSAGE =
  "Đơn vị tiền của sổ vừa thay đổi. Tải lại trang để nhập theo";

export function currencyChangedError(currency: string): AppError {
  return new AppError("CONFLICT", `${CURRENCY_CHANGED_MESSAGE} ${currency}.`, undefined, {
    reason: "currency_changed",
  });
}
