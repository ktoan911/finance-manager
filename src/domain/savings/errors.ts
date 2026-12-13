/**
 * Lỗi và cảnh báo của `src/domain/savings` (cùng quy ước với `src/domain/planning`).
 *
 * - Dữ liệu vào sai do lập trình (lãi suất âm, kỳ hạn 0, ngày hỏng…) → ném `SavingsInputError`.
 *   Backend phải chặn trước bằng Zod; lỗi này không dành để hiển thị cho người dùng.
 * - Tình huống nghiệp vụ người dùng nên biết (kỳ hạn vượt tầm nhìn, không đạt được mục tiêu…)
 *   → trả trong `issues`, kèm câu tiếng Việt hiển thị được ngay.
 */

export type SavingsIssueCode =
  | "term_exceeds_horizon"
  | "ordinary_rate_missing"
  | "early_rate_missing"
  | "target_unreachable"
  | "out_of_range";

export interface SavingsIssue {
  code: SavingsIssueCode;
  /** Câu tiếng Việt hiển thị được ngay. */
  message: string;
}

export class SavingsInputError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "SavingsInputError";
  }
}

/** Ném `SavingsInputError` nếu `condition` sai. */
export function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new SavingsInputError(message);
}

/** `true` nếu `n` là số nguyên an toàn trong `[min, max]`. */
export function isIntIn(n: unknown, min: number, max: number): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= max;
}
