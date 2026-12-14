/**
 * Báo cáo so sánh (Đợt 3 §1). Hai thước đo:
 * - `wallet` ("Biến động trong ví"): luồng tiền thực tế trên tài khoản thanh khoản (D7), theo ngày
 *   giao dịch; mua thẻ phản ánh khi trả thẻ.
 * - `my_cost` ("Phần tôi thực sự chịu"): chi phí thuộc chủ sở hữu theo ngày mua gốc, sau hoàn tiền
 *   và chia tiền (D13.4).
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import { SPENDING_GROUPS, type SpendingGroup } from "../enums";
import { idSchema } from "../primitives";
import { timeFilterSchema, type TimeFilter } from "../time-filter";
import type { DateRangeVM } from "../view-models/common";

export const REPORT_MEASURES = ["wallet", "my_cost"] as const;
export type ReportMeasure = (typeof REPORT_MEASURES)[number];

export const REPORT_BREAKDOWNS = ["category", "merchant", "group"] as const;
export type ReportBreakdown = (typeof REPORT_BREAKDOWNS)[number];

export const reportQuerySchema = z.object({
  /** Bỏ trống = mặc định theo budgetMode (D4a). */
  time: timeFilterSchema.optional(),
  measure: z.enum(REPORT_MEASURES).default("my_cost"),
  /** Số kỳ đã hoàn tất làm trung bình (1–12, mặc định 3). */
  averageCount: z.coerce.number().int().min(1).max(12).default(3),
  accountIds: z.array(idSchema).max(50).optional(),
  categoryIds: z.array(idSchema).max(200).optional(),
  merchant: z.string().trim().max(100).optional(),
  groups: z
    .array(z.enum([...SPENDING_GROUPS, "ungrouped"]))
    .max(5)
    .optional(),
  breakdown: z.enum(REPORT_BREAKDOWNS).default("category"),
  sort: z
    .object({
      by: z.enum(["name", "count", "average", "total"]),
      dir: z.enum(["asc", "desc"]),
    })
    .default({ by: "total", dir: "desc" }),
});
export type ReportQueryInput = z.input<typeof reportQuerySchema>;
export type ReportQueryData = z.output<typeof reportQuerySchema>;

export interface ReportComparisonVM {
  current: Yen;
  /** "Kỳ trước cùng mốc". */
  previousSamePoint: Yen;
  previousRange: DateRangeVM;
  /** "Trung bình các kỳ đã hoàn tất" (đã làm tròn đến yên; tính trước khi làm tròn). */
  average: Yen | null;
  averagePeriods: DateRangeVM[];
  excludedPeriods: { range: DateRangeVM; reason: string }[];
  /** Kỳ đang dở so với trung bình trọn kỳ. */
  partialPeriod: { daysElapsed: number; daysTotal: number } | null;
  /**
   * #31 (D28): đối chiếu với "Đã chi" ở Tổng quan/Giao dịch (Σ chi − Σ hoàn theo ngày giao dịch, cùng bộ
   * lọc và cùng khoảng `current`). Chỉ có với `my_cost` khi hai số khác nhau; `difference` = `spending` −
   * `current` (phần người khác chịu, hoàn tiền tính theo ngày mua gốc). `null`/vắng = trùng hoặc `wallet`.
   */
  spendingGap?: { spending: Yen; difference: Yen } | null;
}

export interface ReportRowVM {
  /** Id danh mục, tên cửa hàng chuẩn hóa, hoặc nhóm. */
  key: string;
  label: string;
  /** Số giao dịch mua khác nhau có ít nhất một dòng thuộc hàng. */
  count: number;
  total: Yen;
  /** total / count; null khi count = 0 (UI "—"). */
  averagePerPurchase: Yen | null;
  comparison: { previousSamePoint: Yen; average: Yen | null };
  /**
   * Id giao dịch gốc để mở "Xem giao dịch gốc": giao dịch chi, giao dịch hoàn tiền, và giao dịch gốc của các khoản hoàn
   * đã liên kết. Mỗi danh sách tối đa `REPORT_ROW_ID_LIMIT` phần tử (`idsTruncated` = có bị cắt).
   */
  transactionIds: string[];
  refundTransactionIds: string[];
  linkedOriginalIds: string[];
  idsTruncated: boolean;
}

/** Khóa hàng "Trả thẻ tín dụng" trong bảng của thước đo ví (không phải giao dịch mua). */
export const REPORT_CARD_PAYMENT_KEY = "__card_payment__";

/** Giới hạn số id giao dịch gắn kèm mỗi hàng. */
export const REPORT_ROW_ID_LIMIT = 200;

export interface ComparisonReportVM {
  query: ReportQueryData & { time: TimeFilter };
  range: DateRangeVM;
  measure: ReportMeasure;
  totals: ReportComparisonVM;
  /** Chỉ với `wallet`. */
  wallet: { inflow: Yen; outflow: Yen; net: Yen } | null;
  byGroup: { group: SpendingGroup | "ungrouped" | "card_payment"; total: Yen }[];
  rows: ReportRowVM[];
  /** Tổng số giao dịch mua khác nhau (đếm riêng, không cộng từ các hàng). */
  purchaseCount: number;
  series: { range: DateRangeVM; total: Yen; isPartial: boolean }[];
  /**
   * Ngày có dữ liệu sớm nhất trong phạm vi tài khoản đang xem (`null` = chưa có dữ liệu). UI dùng để phân biệt
   * kỳ thiếu dữ liệu ("—", "Chưa có dữ liệu…") với kỳ đủ phạm vi mà tổng thực sự bằng ¥0 (UI3-4).
   */
  dataStart?: LocalDate | null;
  generatedFor: LocalDate;
}
