/**
 * Schema tư vấn (D25): đánh giá tháng đã lưu và lịch sử áp dụng phương án. Chỉ THÊM bảng.
 * Quy ước như `planning-schema.ts`: ngày TEXT `YYYY-MM-DD` (Tokyo), timestamp ms epoch, id TEXT.
 *
 * - `advisor_reviews`: một đánh giá cho mỗi kỳ (UNIQUE `period_start`). `result` là kết quả bộ
 *   tính (JSON, số nguyên theo `currency`), `narrative` là diễn giải có cấu trúc (AI hoặc theo luật).
 *   `money_epoch` = `settings.money_epoch` lúc tính; lệch (đổi đơn vị, khôi phục) ⇒ tính lại khi
 *   `ensureMonthlyReview`. Cột này không vào bản sao lưu (giống `settings.money_epoch`).
 * - `advisor_applications`: mỗi lần áp dụng phương án (UNIQUE `idempotency_key`), trỏ kỳ đích.
 */
import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { ADVISOR_REVIEW_STATUSES, ADVISOR_VARIANTS } from "../contracts/advisor";
import type { LocalDate } from "../domain/dates/local-date";
import { CURRENCIES } from "../domain/money";
import { budgetPeriods } from "./schema";
import {
  createdAtColumn,
  enumCheck,
  idColumn,
  intRangeCheck,
  isIntegerCheck,
  jsonCheck,
  realDateCheck,
  textCheck,
  updatedAtColumn,
} from "./sql-checks";

const date = (name: string) => text(name).$type<LocalDate>();

export const advisorReviews = sqliteTable(
  "advisor_reviews",
  {
    id: idColumn(),
    /** Kỳ được đánh giá `[period_start, period_end_exclusive)`. Kỳ có thể chưa có bản ghi `budget_periods`. */
    periodStart: date("period_start").notNull().unique(),
    periodEndExclusive: date("period_end_exclusive").notNull(),
    /** Ngày neo lúc tính (hôm nay khi tạo/đánh giá lại). */
    generatedOn: date("generated_on").notNull(),
    currency: text("currency", { enum: CURRENCIES }).notNull(),
    moneyEpoch: integer("money_epoch").notNull().default(0),
    result: text("result").notNull(),
    narrative: text("narrative").notNull(),
    /** Model Groq đã dùng; NULL = văn bản theo luật. */
    model: text("model"),
    status: text("status", { enum: ADVISOR_REVIEW_STATUSES }).notNull().default("pending"),
    appliedVariant: text("applied_variant", { enum: ADVISOR_VARIANTS }),
    appliedAt: integer("applied_at"),
    /** Lần "Đánh giá lại" gần nhất (giới hạn tần suất). */
    regeneratedAt: integer("regenerated_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("advisor_reviews_start_chk", realDateCheck(t.periodStart)),
    check("advisor_reviews_end_chk", realDateCheck(t.periodEndExclusive)),
    check("advisor_reviews_range_chk", sql`${t.periodEndExclusive} > ${t.periodStart}`),
    check("advisor_reviews_generated_chk", realDateCheck(t.generatedOn)),
    check("advisor_reviews_currency_chk", enumCheck(t.currency, CURRENCIES)),
    check("advisor_reviews_epoch_chk", intRangeCheck(t.moneyEpoch, 0, 1_000_000_000)),
    check("advisor_reviews_result_chk", jsonCheck(t.result)),
    check("advisor_reviews_narrative_chk", jsonCheck(t.narrative)),
    check("advisor_reviews_model_chk", textCheck(t.model, 100)),
    check("advisor_reviews_status_chk", enumCheck(t.status, ADVISOR_REVIEW_STATUSES)),
    check("advisor_reviews_variant_chk", enumCheck(t.appliedVariant, ADVISOR_VARIANTS)),
    check("advisor_reviews_applied_at_chk", isIntegerCheck(t.appliedAt)),
    check("advisor_reviews_regenerated_at_chk", isIntegerCheck(t.regeneratedAt)),
  ],
);
export type AdvisorReviewRow = typeof advisorReviews.$inferSelect;

export const advisorApplications = sqliteTable(
  "advisor_applications",
  {
    id: idColumn(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    periodId: text("period_id")
      .notNull()
      .references(() => budgetPeriods.id, { onDelete: "restrict" }),
    reviewId: text("review_id").references(() => advisorReviews.id, { onDelete: "set null" }),
    variant: text("variant", { enum: ADVISOR_VARIANTS }).notNull(),
    planHash: text("plan_hash").notNull(),
    /** Kết quả trả cho client (JSON `ApplyAllocationPlanResult` không gồm `href`), để gửi lại trả bản gốc. */
    result: text("result").notNull(),
    appliedAt: integer("applied_at").notNull(),
  },
  (t) => [
    check("advisor_applications_variant_chk", enumCheck(t.variant, ADVISOR_VARIANTS)),
    check("advisor_applications_hash_chk", textCheck(t.planHash, 128)),
    check("advisor_applications_result_chk", jsonCheck(t.result)),
    check("advisor_applications_applied_at_chk", isIntegerCheck(t.appliedAt)),
    index("advisor_applications_period_idx").on(t.periodId),
    index("advisor_applications_review_idx").on(t.reviewId),
  ],
);
export type AdvisorApplicationRow = typeof advisorApplications.$inferSelect;

/** Bảng của tư vấn (D25), cho test schema/sao lưu. */
export const ADVISOR_TABLE_NAMES = ["advisor_reviews", "advisor_applications"] as const;
