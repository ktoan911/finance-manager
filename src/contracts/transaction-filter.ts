/**
 * Truy vấn danh sách giao dịch (lọc theo ngày, tài khoản, danh mục, loại, từ khóa; phân trang)
 * và chuyển qua lại với URL để "bấm số liệu → xem giao dịch → quay lại vẫn giữ bộ lọc".
 */
import { z } from "zod";
import { TRANSACTION_TYPES } from "./enums";
import { idSchema, transactionTypeSchema } from "./primitives";
import { getParam, type SearchParamsLike } from "./search-params";
import {
  timeFilterFromSearchParams,
  timeFilterSchema,
  timeFilterToSearchParams,
  type TimeFilter,
} from "./time-filter";

export const DEFAULT_PAGE_SIZE = 50;

export const transactionListQuerySchema = z.object({
  /** Bỏ trống = kỳ hiện tại theo chế độ ngân sách. */
  time: timeFilterSchema.optional(),
  accountId: idSchema.optional(),
  /** Lọc theo dòng tách (giao dịch có ít nhất một dòng thuộc danh mục). */
  categoryId: idSchema.optional(),
  type: transactionTypeSchema.optional(),
  /** Tìm trong cửa hàng/ghi chú. */
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(DEFAULT_PAGE_SIZE),
});
export type TransactionListQueryInput = z.input<typeof transactionListQuerySchema>;
export type TransactionListQueryData = z.output<typeof transactionListQuerySchema>;

/** Ghi truy vấn vào URL (bỏ các giá trị mặc định). */
export function transactionQueryToSearchParams(
  query: TransactionListQueryInput,
  into: URLSearchParams = new URLSearchParams(),
): URLSearchParams {
  for (const key of ["account", "category", "type", "q", "page", "size"]) into.delete(key);
  if (query.time) timeFilterToSearchParams(query.time as TimeFilter, into);
  if (query.accountId) into.set("account", query.accountId);
  if (query.categoryId) into.set("category", query.categoryId);
  if (query.type) into.set("type", query.type);
  if (query.q) into.set("q", query.q);
  if (query.page && Number(query.page) > 1) into.set("page", String(query.page));
  if (query.pageSize && Number(query.pageSize) !== DEFAULT_PAGE_SIZE) {
    into.set("size", String(query.pageSize));
  }
  return into;
}

/** Đọc truy vấn từ URL; giá trị sai bị bỏ qua (không ném lỗi). */
export function transactionQueryFromSearchParams(
  params: SearchParamsLike,
  fallbackTime: TimeFilter,
): TransactionListQueryData {
  const type = getParam(params, "type");
  const raw = {
    time: timeFilterFromSearchParams(params, fallbackTime),
    accountId: getParam(params, "account") || undefined,
    categoryId: getParam(params, "category") || undefined,
    type: type && (TRANSACTION_TYPES as readonly string[]).includes(type) ? type : undefined,
    q: getParam(params, "q") || undefined,
    page: getParam(params, "page") || undefined,
    pageSize: getParam(params, "size") || undefined,
  };
  const parsed = transactionListQuerySchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  // Bỏ riêng các trường sai, giữ phần còn lại.
  const bad = new Set(parsed.error.issues.map((i) => String(i.path[0])));
  const kept = Object.fromEntries(Object.entries(raw).filter(([k]) => !bad.has(k)));
  return transactionListQuerySchema.parse(kept);
}
