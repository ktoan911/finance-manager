/**
 * Bộ lọc thời gian dùng chung giữa các màn (spec §5): Kỳ lương / Tháng / Quý / Năm / Tuần / Tùy chọn.
 * URL: `?range=payPeriod&anchor=2026-12-13` hoặc `?range=custom&from=2026-12-01&to=2026-12-31`
 * (`to` là ngày cuối, tính cả ngày đó; trong code luôn đổi sang `endExclusive`).
 */
import { z } from "zod";
import {
  addDays,
  diffDays,
  formatRangeVi,
  isBusinessDate,
  parseLocalDate,
  periodContaining,
  PERIOD_KINDS,
  rangeLastDay,
  shiftPeriod,
  type DateRange,
  type LocalDate,
  type PeriodContext,
  type PeriodKind,
} from "@/domain/dates";
import type { BudgetMode } from "./enums";
import { localDateSchema, rangeEdgeDateSchema } from "./primitives";
import { getParam, type SearchParamsLike } from "./search-params";
import type { DateRangeVM } from "./view-models/common";

export const TIME_FILTER_KINDS = [...PERIOD_KINDS, "custom"] as const;
export type TimeFilterKind = (typeof TIME_FILTER_KINDS)[number];

export const TIME_FILTER_LABELS: Record<TimeFilterKind, string> = {
  payPeriod: "Kỳ lương",
  month: "Tháng",
  quarter: "Quý",
  year: "Năm",
  week: "Tuần",
  custom: "Tùy chọn",
};

/** Khoảng tùy chọn dài tối đa (ngày). */
export const MAX_CUSTOM_RANGE_DAYS = 3_660;

export type TimeFilter =
  | {
      kind: PeriodKind;
      /** Một ngày bất kỳ trong kỳ; bản chuẩn hóa dùng ngày bắt đầu kỳ. */
      anchor: LocalDate;
    }
  | { kind: "custom"; start: LocalDate; endExclusive: LocalDate };

export const timeFilterSchema = z.union([
  z.object({ kind: z.enum(PERIOD_KINDS), anchor: localDateSchema }),
  z
    .object({
      kind: z.literal("custom"),
      start: localDateSchema,
      endExclusive: rangeEdgeDateSchema,
    })
    .refine((v) => v.endExclusive > v.start, {
      message: "Ngày kết thúc phải sau ngày bắt đầu",
      path: ["endExclusive"],
    })
    .refine((v) => diffDays(v.start, v.endExclusive) <= MAX_CUSTOM_RANGE_DAYS, {
      message: "Khoảng thời gian quá dài",
      path: ["endExclusive"],
    }),
]);

/** Bộ lọc mặc định: kỳ hiện tại theo chế độ ngân sách. */
export function defaultTimeFilter(today: LocalDate, budgetMode: BudgetMode): TimeFilter {
  return { kind: budgetMode === "calendar_month" ? "month" : "payPeriod", anchor: today };
}

/** Khoảng nửa mở của bộ lọc. */
export function resolveTimeFilter(filter: TimeFilter, ctx: PeriodContext): DateRange {
  if (filter.kind === "custom") return { start: filter.start, endExclusive: filter.endExclusive };
  return periodContaining(filter.kind, filter.anchor, ctx);
}

/** Chuẩn hóa: anchor = ngày bắt đầu kỳ (URL ổn định, dễ so sánh). */
export function normalizeTimeFilter(filter: TimeFilter, ctx: PeriodContext): TimeFilter {
  if (filter.kind === "custom") return filter;
  return { kind: filter.kind, anchor: resolveTimeFilter(filter, ctx).start };
}

/** Dịch sang kỳ trước/sau (`steps` âm = về trước). Tùy chọn: dịch đúng bằng độ dài khoảng. */
export function shiftTimeFilter(filter: TimeFilter, steps: number, ctx: PeriodContext): TimeFilter {
  if (filter.kind === "custom") {
    const length = diffDays(filter.start, filter.endExclusive);
    return {
      kind: "custom",
      start: addDays(filter.start, length * steps),
      endExclusive: addDays(filter.endExclusive, length * steps),
    };
  }
  const range = resolveTimeFilter(filter, ctx);
  return { kind: filter.kind, anchor: shiftPeriod(filter.kind, range, steps, ctx).start };
}

