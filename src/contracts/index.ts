/**
 * HỢP ĐỒNG CHUNG giữa frontend, backend và auth (D2). Xem `docs/contracts.md`.
 * - `result`: Result<T>, ErrorCode, WarningCode, AppError
 * - `enums`, `primitives`: enum + schema nền (Yen, LocalDate, id, idempotencyKey)
 * - `inputs/*`: Zod schema đầu vào cho mọi mutation Đợt 1
 * - `view-models/*`: type dữ liệu cho từng màn hình
 * - `time-filter`, `transaction-filter`: bộ lọc + chuyển đổi URL
 */
export * from "./result";
export * from "./enums";
export * from "./primitives";
export * from "./defaults";
export * from "./search-params";
export * from "./time-filter";
export * from "./transaction-filter";
export * from "./inputs";
export type * from "./view-models";
export type { Yen } from "@/domain/money";
export type { LocalDate, DateRange } from "@/domain/dates";
