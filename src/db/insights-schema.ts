/**
 * D36: nhận xét định kỳ của AI (ngày / tuần / tháng / năm). Mỗi (loại, ngày bắt đầu kỳ) một bản
 * (UNIQUE) nên cron chạy lại hay bù khi mở trang không sinh trùng. Dữ liệu suy ra (tạo lại được),
 * không nằm trong sao lưu.
 */
import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import type { LocalDate } from "../domain/dates/local-date";
import { createdAtColumn, enumCheck, idColumn, jsonCheck, realDateCheck } from "./sql-checks";

export const INSIGHT_KINDS = ["day", "week", "month", "year"] as const;
export const INSIGHT_SOURCES = ["ai", "rules"] as const;

const date = (name: string) => text(name).$type<LocalDate>();

export const insightReports = sqliteTable(
  "insight_reports",
  {
    id: idColumn(),
    kind: text("kind", { enum: INSIGHT_KINDS }).notNull(),
    periodStart: date("period_start").notNull(),
    periodEndExclusive: date("period_end_exclusive").notNull(),
    /** Số liệu tất định đã gửi cho AI (JSON). */
    stats: text("stats").notNull(),
    /** `{ headline, observations[], suggestions[] }` (JSON). */
    analysis: text("analysis").notNull(),
    source: text("source", { enum: INSIGHT_SOURCES }).notNull(),
    readAt: integer("read_at"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check("insight_reports_kind", enumCheck(t.kind, INSIGHT_KINDS)),
    check("insight_reports_source", enumCheck(t.source, INSIGHT_SOURCES)),
    check("insight_reports_start", realDateCheck(t.periodStart)),
    check("insight_reports_end", realDateCheck(t.periodEndExclusive)),
    check("insight_reports_range", sql`${t.periodEndExclusive} > ${t.periodStart}`),
    check("insight_reports_stats", jsonCheck(t.stats)),
    check("insight_reports_analysis", jsonCheck(t.analysis)),
    unique("insight_reports_kind_start_uq").on(t.kind, t.periodStart),
    index("insight_reports_created_idx").on(t.createdAt),
  ],
);

export type InsightReportRow = typeof insightReports.$inferSelect;