/** Dựng `DateRangeVM` (kèm nhãn "25/11–24/12"; có năm khi khác `referenceYear`). */
export function toDateRangeVM(range: DateRange, referenceYear?: number): DateRangeVM {
  return {
    start: range.start,
    endExclusive: range.endExclusive,
    lastDay: rangeLastDay(range),
    label: formatRangeVi(range, referenceYear === undefined ? {} : { referenceYear }),
  };
}

export function yearOf(date: LocalDate): number {
  return parseLocalDate(date).year;
}

// ---------------------------------------------------------------------------
// URL
// ---------------------------------------------------------------------------

export const TIME_FILTER_PARAM_KEYS = ["range", "anchor", "from", "to"] as const;

/** Ghi bộ lọc vào URLSearchParams (giữ nguyên các khóa khác). */
export function timeFilterToSearchParams(
  filter: TimeFilter,
  into: URLSearchParams = new URLSearchParams(),
): URLSearchParams {
  for (const key of TIME_FILTER_PARAM_KEYS) into.delete(key);
  into.set("range", filter.kind);
  if (filter.kind === "custom") {
    into.set("from", filter.start);
    into.set("to", addDays(filter.endExclusive, -1));
  } else {
    into.set("anchor", filter.anchor);
  }
  return into;
}

/**
 * Đọc bộ lọc từ URL. `range` thiếu/sai → `fallback`. Thiếu hoặc sai `anchor` → dùng anchor của
 * `fallback` (thường là hôm nay). Khoảng tùy chọn sai → `fallback`.
 */
/**
 * D46: lý do tham số khoảng thời gian trên URL không hợp lệ (null = hợp lệ hoặc không có). Trang
 * vẫn rơi về mặc định; riêng xuất CSV báo lỗi để tệp tải về không lặng lẽ khác khoảng đã chọn.
 */
export function timeFilterParamError(params: SearchParamsLike): string | null {
  const kind = getParam(params, "range");
  if (!kind) return null;
  if (!(TIME_FILTER_KINDS as readonly string[]).includes(kind))
    return "Khoảng thời gian không hợp lệ.";
  if (kind === "custom") {
    const from = getParam(params, "from");
    const to = getParam(params, "to");
    if (!isBusinessDate(from) || !isBusinessDate(to))
      return "Ngày bắt đầu hoặc kết thúc không hợp lệ.";
    if (to < from) return "Ngày kết thúc phải sau ngày bắt đầu.";
    return null;
  }
  const anchor = getParam(params, "anchor");
  if (anchor && !isBusinessDate(anchor)) return "Ngày mốc không hợp lệ.";
  return null;
}

export function timeFilterFromSearchParams(
  params: SearchParamsLike,
  fallback: TimeFilter,
): TimeFilter {
  const kind = getParam(params, "range");
  if (!kind || !(TIME_FILTER_KINDS as readonly string[]).includes(kind)) return fallback;

  if (kind === "custom") {
    const from = getParam(params, "from");
    const to = getParam(params, "to");
    if (!isBusinessDate(from) || !isBusinessDate(to) || to < from) return fallback;
    const parsed = timeFilterSchema.safeParse({
      kind: "custom",
      start: from,
      endExclusive: addDays(to, 1),
    });
    return parsed.success ? parsed.data : fallback;
  }

  const anchorParam = getParam(params, "anchor");
  const fallbackAnchor = fallback.kind === "custom" ? fallback.start : fallback.anchor;
  // Ngày ngoài khoảng năm nghiệp vụ (2000–2100) → dùng anchor mặc định (FND-1), không ném lỗi.
  const anchor = isBusinessDate(anchorParam) ? anchorParam : fallbackAnchor;
  return { kind: kind as PeriodKind, anchor };
}
