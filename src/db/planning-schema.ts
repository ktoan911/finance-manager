/**
 * Schema Đợt 2 (lập kế hoạch). Xem `docs/wave23-data-model.md` cho lý do thiết kế.
 *
 * Chỉ THÊM bảng; không sửa bảng Đợt 1 (`schema.ts`). Thay đổi cần gộp vào bảng Đợt 1
 * (ví dụ `budget_movements.from_goal_id`) nằm ở `docs/wave23-schema-changes.md`.
 * Quy ước như `schema.ts`: tiền INTEGER yên, ngày TEXT `YYYY-MM-DD` (Tokyo), khoảng nửa mở,
 * timestamp ms epoch, id TEXT. CHECK dùng `sql-checks.ts` (typeof integer, ngày có thật).
 */
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import { PLANNED_DIRECTIONS } from "../contracts/enums";
import {
  BUDGET_METHODS,
  CARD_PAYMENT_MONTHS,
  CARD_STATEMENT_STATUSES,
  INCOME_BASIS_SOURCES,
  KAKEIBO_NOTE_STATUSES,
  MATCH_EVENT_ACTIONS,
  RECURRENCE_EXCEPTION_ACTIONS,
  RECURRENCE_FREQUENCIES,
  RECURRING_KINDS,
  TEMPLATE_ITEM_TARGETS,
} from "../contracts/wave2/enums";
import type { LocalDate } from "../domain/dates/local-date";
import {
  accounts,
  budgetMovements,
  budgetPeriods,
  categories,
  goals,
  plannedItems,
  transactions,
} from "./schema";
import {
  boolCheck,
  createdAtColumn,
  enumCheck,
  idColumn,
  intRangeCheck,
  isIntegerCheck,
  nonNegativeYenCheck,
  positiveYenCheck,
  realDateCheck,
  textCheck,
  updatedAtColumn,
  yenCheck,
} from "./sql-checks";

const date = (name: string) => text(name).$type<LocalDate>();

// ---------------------------------------------------------------------------
// Lịch định kỳ: hóa đơn, lương thực nhận (D13.2)
// ---------------------------------------------------------------------------

/**
 * Luật lặp. Sinh `planned_items` qua `recurring_occurrences` (khóa (rule, ngày gốc) UNIQUE).
 * "Sửa cả chuỗi từ một mốc" = kết thúc luật cũ (`end_date` = mốc − 1) và tạo luật mới có
 * `supersedes_rule_id` trỏ về luật cũ, `start_date` = mốc. Lần đã khớp/đã qua giữ nguyên.
 */
