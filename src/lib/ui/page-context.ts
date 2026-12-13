import "server-only";
import { cache } from "react";
import {
  defaultTimeFilter,
  resolveTimeFilter,
  timeFilterFromSearchParams,
  type SearchParamsLike,
  type TimeFilter,
} from "@/contracts";
import type { DateRange, LocalDate, PeriodKind } from "@/domain/dates";
import { getAppStatus, getSettings } from "@/server/queries/settings";

/** Ngữ cảnh dùng chung cho các trang có bộ lọc thời gian (một lần mỗi request). */
export const getPageContext = cache(async () => {
  const [status, settings] = await Promise.all([getAppStatus(), getSettings()]);
  const { payDay, budgetMode } = settings.settings;
  const defaultKind: PeriodKind = budgetMode === "calendar_month" ? "month" : "payPeriod";
  return { today: status.today, payDay, budgetMode, defaultKind, settings };
});

export interface ResolvedFilter {
  filter: TimeFilter;
  range: DateRange;
}

/** Đọc bộ lọc từ URL, mặc định theo chế độ ngân sách (D4a), chuẩn hóa anchor. */
export function resolvePageFilter(
  params: SearchParamsLike,
  ctx: { today: LocalDate; payDay: number; budgetMode: "pay_period" | "calendar_month" },
  allowed?: readonly PeriodKind[],
): ResolvedFilter {
  const fallback = defaultTimeFilter(ctx.today, ctx.budgetMode);
  let filter = timeFilterFromSearchParams(params, fallback);
  if (allowed && filter.kind !== "custom" && !allowed.includes(filter.kind)) filter = fallback;
  if (allowed && filter.kind === "custom") filter = fallback;
  // FE-6 (D4c): không chuẩn hóa anchor theo `settings.payDay`; backend tự đặt kỳ đã lưu chứa anchor.
  // `range` chỉ là giá trị dự phòng cho hiển thị khi VM chưa trả khoảng.
  return { filter, range: resolveTimeFilter(filter, { payDay: ctx.payDay }) };
}

/** Next 16: `searchParams` là Promise; chuyển sang object thuần. */
export type PageSearchParams = Promise<Record<string, string | string[] | undefined>>;
