/**
 * Lỗi nghiệp vụ có mã, ném từ domain/repo. Mã trùng với `ErrorCode` trong `src/contracts/result.ts`
 * để biên action đổi thẳng sang `Err` mà không lộ stack/SQL.
 */
export type DomainErrorCode =
  "VALIDATION" | "NOT_FOUND" | "CONFLICT" | "PERIOD_CLOSED" | "ARCHIVED";

export type FieldErrors = Record<string, string[]>;

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly fieldErrors?: FieldErrors;

  constructor(code: DomainErrorCode, message: string, fieldErrors?: FieldErrors) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    if (fieldErrors && Object.keys(fieldErrors).length > 0) this.fieldErrors = fieldErrors;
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