export const recurringRules = sqliteTable(
  "recurring_rules",
  {
    id: idColumn(),
    kind: text("kind", { enum: RECURRING_KINDS }).notNull(),
    /** Suy ra từ `kind` nhưng lưu để CHECK và để sinh planned_items không cần ánh xạ. */
    direction: text("direction", { enum: PLANNED_DIRECTIONS }).notNull(),
    name: text("name").notNull(),
    amount: integer("amount").notNull(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "restrict" }),
    frequency: text("frequency", { enum: RECURRENCE_FREQUENCIES }).notNull(),
    /** Mỗi K tuần (1–52) / tháng (1–120); yearly và payday luôn 1. */
    interval: integer("interval").notNull().default(1),
    /** monthly/yearly: ngày 1–31 (29–31 dời về cuối tháng ngắn). */
    dayOfMonth: integer("day_of_month"),
    /** yearly: tháng 1–12. */
    monthOfYear: integer("month_of_year"),
    /** weekly: thứ ISO 1 = thứ Hai … 7 = Chủ nhật. */
    weekday: integer("weekday"),
    startDate: date("start_date").notNull(),
    /** Ngày kết thúc BAO GỒM (như `RecurrenceRule.endDate` của domain); NULL = không kết thúc. */
    endDate: date("end_date"),
    /**
     * D54: khoản chi tự ghi thành giao dịch vào sáng ngày đến hạn, cho các lần từ ngày này trở đi;
     * NULL = không tự ghi.
     */
    autoRecordSince: date("auto_record_since"),
    /** Chỉ khoản thu: mỗi lần sinh ra được đánh dấu "Đã xác nhận" sẵn (D7). */
    autoConfirm: integer("auto_confirm", { mode: "boolean" }).notNull().default(false),
    note: text("note"),
    /** Luật này thay luật cũ từ `start_date` (tách chuỗi). */
    supersedesRuleId: text("supersedes_rule_id").references(
      (): AnySQLiteColumn => recurringRules.id,
      { onDelete: "restrict" },
    ),
    idempotencyKey: text("idempotency_key").unique(),
    archivedAt: integer("archived_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("recurring_rules_kind", enumCheck(t.kind, RECURRING_KINDS)),
    check("recurring_rules_direction", enumCheck(t.direction, PLANNED_DIRECTIONS)),
    check(
      "recurring_rules_kind_direction",
      sql`(${t.kind} IN ('bill', 'other_expense') AND ${t.direction} = 'out')
        OR (${t.kind} IN ('salary', 'other_income') AND ${t.direction} = 'in')`,
    ),
    check("recurring_rules_name", textCheck(t.name, 80)),
    check("recurring_rules_amount", positiveYenCheck(t.amount)),
    check("recurring_rules_frequency", enumCheck(t.frequency, RECURRENCE_FREQUENCIES)),
    check("recurring_rules_interval", intRangeCheck(t.interval, 1, 120)),
    check(
      "recurring_rules_interval_by_frequency",
      sql`(${t.frequency} = 'weekly' AND ${t.interval} <= 52) OR ${t.frequency} = 'monthly' OR ${t.interval} = 1`,
    ),
    check("recurring_rules_day_of_month", intRangeCheck(t.dayOfMonth, 1, 31)),
    check("recurring_rules_month_of_year", intRangeCheck(t.monthOfYear, 1, 12)),
    check("recurring_rules_weekday", intRangeCheck(t.weekday, 1, 7)),
    check(
      "recurring_rules_shape",
      sql`(${t.frequency} = 'weekly' AND ${t.weekday} IS NOT NULL AND ${t.dayOfMonth} IS NULL AND ${t.monthOfYear} IS NULL)
        OR (${t.frequency} = 'monthly' AND ${t.dayOfMonth} IS NOT NULL AND ${t.weekday} IS NULL AND ${t.monthOfYear} IS NULL)
        OR (${t.frequency} = 'yearly' AND ${t.dayOfMonth} IS NOT NULL AND ${t.monthOfYear} IS NOT NULL AND ${t.weekday} IS NULL)
        OR (${t.frequency} = 'payday' AND ${t.dayOfMonth} IS NULL AND ${t.monthOfYear} IS NULL AND ${t.weekday} IS NULL AND ${t.interval} = 1)`,
    ),
    check("recurring_rules_start_date", realDateCheck(t.startDate)),
    check("recurring_rules_end_date", realDateCheck(t.endDate)),
    check(
      "recurring_rules_end_after_start",
      sql`${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate}`,
    ),
    check(
      "recurring_rules_auto_confirm",
      sql`${boolCheck(t.autoConfirm)} AND (${t.direction} = 'in' OR ${t.autoConfirm} = 0)`,
    ),
    check(
      "recurring_rules_not_self",
      sql`${t.supersedesRuleId} IS NULL OR ${t.supersedesRuleId} <> ${t.id}`,
    ),
    index("recurring_rules_account_idx").on(t.accountId),
  ],
);

