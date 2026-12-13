/**
 * Kiểu lỗi/cảnh báo dùng chung trong `src/domain/planning`.
 *
 * Quy ước:
 * - Dữ liệu vào sai do lập trình (ngày không hợp lệ, cấu hình vô nghĩa) → ném `PlanningInputError`.
 *   Backend phải chặn trước bằng Zod; lỗi này không dành để hiển thị cho người dùng.
 * - Tình huống nghiệp vụ người dùng cần xử lý (xung đột, vượt nguồn, tỷ lệ chưa đủ 100…) → trả về
 *   trong mảng `issues` của kết quả, kèm câu tiếng Việt hiển thị được ngay.
 */

export interface PlanningIssue<Code extends string = string> {
  code: Code;
  /** Câu tiếng Việt hiển thị được ngay. */
  message: string;
  /** Đường dẫn trường hoặc khóa đối tượng liên quan (ví dụ `"ratios"`, `"goal:g1"`). */
  path?: string;
}

export class PlanningInputError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "PlanningInputError";
  }
}

/** Ném `PlanningInputError` nếu `condition` sai. */
export function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new PlanningInputError(message);
}

/** `true` nếu `n` là số nguyên trong `[min, max]`. */
export function isIntIn(n: unknown, min: number, max: number): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
}
