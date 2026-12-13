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

  constructor(code: DomainErrorCode, message: string, fieldErrors?: FieldErrors) {
    super(
      code,
      message,
      fieldErrors && Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined,
    );
    this.name = "DomainError";
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}

/** Gom lỗi theo trường rồi ném một `DomainError('VALIDATION')` nếu có. */
export class FieldErrorCollector {
  private readonly errors: FieldErrors = {};

  add(path: string, message: string): void {
    (this.errors[path] ??= []).push(message);
  }

  get isEmpty(): boolean {
    return Object.keys(this.errors).length === 0;
  }

  get value(): FieldErrors {
    return this.errors;
  }

  throwIfAny(message = "Dữ liệu chưa hợp lệ"): void {
    if (!this.isEmpty) throw new DomainError("VALIDATION", message, this.errors);
  }
}