/** Khoảng tạm dừng `[start, end_exclusive)` (= `RecurrencePause`); NULL = dừng tới khi "Tiếp tục lịch". */
export const recurringRulePauses = sqliteTable(
  "recurring_rule_pauses",
  {
    id: idColumn(),
    ruleId: text("rule_id")
      .notNull()
      .references(() => recurringRules.id, { onDelete: "cascade" }),
    start: date("start").notNull(),
    endExclusive: date("end_exclusive"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("recurring_rule_pauses_start", realDateCheck(t.start)),
    check("recurring_rule_pauses_end", realDateCheck(t.endExclusive)),
    check(
      "recurring_rule_pauses_order",
      sql`${t.endExclusive} IS NULL OR ${t.endExclusive} > ${t.start}`,
    ),
    unique("recurring_rule_pauses_rule_start").on(t.ruleId, t.start),
  ],
);

/**
 * Ngoại lệ một lần (= `RecurrenceException`), định danh bằng (luật, ngày gốc). `modify` lưu giá trị thay thế
 * (NULL = giữ theo luật). Xóa ngoại lệ = "Dùng lại lịch gốc".
 */
export const recurrenceExceptions = sqliteTable(
  "recurrence_exceptions",
  {
    id: idColumn(),
    ruleId: text("rule_id")
      .notNull()
      .references(() => recurringRules.id, { onDelete: "cascade" }),
    occurrenceDate: date("occurrence_date").notNull(),
    action: text("action", { enum: RECURRENCE_EXCEPTION_ACTIONS }).notNull(),
    overrideDate: date("override_date"),
    overrideAmount: integer("override_amount"),
    overrideAccountId: text("override_account_id").references(() => accounts.id, {
      onDelete: "restrict",
    }),
    overrideNote: text("override_note"),
    overrideConfirmed: integer("override_confirmed", { mode: "boolean" }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("recurrence_exceptions_action", enumCheck(t.action, RECURRENCE_EXCEPTION_ACTIONS)),
    check("recurrence_exceptions_occurrence_date", realDateCheck(t.occurrenceDate)),
    check("recurrence_exceptions_override_date", realDateCheck(t.overrideDate)),
    check("recurrence_exceptions_override_amount", positiveYenCheck(t.overrideAmount)),
    check(
      "recurrence_exceptions_override_confirmed",
      sql`${t.overrideConfirmed} IS NULL OR ${t.overrideConfirmed} IN (0, 1)`,
    ),
    check(
      "recurrence_exceptions_skip_has_no_override",
      sql`${t.action} = 'modify' OR (${t.overrideDate} IS NULL AND ${t.overrideAmount} IS NULL
        AND ${t.overrideAccountId} IS NULL AND ${t.overrideNote} IS NULL AND ${t.overrideConfirmed} IS NULL)`,
    ),
    unique("recurrence_exceptions_rule_occurrence").on(t.ruleId, t.occurrenceDate),
  ],
);

/**
 * Lần đến hạn đã sinh ↔ `planned_items`. UNIQUE(rule, occurrence_date) và UNIQUE(planned_item)
 * nên sinh lại/chạy đồng thời chỉ có một khoản cho mỗi lần (insert … on conflict do nothing).
 * `occurrence_key` = `${ruleId}:${occurrenceDate}` (khóa ổn định của domain/planning).
 */
export const recurringOccurrences = sqliteTable(
  "recurring_occurrences",
  {
    id: idColumn(),
    ruleId: text("rule_id")
      .notNull()
      .references(() => recurringRules.id, { onDelete: "restrict" }),
    occurrenceDate: date("occurrence_date").notNull(),
    occurrenceKey: text("occurrence_key").notNull().unique(),
    plannedItemId: text("planned_item_id")
      .notNull()
      .unique()
      .references(() => plannedItems.id, { onDelete: "cascade" }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check("recurring_occurrences_date", realDateCheck(t.occurrenceDate)),
    check(
      "recurring_occurrences_key_shape",
      sql`${t.occurrenceKey} = ${t.ruleId} || ':' || ${t.occurrenceDate}`,
    ),
    unique("recurring_occurrences_rule_date").on(t.ruleId, t.occurrenceDate),
  ],
);

// ---------------------------------------------------------------------------
// Thẻ tín dụng: lịch thẻ có hiệu lực, kỳ sao kê, phân bổ khoản trả (D13.1, D13.3)
// ---------------------------------------------------------------------------

/**
 * Lịch thẻ có hiệu lực theo thời gian (= `CardScheduleVersion` của domain/planning): áp cho các kỳ
 * có NGÀY CHỐT ≥ `effective_from`; bản đầu tiên ngoại suy cho quá khứ.
 * Đổi lịch chỉ sinh lại kế hoạch trả thẻ CHƯA khớp, ngày ≥ effective_from (D13.3).
 * Tài khoản phải là `credit_card` (kiểm ở tầng ghi + trigger đề xuất trong schema-changes).
 */
export const cardSchedules = sqliteTable(
  "card_schedules",
  {
    id: idColumn(),
    cardAccountId: text("card_account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    /** Ngày chốt 1–31 (dời về cuối tháng); ngày chốt là ngày cuối BAO GỒM của kỳ. */
    closingDay: integer("closing_day").notNull(),
    paymentDay: integer("payment_day").notNull(),
    paymentMonth: text("payment_month", { enum: CARD_PAYMENT_MONTHS }).notNull(),
    /** Tài khoản thanh khoản dùng để trả thẻ (khoản kế hoạch trả thẻ ra từ đây). */
    paymentAccountId: text("payment_account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    effectiveFrom: date("effective_from").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check("card_schedules_closing_day", intRangeCheck(t.closingDay, 1, 31)),
    check("card_schedules_payment_day", intRangeCheck(t.paymentDay, 1, 31)),
    check("card_schedules_payment_month", enumCheck(t.paymentMonth, CARD_PAYMENT_MONTHS)),
    check(
      "card_schedules_same_month_after_close",
      sql`${t.paymentMonth} = 'next_month' OR (${t.closingDay} <= 27 AND ${t.paymentDay} > ${t.closingDay})`,
    ),
    check("card_schedules_distinct_accounts", sql`${t.cardAccountId} <> ${t.paymentAccountId}`),
    check("card_schedules_effective_from", realDateCheck(t.effectiveFrom)),
    unique("card_schedules_card_effective").on(t.cardAccountId, t.effectiveFrom),
  ],
);

/**
 * Kỳ sao kê `[start, end_exclusive)` với `end_exclusive` = ngày chốt + 1 (D13.1).
 * UNIQUE(card, statement_close_date) ⇒ sinh lại idempotent (D13.3).
 * Một kỳ có tối đa một khoản kế hoạch trả thẻ (`planned_item_id` UNIQUE) = "một nguồn nghĩa vụ".
 * Nghĩa vụ = Σ expense − Σ refund trên thẻ có ngày mua trong kỳ (tính, không lưu khi `open`);
 * khi `closed` lưu `closed_obligation` để đối chiếu phát sinh sau chốt.
 */
export const cardStatements = sqliteTable(
  "card_statements",
  {
    id: idColumn(),
    cardAccountId: text("card_account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    scheduleId: text("schedule_id").references(() => cardSchedules.id, { onDelete: "restrict" }),
    start: date("start").notNull(),
    endExclusive: date("end_exclusive").notNull(),
    /** Ngày chốt (ngày cuối bao gồm) = end_exclusive − 1. */
    statementCloseDate: date("statement_close_date").notNull(),
    /** Ngày trích theo lịch (đã dời cuối tháng). */
    paymentDueDate: date("payment_due_date").notNull(),
    /** Kỳ đầu sau khi đổi lịch (độ dài có thể khác thường) — `StatementPeriod.transitional`. */
    isTransitional: integer("is_transitional", { mode: "boolean" }).notNull().default(false),
    /** Người dùng sửa mốc trích của riêng kỳ này (lịch ngân hàng khác ngày tính được). */
    dueDateOverridden: integer("due_date_overridden", { mode: "boolean" }).notNull().default(false),
    status: text("status", { enum: CARD_STATEMENT_STATUSES }).notNull().default("open"),
    closedObligation: integer("closed_obligation"),
    closedAt: integer("closed_at"),
    plannedItemId: text("planned_item_id")
      .unique()
      .references(() => plannedItems.id, { onDelete: "set null" }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("card_statements_start", realDateCheck(t.start)),
    check("card_statements_end", realDateCheck(t.endExclusive)),
    check("card_statements_order", sql`${t.endExclusive} > ${t.start}`),
    check("card_statements_close_date", realDateCheck(t.statementCloseDate)),
    check(
      "card_statements_close_is_last_day",
      sql`${t.statementCloseDate} = date(${t.endExclusive}, '-1 day')`,
    ),
    check("card_statements_due_date", realDateCheck(t.paymentDueDate)),
    check("card_statements_due_after_close", sql`${t.paymentDueDate} > ${t.statementCloseDate}`),
    check("card_statements_status", enumCheck(t.status, CARD_STATEMENT_STATUSES)),
    check("card_statements_override_flag", boolCheck(t.dueDateOverridden)),
    check("card_statements_transitional", boolCheck(t.isTransitional)),
    check("card_statements_closed_obligation", yenCheck(t.closedObligation)),
    check(
      "card_statements_closed_shape",
      sql`(${t.status} = 'closed') = (${t.closedAt} IS NOT NULL AND ${t.closedObligation} IS NOT NULL)`,
    ),
    unique("card_statements_card_close_date").on(t.cardAccountId, t.statementCloseDate),
    index("card_statements_card_start_idx").on(t.cardAccountId, t.start),
  ],
);

/**
 * Phân bổ TAY một khoản trả (giao dịch `transfer` → thẻ) vào kỳ sao kê (= `ManualAllocation`).
 * Phần còn lại được domain/planning `computeStatementObligations` phân FIFO mỗi lần tính, nên
 * không lưu kết quả FIFO (tránh lệch khi giao dịch đổi). `statement_id` NULL = dư nợ đầu
 * (`OPENING_KEY`). Σ phân tay của một giao dịch ≤ số tiền giao dịch (tầng ghi). Trả thẻ không chạm
 * ngân sách/chi tiêu (D13.1).
 */
export const cardPaymentAllocations = sqliteTable(
  "card_payment_allocations",
  {
    id: idColumn(),
    paymentTransactionId: text("payment_transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    statementId: text("statement_id").references(() => cardStatements.id, { onDelete: "restrict" }),
    amount: integer("amount").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("card_payment_allocations_amount", positiveYenCheck(t.amount)),
    uniqueIndex("card_payment_allocations_payment_statement")
      .on(t.paymentTransactionId, t.statementId)
      .where(sql`${t.statementId} IS NOT NULL`),
    uniqueIndex("card_payment_allocations_payment_opening")
      .on(t.paymentTransactionId)
      .where(sql`${t.statementId} IS NULL`),
    index("card_payment_allocations_statement_idx").on(t.statementId),
  ],
);

// ---------------------------------------------------------------------------
// Quỹ mục tiêu: số đang giữ = Σ movement vào quỹ − Σ movement ra quỹ − Σ goal_spendings
// ---------------------------------------------------------------------------

/**
 * Chi tiêu trực tiếp bằng tiền quỹ: liên kết giao dịch chi (đã rời phạm vi thanh khoản) với quỹ,
 * để giảm số đang giữ đúng một lần (spec Đợt 2 §2). Σ theo quỹ ≤ số đang giữ (tầng ghi).
 */
export const goalSpendings = sqliteTable(
  "goal_spendings",
  {
    id: idColumn(),
    goalId: text("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "restrict" }),
    transactionId: text("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    note: text("note"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check("goal_spendings_amount", positiveYenCheck(t.amount)),
    unique("goal_spendings_goal_transaction").on(t.goalId, t.transactionId),
  ],
);

// ---------------------------------------------------------------------------
// Phương pháp ngân sách, áp dụng mẫu, kakeibo
// ---------------------------------------------------------------------------

/**
 * Cấu hình từng phương pháp (một dòng mỗi phương pháp). `params` là JSON có `version`, kiểm bằng
 * `budgetMethodParamsSchema` (src/contracts/wave2/budget-methods.ts). Nhiều phương pháp có thể bật
 * cùng lúc; chúng dùng chung một bộ phân bổ (D6) khi xem trước/áp dụng.
 */
export const budgetMethodConfigs = sqliteTable(
  "budget_method_configs",
  {
    id: idColumn(),
    method: text("method", { enum: BUDGET_METHODS }).notNull().unique(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
    params: text("params").notNull().default("{}"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("budget_method_configs_method", enumCheck(t.method, BUDGET_METHODS)),
    check("budget_method_configs_enabled", boolCheck(t.enabled)),
    check(
      "budget_method_configs_params",
      sql`json_valid(${t.params}) AND json_type(${t.params}) = 'object'`,
    ),
  ],
);

/**
 * Một lần "Áp dụng" mẫu cho một kỳ đã lưu. `idempotency_key` UNIQUE ⇒ bấm lại không ghi hai lần.
 * `preview_hash` = băm bản xem trước đã xác nhận; dữ liệu đổi giữa xem trước và áp dụng → CONFLICT.
 * D13.2: lưu nguồn thu nhập cơ sở và số tiền đã dùng.
 */
export const budgetTemplateApplications = sqliteTable(
  "budget_template_applications",
  {
    id: idColumn(),
    periodId: text("period_id")
      .notNull()
      .references(() => budgetPeriods.id, { onDelete: "restrict" }),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    /** JSON mảng các phương pháp tham gia, ví dụ `["fifty_thirty_twenty","sinking_fund"]`. */
    methods: text("methods").notNull(),
    incomeBasisSource: text("income_basis_source", { enum: INCOME_BASIS_SOURCES }).notNull(),
    incomeBasisAmount: integer("income_basis_amount").notNull(),
    unassignedBefore: integer("unassigned_before").notNull(),
    unassignedAfter: integer("unassigned_after").notNull(),
    previewHash: text("preview_hash").notNull(),
    appliedAt: integer("applied_at").notNull(),
  },
  (t) => [
    check(
      "budget_template_applications_methods",
      sql`json_valid(${t.methods}) AND json_type(${t.methods}) = 'array' AND json_array_length(${t.methods}) > 0`,
    ),
    check(
      "budget_template_applications_income_source",
      enumCheck(t.incomeBasisSource, INCOME_BASIS_SOURCES),
    ),
    check("budget_template_applications_income", nonNegativeYenCheck(t.incomeBasisAmount)),
    check("budget_template_applications_unassigned_before", yenCheck(t.unassignedBefore)),
    check("budget_template_applications_unassigned_after", yenCheck(t.unassignedAfter)),
    check("budget_template_applications_hash", textCheck(t.previewHash, 128)),
    check("budget_template_applications_applied_at", isIntegerCheck(t.appliedAt)),
    index("budget_template_applications_period_idx").on(t.periodId),
  ],
);

/**
 * Từng dòng đã áp dụng: ghi hạn mức cơ bản danh mục (`budget_allocations`) hoặc giữ tiền cho quỹ
 * (movement → `movement_id`). Mỗi danh mục/quỹ xuất hiện tối đa một lần mỗi lần áp dụng ⇒
 * "mỗi đồng yên chỉ xuất một lần khỏi Chưa phân bổ".
 */
export const budgetTemplateApplicationItems = sqliteTable(
  "budget_template_application_items",
  {
    id: idColumn(),
    applicationId: text("application_id")
      .notNull()
      .references(() => budgetTemplateApplications.id, { onDelete: "cascade" }),
    target: text("target", { enum: TEMPLATE_ITEM_TARGETS }).notNull(),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "restrict" }),
    goalId: text("goal_id").references(() => goals.id, { onDelete: "restrict" }),
    sourceMethod: text("source_method", { enum: BUDGET_METHODS }).notNull(),
    beforeAmount: integer("before_amount").notNull(),
    afterAmount: integer("after_amount").notNull(),
    movementId: text("movement_id").references(() => budgetMovements.id, { onDelete: "restrict" }),
  },
  (t) => [
    check("budget_template_items_target", enumCheck(t.target, TEMPLATE_ITEM_TARGETS)),
    check("budget_template_items_source", enumCheck(t.sourceMethod, BUDGET_METHODS)),
    check(
      "budget_template_items_shape",
      sql`(${t.target} = 'base_limit' AND ${t.categoryId} IS NOT NULL AND ${t.goalId} IS NULL AND ${t.movementId} IS NULL)
        OR (${t.target} = 'goal_hold' AND ${t.goalId} IS NOT NULL AND ${t.categoryId} IS NULL)`,
    ),
    check("budget_template_items_before", nonNegativeYenCheck(t.beforeAmount)),
    check("budget_template_items_after", nonNegativeYenCheck(t.afterAmount)),
    uniqueIndex("budget_template_items_category_once")
      .on(t.applicationId, t.categoryId)
      .where(sql`${t.categoryId} IS NOT NULL`),
    uniqueIndex("budget_template_items_goal_once")
      .on(t.applicationId, t.goalId)
      .where(sql`${t.goalId} IS NOT NULL`),
  ],
);

/**
 * Kakeibo: câu trả lời phản tư + ghi chú cuối kỳ, một bản mỗi kỳ ngân sách. Ghi được cả với
 * kỳ đã chốt (không chạm số liệu).
 */
export const periodReflections = sqliteTable(
  "period_reflections",
  {
    id: idColumn(),
    periodId: text("period_id")
      .notNull()
      .unique()
      .references(() => budgetPeriods.id, { onDelete: "restrict" }),
    /** JSON `{ [KakeiboQuestionId]: string }`. */
    answers: text("answers").notNull().default("{}"),
    /** "Ghi chú cuối kỳ" (`KakeiboNote.closingNote`). */
    note: text("note"),
    status: text("status", { enum: KAKEIBO_NOTE_STATUSES }).notNull().default("draft"),
    /** Mục tiêu tiết kiệm người dùng tự đặt cho kỳ (câu "Bạn muốn để dành bao nhiêu?"). */
    savingsTarget: integer("savings_target"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check(
      "period_reflections_answers",
      sql`json_valid(${t.answers}) AND json_type(${t.answers}) = 'object'`,
    ),
    check("period_reflections_note", sql`${t.note} IS NULL OR length(${t.note}) <= 5000`),
    check("period_reflections_savings_target", nonNegativeYenCheck(t.savingsTarget)),
    check("period_reflections_status", enumCheck(t.status, KAKEIBO_NOTE_STATUSES)),
  ],
);

// ---------------------------------------------------------------------------
// Khớp kế hoạch ↔ giao dịch: nhật ký (liên kết hiện hành vẫn là planned_items.matched_transaction_id)
// ---------------------------------------------------------------------------

export const plannedMatchEvents = sqliteTable(
  "planned_match_events",
  {
    id: idColumn(),
    plannedItemId: text("planned_item_id")
      .notNull()
      .references(() => plannedItems.id, { onDelete: "cascade" }),
    /** Giao dịch liên quan; NULL nếu giao dịch đã bị xóa cứng (không xảy ra với xóa mềm D5). */
    transactionId: text("transaction_id").references(() => transactions.id, {
      onDelete: "set null",
    }),
    action: text("action", { enum: MATCH_EVENT_ACTIONS }).notNull(),
    reason: text("reason"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check("planned_match_events_action", enumCheck(t.action, MATCH_EVENT_ACTIONS)),
    check("planned_match_events_reason", sql`${t.reason} IS NULL OR length(${t.reason}) <= 200`),
    index("planned_match_events_planned_idx").on(t.plannedItemId, t.createdAt),
  ],
);

export const PLANNING_TABLE_NAMES = [
  "recurring_rules",
  "recurring_rule_pauses",
  "recurrence_exceptions",
  "recurring_occurrences",
  "card_schedules",
  "card_statements",
  "card_payment_allocations",
  "goal_spendings",
  "budget_method_configs",
  "budget_template_applications",
  "budget_template_application_items",
  "period_reflections",
  "planned_match_events",
] as const;

export type RecurringRuleRow = typeof recurringRules.$inferSelect;
export type NewRecurringRuleRow = typeof recurringRules.$inferInsert;
export type RecurringRulePauseRow = typeof recurringRulePauses.$inferSelect;
export type RecurrenceExceptionRow = typeof recurrenceExceptions.$inferSelect;
export type RecurringOccurrenceRow = typeof recurringOccurrences.$inferSelect;
export type CardScheduleRow = typeof cardSchedules.$inferSelect;
export type CardStatementRow = typeof cardStatements.$inferSelect;
export type CardPaymentAllocationRow = typeof cardPaymentAllocations.$inferSelect;
export type GoalSpendingRow = typeof goalSpendings.$inferSelect;
export type BudgetMethodConfigRow = typeof budgetMethodConfigs.$inferSelect;
export type BudgetTemplateApplicationRow = typeof budgetTemplateApplications.$inferSelect;
export type BudgetTemplateApplicationItemRow = typeof budgetTemplateApplicationItems.$inferSelect;
export type PeriodReflectionRow = typeof periodReflections.$inferSelect;
export type PlannedMatchEventRow = typeof plannedMatchEvents.$inferSelect;
