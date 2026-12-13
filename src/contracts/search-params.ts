/** Kiểu tham số URL chấp nhận được: `URLSearchParams` hoặc object `searchParams` (đã await) của Next. */
export type SearchParamsLike =
  URLSearchParams | Readonly<Record<string, string | readonly string[] | undefined>>;

/** Lấy giá trị đầu tiên của một khóa. */
export function getParam(params: SearchParamsLike, key: string): string | undefined {
  if (params instanceof URLSearchParams) return params.get(key) ?? undefined;
  const value = params[key];
  if (Array.isArray(value)) return value[0];
  return typeof value === "string" ? value : undefined;
}
