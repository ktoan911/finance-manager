/**
 * Trạng thái Báo cáo trên URL (wave3-spec §1.6): đơn vị/ngày neo (bộ lọc thời gian dùng chung),
 * mốc so sánh, thước đo, bộ lọc và sắp xếp. Giá trị sai bị bỏ qua, không ném lỗi.
 */
import {
  getParam,
  timeFilterToSearchParams,
  type SearchParamsLike,
  type TimeFilter,
} from "@/contracts";
import {
  REPORT_BREAKDOWNS,
  REPORT_MEASURES,
  type ReportBreakdown,
  type ReportMeasure,
  type ReportQueryInput,
} from "@/contracts/wave3";

export type CompareMode = "prev" | "avg";
export type SortBy = "name" | "count" | "average" | "total";
export const REPORT_GROUP_KEYS = [
  "fixed",
  "essential",
  "flexible",
  "one_off",
  "ungrouped",
] as const;
export type ReportGroupKey = (typeof REPORT_GROUP_KEYS)[number];

export interface ReportUrlState {
  time: TimeFilter;
  measure: ReportMeasure;
  compare: CompareMode;
  averageCount: number;
  breakdown: ReportBreakdown;
  sort: { by: SortBy; dir: "asc" | "desc" };
  accountId?: string;
  categoryId?: string;
  merchant?: string;
  group?: ReportGroupKey;
}

const SORTS: readonly SortBy[] = ["name", "count", "average", "total"];

export function readReportState(params: SearchParamsLike, time: TimeFilter): ReportUrlState {
  const measure = getParam(params, "measure");
  const by = getParam(params, "by");
  const sort = getParam(params, "sort");
  const dir = getParam(params, "dir");
  const avg = Number(getParam(params, "avg"));
  const group = getParam(params, "group");
  const merchant = getParam(params, "merchant")?.trim().slice(0, 100);
  return {
    time,
    measure: (REPORT_MEASURES as readonly string[]).includes(measure ?? "")
      ? (measure as ReportMeasure)
      : "my_cost",
    compare: getParam(params, "cmp") === "avg" ? "avg" : "prev",
    averageCount: Number.isInteger(avg) && avg >= 1 && avg <= 12 ? avg : 3,
    breakdown: (REPORT_BREAKDOWNS as readonly string[]).includes(by ?? "")
      ? (by as ReportBreakdown)
      : "category",
    sort: {
      by: (SORTS as readonly string[]).includes(sort ?? "") ? (sort as SortBy) : "total",
      dir: dir === "asc" ? "asc" : "desc",
    },
    accountId: getParam(params, "account") || undefined,
    categoryId: getParam(params, "category") || undefined,
    merchant: merchant || undefined,
    group: (REPORT_GROUP_KEYS as readonly string[]).includes(group ?? "")
      ? (group as ReportGroupKey)
      : undefined,
  };
}

export function toReportQuery(s: ReportUrlState): ReportQueryInput {
  return {
    time: s.time,
    measure: s.measure,
    averageCount: s.averageCount,
    breakdown: s.breakdown,
    sort: s.sort,
    ...(s.accountId ? { accountIds: [s.accountId] } : {}),
    ...(s.categoryId ? { categoryIds: [s.categoryId] } : {}),
    ...(s.merchant ? { merchant: s.merchant } : {}),
    ...(s.group ? { groups: [s.group] } : {}),
  };
}

/** URL Báo cáo với trạng thái đã đổi (`undefined` = xóa khóa). Bỏ giá trị mặc định cho gọn. */
export function reportHref(s: ReportUrlState, patch: Partial<ReportUrlState> = {}): string {
  const n = { ...s, ...patch };
  const p = timeFilterToSearchParams(n.time);
  if (n.measure !== "my_cost") p.set("measure", n.measure);
  if (n.compare !== "prev") p.set("cmp", n.compare);
  if (n.averageCount !== 3) p.set("avg", String(n.averageCount));
  if (n.breakdown !== "category") p.set("by", n.breakdown);
  if (n.sort.by !== "total") p.set("sort", n.sort.by);
  if (n.sort.dir !== "desc") p.set("dir", n.sort.dir);
  if (n.accountId) p.set("account", n.accountId);
  if (n.categoryId) p.set("category", n.categoryId);
  if (n.merchant) p.set("merchant", n.merchant);
  if (n.group) p.set("group", n.group);
  return `/bao-cao?${p.toString()}`;
}

/** Các cặp khóa/giá trị để giữ trạng thái trong form GET (trừ các khóa form tự gửi). */
export function hiddenFields(s: ReportUrlState, omit: readonly string[]): [string, string][] {
  const url = new URL(reportHref(s), "http://x");
  return [...url.searchParams.entries()].filter(([k]) => !omit.includes(k));
}
