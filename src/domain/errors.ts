/**
 * Lỗi nghiệp vụ có mã, ném từ domain/repo. Kế thừa `AppError` của hợp đồng (`src/contracts/result.ts`,
 * thuần TS) nên `toErr` ở biên action đổi thẳng sang `Err` mà không lộ stack/SQL.
 */
import { AppError } from "@/contracts/result";

export type DomainErrorCode =
  "VALIDATION" | "NOT_FOUND" | "CONFLICT" | "PERIOD_CLOSED" | "ARCHIVED";

export type FieldErrors = Record<string, string[]>;

export class DomainError extends AppError {
  declare readonly code: DomainErrorCode;

  constructor(
    code: DomainErrorCode,
    message: string,
    fieldErrors?: FieldErrors,
    details?: Record<string, string | number | boolean | null>,
  ) {
    super(
      code,
      message,
      fieldErrors && Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined,
      details,
    );
    this.name = "DomainError";
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}

/**
 * Gom lỗi theo trường rồi ném một `DomainError` nếu có:
 * - có lỗi dữ liệu thường → `VALIDATION` (kèm cả lỗi "đã lưu trữ" để người dùng thấy hết);
 * - chỉ có lỗi tham chiếu tới tài khoản/danh mục đã lưu trữ → `ARCHIVED`, `fieldErrors` chỉ gồm
 *   đúng các trường đó.
 */
export class FieldErrorCollector {
  private readonly errors: FieldErrors = {};
  private readonly archivedErrors: FieldErrors = {};

  add(path: string, message: string): void {
    (this.errors[path] ??= []).push(message);
  }

  /** Trường tham chiếu tới bản ghi đã lưu trữ (mã lỗi `ARCHIVED` theo hợp đồng). */
  addArchived(path: string, message: string): void {
    (this.archivedErrors[path] ??= []).push(message);
  }

  get isEmpty(): boolean {
    return Object.keys(this.errors).length === 0 && Object.keys(this.archivedErrors).length === 0;
  }

  get value(): FieldErrors {
    const out: FieldErrors = { ...this.errors };
    for (const [k, v] of Object.entries(this.archivedErrors)) out[k] = [...(out[k] ?? []), ...v];
    return out;
  }

  throwIfAny(message = "Dữ liệu chưa hợp lệ"): void {
    if (Object.keys(this.errors).length > 0) {
      throw new DomainError("VALIDATION", message, this.value);
    }
    if (Object.keys(this.archivedErrors).length > 0) {
      const paths = Object.keys(this.archivedErrors);
      const what = paths.every((p) => /account/i.test(p))
        ? "Tài khoản đã lưu trữ"
        : paths.every((p) => /categor/i.test(p))
          ? "Danh mục đã lưu trữ"
          : "Tài khoản hoặc danh mục đã lưu trữ";
      throw new DomainError(
        "ARCHIVED",
        `${what}: không dùng được cho thao tác mới`,
        this.archivedErrors,
      );
    }
  }
}
