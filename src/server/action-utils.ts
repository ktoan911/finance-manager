import "server-only";
import type { z } from "zod";
import { AppError, err, zodFieldErrors, type Err } from "@/contracts";

/**
 * Validate input của action bằng Zod. Sai → `Err` mã VALIDATION kèm `fieldErrors`.
 * Gọi SAU `requireOwnerForAction()` (D8, test tĩnh tests/auth/static-guards.test.ts).
 */
export function parseInput<S extends z.ZodType>(
  schema: S,
  input: unknown,
): { ok: true; data: z.output<S> } | Err {
  const parsed = schema.safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  return err("VALIDATION", "Dữ liệu chưa hợp lệ", zodFieldErrors(parsed.error));
}

/** Đổi lỗi ném ra trong action thành `Err` (AppError giữ mã; lỗi lạ → INTERNAL, không lộ chi tiết). */
export function toErr(error: unknown): Err {
  if (error instanceof AppError) return { ok: false, error: error.toShape() };
  console.error("[action] unexpected error", error);
  return err("INTERNAL", "Đã có lỗi, vui lòng thử lại.");
}
