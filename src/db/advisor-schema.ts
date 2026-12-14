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
import { check, index, integer, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import {
  ADVISOR_ACTION_KINDS,
  ADVISOR_REVIEW_STATUSES,
  ADVISOR_VARIANTS,
  PERIOD_PLAN_STATUSES,
} from "../contracts/advisor";
import type { LocalDate } from "../domain/dates/local-date";
import { CURRENCIES } from "../domain/money";
import { budgetPeriods, categories, goals } from "./schema";
import {
  boolCheck,
  createdAtColumn,
  enumCheck,
  idColumn,
  intRangeCheck,
  isIntegerCheck,
  jsonCheck,
  nonNegativeYenCheck,
  positiveYenCheck,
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
    /** Model AI đã dùng; NULL = văn bản theo luật. */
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

// ---------------------------------------------------------------------------
// D25b (migration 0016): cài đặt tự động, kế hoạch tháng, mục tiêu nạp quỹ, nhật ký "AI đã làm"
// ---------------------------------------------------------------------------

/** Một dòng (id = 1). Không có dòng = mặc định: tự động BẬT. */
export const advisorSettings = sqliteTable(
  "advisor_settings",
  {
    id: integer("id").primaryKey().default(1),
    autoEnabled: integer("auto_enabled", { mode: "boolean" }).notNull().default(true),
    /** JSON mảng id danh mục giữ chính sách `carry` khi tự động bật. */
    keepCarryCategoryIds: text("keep_carry_category_ids").notNull().default("[]"),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("advisor_settings_singleton_chk", sql`${t.id} = 1`),
    check("advisor_settings_auto_chk", boolCheck(t.autoEnabled)),
    check(
      "advisor_settings_keep_carry_chk",
      sql`json_valid(${t.keepCarryCategoryIds}) AND json_type(${t.keepCarryCategoryIds}) = 'array'`,
    ),
  ],
);
export type AdvisorSettingsRow = typeof advisorSettings.$inferSelect;

/** Câu trả lời "Tháng này có khoản nào cần dùng tiền không?" theo kỳ (UNIQUE bắt đầu kỳ). */
export const advisorPeriodPlans = sqliteTable(
  "advisor_period_plans",
  {
    id: idColumn(),
    periodStart: date("period_start").notNull().unique(),
    status: text("status", { enum: PERIOD_PLAN_STATUSES }).notNull().default("unanswered"),
    answeredAt: integer("answered_at"),
    /** Lần tự phân bổ gần nhất cho kỳ này. */
    autoAppliedAt: integer("auto_applied_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("advisor_period_plans_start_chk", realDateCheck(t.periodStart)),
    check("advisor_period_plans_status_chk", enumCheck(t.status, PERIOD_PLAN_STATUSES)),
    check("advisor_period_plans_answered_chk", isIntegerCheck(t.answeredAt)),
    check("advisor_period_plans_auto_chk", isIntegerCheck(t.autoAppliedAt)),
  ],
);
export type AdvisorPeriodPlanRow = typeof advisorPeriodPlans.$inferSelect;

/** Khoản đặc biệt của kỳ (tên, số tối đa, danh mục tùy chọn). */
export const advisorSpecialItems = sqliteTable(
  "advisor_special_items",
  {
    id: idColumn(),
    periodStart: date("period_start").notNull(),
    name: text("name").notNull(),
    maxAmount: integer("max_amount").notNull(),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "restrict" }),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("advisor_special_items_start_chk", realDateCheck(t.periodStart)),
    check("advisor_special_items_name_chk", textCheck(t.name, 60)),
    check("advisor_special_items_amount_chk", positiveYenCheck(t.maxAmount)),
    check("advisor_special_items_sort_chk", isIntegerCheck(t.sortOrder)),
    index("advisor_special_items_period_idx").on(t.periodStart),
  ],
);
export type AdvisorSpecialItemRow = typeof advisorSpecialItems.$inferSelect;

/**
 * Số tư vấn muốn nạp cho (kỳ, quỹ). Số đã nạp thật tính từ movement có khóa `advisor…` (sổ cái là
 * nguồn duy nhất); phần còn thiếu = "nạp khi có tiền".
 */
export const advisorGoalTargets = sqliteTable(
  "advisor_goal_targets",
  {
    id: idColumn(),
    periodId: text("period_id")
      .notNull()
      .references(() => budgetPeriods.id, { onDelete: "restrict" }),
    goalId: text("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "restrict" }),
    targetAmount: integer("target_amount").notNull(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("advisor_goal_targets_uq").on(t.periodId, t.goalId),
    check("advisor_goal_targets_amount_chk", nonNegativeYenCheck(t.targetAmount)),
  ],
);
export type AdvisorGoalTargetRow = typeof advisorGoalTargets.$inferSelect;

/**
 * Nhật ký "AI đã làm" (§4). `data` = JSON để hoàn tác: `{ movementIds, allocations: [{ periodId,
 * categoryId, before, after }], goalTargets: [{ periodId, goalId, before, after }] }`.
 * `money_epoch` lúc ghi (không sao lưu): lệch ⇒ không hoàn tác được.
 */
export const advisorActions = sqliteTable(
  "advisor_actions",
  {
    id: idColumn(),
    kind: text("kind", { enum: ADVISOR_ACTION_KINDS }).notNull(),
    periodId: text("period_id").references(() => budgetPeriods.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    reason: text("reason").notNull(),
    amount: integer("amount").notNull(),
    data: text("data").notNull(),
    /** Giao dịch gây ra việc (tự bù), nếu có. */
    sourceRef: text("source_ref"),
    moneyEpoch: integer("money_epoch").notNull().default(0),
    undoneAt: integer("undone_at"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check("advisor_actions_kind_chk", enumCheck(t.kind, ADVISOR_ACTION_KINDS)),
    check("advisor_actions_title_chk", textCheck(t.title, 300)),
    check("advisor_actions_reason_chk", sql`length(${t.reason}) <= 500`),
    check("advisor_actions_amount_chk", nonNegativeYenCheck(t.amount)),
    check("advisor_actions_data_chk", jsonCheck(t.data)),
    check("advisor_actions_epoch_chk", intRangeCheck(t.moneyEpoch, 0, 1_000_000_000)),
    check("advisor_actions_undone_chk", isIntegerCheck(t.undoneAt)),
    index("advisor_actions_created_idx").on(t.createdAt),
  ],
);
export type AdvisorActionRow = typeof advisorActions.$inferSelect;

/** Bảng của tư vấn (D25, D25b), cho test schema/sao lưu. */
export const ADVISOR_TABLE_NAMES = [
  "advisor_reviews",
  "advisor_applications",
  "advisor_settings",
  "advisor_period_plans",
  "advisor_special_items",
  "advisor_goal_targets",
  "advisor_actions",
] as const;
