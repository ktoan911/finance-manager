/**
 * D36: nhận xét định kỳ của AI (trang Thông báo).
 *
 * - Cron Vercel 21:00 Tokyo (`/api/cron/insights`, có `CRON_SECRET`) tổng hợp kỳ đến hạn: ngày (mọi
 *   ngày), tuần (Chủ nhật), tháng (ngày cuối tháng), năm (31/12). Lỡ lần nào thì mở trang Thông báo
 *   tự tạo bù kỳ mới nhất của mỗi loại.
 * - Số liệu do server tính tất định (`stats`), AI chỉ phân tích và đề xuất; AI lỗi thì dùng nhận xét
 *   theo luật (`source = "rules"`).
 *
 * Query: `getInsights({ kind? })`, `getUnreadInsightCount()`.
 * Action: `catchUpInsights()`, `generateInsightNow({ kind })`, `markInsightsRead({ ids })`.
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import { idSchema } from "./primitives";

export const INSIGHT_KINDS = ["day", "week", "month", "year"] as const;
export type InsightKindKey = (typeof INSIGHT_KINDS)[number];
export const INSIGHT_KIND_LABELS: Record<InsightKindKey, string> = {
  day: "Ngày",
  week: "Tuần",
  month: "Tháng",
  year: "Năm",
};

export const getInsightsQuerySchema = z.object({ kind: z.enum(INSIGHT_KINDS).optional() });
export const generateInsightNowInputSchema = z.object({ kind: z.enum(INSIGHT_KINDS) });
export type GenerateInsightNowInput = z.input<typeof generateInsightNowInputSchema>;
export const markInsightsReadInputSchema = z.object({ ids: z.array(idSchema).max(100) });
export type MarkInsightsReadInput = z.input<typeof markInsightsReadInputSchema>;

export interface InsightCategoryStat {
  name: string;
  amount: Yen;
  sharePct: number;
  previous: Yen;
}

export interface InsightStats {
  kind: InsightKindKey;
  title: string;
  start: LocalDate;
  endExclusive: LocalDate;
  /** Ngày tính số liệu (hôm tạo); trước ngày cuối kỳ = bản tạm tính. */
  asOf: LocalDate;
  currency: "JPY" | "VND";
  income: Yen;
  spent: Yen;
  net: Yen;
  transactionCount: number;
  spendDays: number;
  perDay: Yen;
  previous: { title: string; income: Yen; spent: Yen };
  categories: InsightCategoryStat[];
  topExpenses: { date: LocalDate; label: string; category: string; amount: Yen }[];
  budget: {
    periodStart: LocalDate;
    periodEndExclusive: LocalDate;
    limit: Yen;
    spent: Yen;
    remaining: Yen;
    daysLeft: number;
    overspent: { name: string; over: Yen }[];
  } | null;
  savings: { freeSavings: Yen; inBooks: Yen; lentOut: Yen };
  upcoming: { date: LocalDate; label: string; amount: Yen; direction: "in" | "out" }[];
}

export interface InsightAnalysis {
  headline: string;
  observations: string[];
  suggestions: string[];
}

export interface InsightReportVM {
  id: string;
  kind: InsightKindKey;
  title: string;
  start: LocalDate;
  endExclusive: LocalDate;
  analysis: InsightAnalysis;
  stats: InsightStats;
  source: "ai" | "rules";
  read: boolean;
  createdAt: number;
}

export interface InsightsVM {
  reports: InsightReportVM[];
  unread: number;
  /** Có thể tạo bù: kỳ mới nhất đã đến hạn của các loại chưa có bản. */
  missing: InsightKindKey[];
}
