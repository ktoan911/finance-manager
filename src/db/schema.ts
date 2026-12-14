/**
 * Schema Drizzle (SQLite/libSQL, Turso) cho dữ liệu MVP — D4–D7.
 *
 * Quy ước:
 * - Tiền: INTEGER yên, |x| ≤ 1e12 (D3). Ngày nghiệp vụ: TEXT `YYYY-MM-DD` (giờ Tokyo, D4).
 * - Timestamp kỹ thuật: INTEGER ms epoch UTC (`created_at`, `updated_at`, `*_at`).
 * - Id: TEXT (UUID v4 do app sinh qua `$defaultFn`). Fixture dùng id dễ đọc; SQL không ràng buộc định dạng.
 * - Enum lấy từ `src/contracts/enums.ts` và được khóa bằng CHECK.
 * - Bảng auth (Better Auth) KHÔNG ở đây: worker auth thêm `src/db/auth-schema.ts`
 *   (drizzle.config.ts gom mọi file `src/db/*schema.ts`).
 * - SQLite chỉ kiểm FK khi `PRAGMA foreign_keys = ON` (xem `create-client.ts`).
 */
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
  unique,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import {
  ALL_ACCOUNT_TYPES,
  BUDGET_MODES,
  CATEGORY_KINDS,
  CURRENCY_CHANGE_MODES,
  MOVEMENT_KINDS,
  PERIOD_STATUSES,
  PLANNED_DIRECTIONS,
  PLANNED_STATUSES,
  REVIEW_FLAG_REASONS,
  ROLLOVER_POLICIES,
  SPENDING_GROUPS,
  TRANSACTION_TYPES,
} from "../contracts/enums";
import type { LocalDate } from "../domain/dates/local-date";
import { CURRENCIES } from "../domain/money";
import { inList, isInteger, isoDateCheck, yenRangeCheck } from "./sql-checks";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Helper CHECK (SEC-3/SEC-5) dùng chung với schema Đợt 2/3: xem `sql-checks.ts`.

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

const createdAt = () =>
  integer("created_at")
    .notNull()
    .$defaultFn(() => Date.now());

const updatedAt = () =>
  integer("updated_at")
    .notNull()
    .$defaultFn(() => Date.now())
    .$onUpdateFn(() => Date.now());

// ---------------------------------------------------------------------------
// Cài đặt & lịch lương (D4)
// ---------------------------------------------------------------------------

/** Một dòng duy nhất (`id = 1`). */
export const settings = sqliteTable(
  "settings",
  {
    id: integer("id").primaryKey().default(1),
    payDay: integer("pay_day").notNull().default(25),
    budgetMode: text("budget_mode", { enum: BUDGET_MODES }).notNull().default("pay_period"),
    /** Khoản dự phòng luôn giữ lại khi tính "Còn tiêu được" (D7). */
    reserveAmount: integer("reserve_amount").notNull().default(0),
    /** Số ngày dự báo thêm sau ngày lương kế (D7 "tầm nhìn cấu hình"). */
    forecastExtraDays: integer("forecast_extra_days").notNull().default(14),
    /** D18: một đơn vị tiền cho cả ứng dụng (JPY/VND, đều không có phần lẻ). */
    currency: text("currency", { enum: CURRENCIES }).notNull().default("JPY"),
    moneyEpoch: integer("money_epoch").notNull().default(0),
    /**
     * #33/D28: lương rơi vào cuối tuần/ngày lễ Nhật thì tiền về ngày làm việc trước. Chỉ đổi ngày
     * tiền về trong dự báo dòng tiền, không đổi ranh giới kỳ ngân sách (D4).
     */
    paydayEarly: integer("payday_early", { mode: "boolean" }).notNull().default(true),
    onboardingCompleted: integer("onboarding_completed", { mode: "boolean" })
      .notNull()
      .default(false),
    onboardingCompletedAt: integer("onboarding_completed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("settings_singleton", sql`${t.id} = 1`),
    check("settings_pay_day", sql`${isInteger(t.payDay)} AND ${t.payDay} BETWEEN 1 AND 31`),
    check("settings_budget_mode", sql`${t.budgetMode} IN (${inList(BUDGET_MODES)})`),
    check(
      "settings_reserve_amount",
      sql`${t.reserveAmount} >= 0 AND ${yenRangeCheck(t.reserveAmount)}`,
    ),
    check(
      "settings_forecast_extra_days",
      sql`${isInteger(t.forecastExtraDays)} AND ${t.forecastExtraDays} BETWEEN 0 AND 366`,
    ),
    check("settings_currency", sql`${t.currency} IN (${inList(CURRENCIES)})`),
  ],
);

/**
 * D18: lịch sử đổi đơn vị tiền. `relabel` = chỉ đổi ký hiệu (số giữ nguyên); `convert` = quy đổi
 * mọi số tiền theo tỷ giá phân số nguyên `rate_num/rate_den` (half-even). `idempotency_key`
 * UNIQUE ⇒ gửi lại không quy đổi hai lần. `affected` = JSON `{ [bảng]: số bản ghi }`.
 */
export const currencyChanges = sqliteTable(
  "currency_changes",
  {
    id: id(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    mode: text("mode", { enum: CURRENCY_CHANGE_MODES }).notNull(),
    fromCurrency: text("from_currency", { enum: CURRENCIES }).notNull(),
    toCurrency: text("to_currency", { enum: CURRENCIES }).notNull(),
    rateNum: integer("rate_num"),
    rateDen: integer("rate_den"),
    affected: text("affected").notNull().default("{}"),
    createdAt: createdAt(),
  },
  (t) => [
    check("currency_changes_mode", sql`${t.mode} IN (${inList(CURRENCY_CHANGE_MODES)})`),
    check("currency_changes_from", sql`${t.fromCurrency} IN (${inList(CURRENCIES)})`),
    check("currency_changes_to", sql`${t.toCurrency} IN (${inList(CURRENCIES)})`),
    check(
      "currency_changes_rate",
      sql`(${t.mode} = 'relabel' AND ${t.rateNum} IS NULL AND ${t.rateDen} IS NULL)
        OR (${t.mode} = 'convert' AND ${isInteger(t.rateNum)} AND ${isInteger(t.rateDen)}
          AND ${t.rateNum} > 0 AND ${t.rateDen} > 0)`,
    ),
    check(
      "currency_changes_affected",
      sql`json_valid(${t.affected}) AND json_type(${t.affected}) = 'object'`,
    ),
  ],
);

/**
 * Lịch sử cấu hình kỳ (D4). Lịch mới chỉ áp dụng cho kỳ bắt đầu từ `effective_from`
 * (sau kỳ cuối đã tạo); kỳ đã tạo giữ nguyên mốc trong `budget_periods`.
 */
export const payScheduleHistory = sqliteTable(
  "pay_schedule_history",
  {
    id: id(),
    payDay: integer("pay_day").notNull(),
    budgetMode: text("budget_mode", { enum: BUDGET_MODES }).notNull(),
    effectiveFrom: text("effective_from").$type<LocalDate>().notNull().unique(),
    createdAt: createdAt(),
  },
  (t) => [
    check("pay_schedule_pay_day", sql`${isInteger(t.payDay)} AND ${t.payDay} BETWEEN 1 AND 31`),
    check("pay_schedule_budget_mode", sql`${t.budgetMode} IN (${inList(BUDGET_MODES)})`),
    check("pay_schedule_effective_from", isoDateCheck(t.effectiveFrom)),
  ],
);

// ---------------------------------------------------------------------------
// Tài khoản, quỹ mục tiêu, danh mục (D5, D6)
// ---------------------------------------------------------------------------

export const accounts = sqliteTable(
  "accounts",
  {
    id: id(),
    name: text("name").notNull(),
    type: text("type", { enum: ALL_ACCOUNT_TYPES }).notNull(),
    /** Số dư đầu tại `opening_date` (thẻ tín dụng: âm = dư nợ). */
    openingBalance: integer("opening_balance").notNull().default(0),
    openingDate: text("opening_date").$type<LocalDate>().notNull(),
    /** D5/D7: mặc định bật với cash/bank/ewallet, tắt với credit_card. */
    includeInCashflow: integer("include_in_cashflow", { mode: "boolean" }).notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    /** FND-3/D5: khóa gửi lại (UUID do client tạo); NULL với bản ghi từ seed/thiết lập ban đầu. */
    idempotencyKey: text("idempotency_key").unique(),
    archivedAt: integer("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("accounts_name", sql`length(trim(${t.name})) > 0`),
    check("accounts_type", sql`${t.type} IN (${inList(ALL_ACCOUNT_TYPES)})`),
    check("accounts_opening_balance", yenRangeCheck(t.openingBalance)),
    check("accounts_opening_date", isoDateCheck(t.openingDate)),
  ],
);

/** Quỹ mục tiêu. Số đang giữ = Σ movement vào quỹ − Σ movement ra quỹ − Σ `goal_spendings`. */
export const goals = sqliteTable(
  "goals",
  {
    id: id(),
    name: text("name").notNull(),
    targetAmount: integer("target_amount"),
    targetDate: text("target_date").$type<LocalDate>(),
    /** Ghi chú tùy chọn (Đợt 2). */
    note: text("note"),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: integer("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("goals_name", sql`length(trim(${t.name})) > 0`),
    check(
      "goals_target_amount",
      sql`${t.targetAmount} IS NULL OR (${t.targetAmount} > 0 AND ${yenRangeCheck(t.targetAmount)})`,
    ),
    check("goals_target_date", sql`${t.targetDate} IS NULL OR ${isoDateCheck(t.targetDate)}`),
    check("goals_note", sql`${t.note} IS NULL OR length(${t.note}) <= 500`),
  ],
);

export const categories = sqliteTable(
  "categories",
  {
    id: id(),
    name: text("name").notNull(),
    kind: text("kind", { enum: CATEGORY_KINDS }).notNull(),
    /** Chỉ danh mục chi có nhóm; danh mục thu để NULL. */
    spendingGroup: text("spending_group", { enum: SPENDING_GROUPS }),
    rolloverPolicy: text("rollover_policy", { enum: ROLLOVER_POLICIES }).notNull().default("carry"),
    rolloverGoalId: text("rollover_goal_id").references(() => goals.id, { onDelete: "restrict" }),
    /**
     * D6a: hạn mức mặc định (chỉ danh mục chi). Khi một kỳ được tạo, `budget_allocations` được
     * sinh từ giá trị này trong cùng transaction (bỏ qua NULL).
     */
    defaultLimit: integer("default_limit"),
    sortOrder: integer("sort_order").notNull().default(0),
    /** FND-3/D5: khóa gửi lại (UUID do client tạo); NULL với bản ghi từ seed/thiết lập ban đầu. */
    idempotencyKey: text("idempotency_key").unique(),
    archivedAt: integer("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("categories_name", sql`length(trim(${t.name})) > 0`),
    check("categories_kind", sql`${t.kind} IN (${inList(CATEGORY_KINDS)})`),
    check(
      "categories_spending_group",
      sql`(${t.kind} = 'expense' AND ${t.spendingGroup} IS NOT NULL AND ${t.spendingGroup} IN (${inList(SPENDING_GROUPS)}))
        OR (${t.kind} = 'income' AND ${t.spendingGroup} IS NULL)`,
    ),
    check("categories_rollover_policy", sql`${t.rolloverPolicy} IN (${inList(ROLLOVER_POLICIES)})`),
    check(
      "categories_default_limit",
      sql`${t.defaultLimit} IS NULL OR (${t.defaultLimit} >= 0 AND ${yenRangeCheck(t.defaultLimit)} AND ${t.kind} = 'expense')`,
    ),
    check(
      "categories_rollover_goal",
      sql`(${t.rolloverPolicy} = 'to_goal') = (${t.rolloverGoalId} IS NOT NULL)`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Giao dịch (D5)
// ---------------------------------------------------------------------------

/**
 * - income/expense/refund: `account_id`, `amount > 0`, ≥1 dòng tách (tổng = amount, kiểm ở tầng ghi).
 * - transfer: `account_id` = nguồn, `to_account_id` = đích, `amount > 0`. Phí là một `expense`
 *   riêng có `fee_of_transaction_id` trỏ về giao dịch chuyển, tạo trong cùng transaction DB.
 * - adjustment: `amount ≠ 0` có dấu (± số dư), không có dòng tách, không tính vào chi tiêu.
 */
export const transactions = sqliteTable(
  "transactions",
  {
    id: id(),
    type: text("type", { enum: TRANSACTION_TYPES }).notNull(),
    date: text("date").$type<LocalDate>().notNull(),
    amount: integer("amount").notNull(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    toAccountId: text("to_account_id").references(() => accounts.id, { onDelete: "restrict" }),
    merchant: text("merchant"),
    note: text("note"),
    /** Mã giao dịch từ nguồn ngoài (CSV, Đợt 3); duy nhất theo tài khoản. */
    externalId: text("external_id"),
    /** D5: UUID do client tạo; gửi lại trả kết quả gốc. */
    idempotencyKey: text("idempotency_key").unique(),
    feeOfTransactionId: text("fee_of_transaction_id").references(
      (): AnySQLiteColumn => transactions.id,
      { onDelete: "restrict" },
    ),
    deletedAt: integer("deleted_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("transactions_type", sql`${t.type} IN (${inList(TRANSACTION_TYPES)})`),
    check("transactions_date", isoDateCheck(t.date)),
    check("transactions_amount_range", yenRangeCheck(t.amount)),
    check(
      "transactions_amount_sign",
      sql`(${t.type} = 'adjustment' AND ${t.amount} <> 0) OR (${t.type} <> 'adjustment' AND ${t.amount} > 0)`,
    ),
    check(
      "transactions_transfer_target",
      sql`(${t.type} = 'transfer') = (${t.toAccountId} IS NOT NULL)`,
    ),
    check(
      "transactions_transfer_distinct",
      sql`${t.toAccountId} IS NULL OR ${t.toAccountId} <> ${t.accountId}`,
    ),
    check(
      "transactions_fee_is_expense",
      sql`${t.feeOfTransactionId} IS NULL OR ${t.type} = 'expense'`,
    ),
    unique("transactions_account_external_id").on(t.accountId, t.externalId),
    uniqueIndex("transactions_one_live_fee_per_transfer")
      .on(t.feeOfTransactionId)
      .where(sql`${t.feeOfTransactionId} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    index("transactions_date_idx").on(t.date),
    index("transactions_account_date_idx").on(t.accountId, t.date),
    index("transactions_to_account_date_idx").on(t.toAccountId, t.date),
  ],
);

export const transactionSplits = sqliteTable(
  "transaction_splits",
  {
    id: id(),
    transactionId: text("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    categoryId: text("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    amount: integer("amount").notNull(),
    note: text("note"),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Nhóm chi của riêng dòng (Đợt 3 §1.4); NULL = theo nhóm của danh mục. */
    spendingGroup: text("spending_group", { enum: SPENDING_GROUPS }),
  },
  (t) => [
    check(
      "transaction_splits_spending_group",
      sql`${t.spendingGroup} IS NULL OR ${t.spendingGroup} IN (${inList(SPENDING_GROUPS)})`,
    ),
    check("transaction_splits_amount", sql`${t.amount} > 0 AND ${yenRangeCheck(t.amount)}`),
    index("transaction_splits_transaction_idx").on(t.transactionId),
    index("transaction_splits_category_idx").on(t.categoryId),
  ],
);

// ---------------------------------------------------------------------------
// Kế hoạch tiền vào/ra (D7)
// ---------------------------------------------------------------------------

export const plannedItems = sqliteTable(
  "planned_items",
  {
    id: id(),
    date: text("date").$type<LocalDate>().notNull(),
    direction: text("direction", { enum: PLANNED_DIRECTIONS }).notNull(),
    amount: integer("amount").notNull(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "restrict" }),
    label: text("label").notNull(),
    note: text("note"),
    /** Chỉ khoản thu đã xác nhận mới được cộng vào "Còn tiêu được" (D7). */
    confirmed: integer("confirmed", { mode: "boolean" }).notNull().default(false),
    status: text("status", { enum: PLANNED_STATUSES }).notNull().default("planned"),
    matchedTransactionId: text("matched_transaction_id")
      .unique()
      .references(() => transactions.id, { onDelete: "restrict" }),
    /** D20a: lựa chọn của lần khớp hiện tại, kể cả khi đã trả đủ. */
    matchRemainderChoice: text("match_remainder_choice", { enum: ["keep", "close"] }),
    idempotencyKey: text("idempotency_key").unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("planned_items_date", isoDateCheck(t.date)),
    check("planned_items_direction", sql`${t.direction} IN (${inList(PLANNED_DIRECTIONS)})`),
    check("planned_items_amount", sql`${t.amount} > 0 AND ${yenRangeCheck(t.amount)}`),
    check("planned_items_label", sql`length(trim(${t.label})) > 0`),
    check("planned_items_status", sql`${t.status} IN (${inList(PLANNED_STATUSES)})`),
    check(
      "planned_items_matched",
      sql`(${t.status} = 'matched') = (${t.matchedTransactionId} IS NOT NULL)`,
    ),
    check("planned_items_confirmed_income", sql`${t.direction} = 'in' OR ${t.confirmed} = 0`),
    check(
      "planned_items_match_remainder_choice",
      sql`${t.matchRemainderChoice} IN ('keep', 'close')`,
    ),
    index("planned_items_status_date_idx").on(t.status, t.date),
  ],
);

// ---------------------------------------------------------------------------
// Ngân sách: kỳ, hạn mức cơ bản, sổ cái movement (D4, D6)
// ---------------------------------------------------------------------------

export const budgetPeriods = sqliteTable(
  "budget_periods",
  {
    id: id(),
    start: text("start").$type<LocalDate>().notNull().unique(),
    endExclusive: text("end_exclusive").$type<LocalDate>().notNull(),
    mode: text("mode", { enum: BUDGET_MODES }).notNull(),
    /** Kỳ chuyển tiếp khi đổi lịch lương mà ranh giới không khớp (D4). */
    isTransition: integer("is_transition", { mode: "boolean" }).notNull().default(false),
    status: text("status", { enum: PERIOD_STATUSES }).notNull().default("open"),
    closedAt: integer("closed_at"),
    createdAt: createdAt(),
  },
  (t) => [
    check("budget_periods_start", isoDateCheck(t.start)),
    check("budget_periods_end", isoDateCheck(t.endExclusive)),
    check("budget_periods_order", sql`${t.endExclusive} > ${t.start}`),
    check("budget_periods_mode", sql`${t.mode} IN (${inList(BUDGET_MODES)})`),
    check("budget_periods_status", sql`${t.status} IN (${inList(PERIOD_STATUSES)})`),
    check("budget_periods_closed_at", sql`(${t.status} = 'closed') = (${t.closedAt} IS NOT NULL)`),
  ],
);

/** Hạn mức cơ bản theo (kỳ, danh mục). */
export const budgetAllocations = sqliteTable(
  "budget_allocations",
  {
    id: id(),
    periodId: text("period_id")
      .notNull()
      .references(() => budgetPeriods.id, { onDelete: "restrict" }),
    categoryId: text("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    amount: integer("amount").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("budget_allocations_amount", sql`${t.amount} >= 0 AND ${yenRangeCheck(t.amount)}`),
    unique("budget_allocations_period_category").on(t.periodId, t.categoryId),
  ],
);

/**
 * Sổ cái ngân sách (D6): chỉ thêm, không sửa.
 * - Category NULL = quỹ "Chưa phân bổ" của kỳ. `to_goal_id` = quỹ mục tiêu.
 * - adjustment: đúng một phía (to = tăng, from = giảm).
 * - transfer: cùng kỳ, giữa hai "danh mục" khác nhau (NULL = Chưa phân bổ).
 * - advance: kỳ hưởng (to) nhận, kỳ tương lai (from) chịu.
 * - rollover: từ (kỳ, danh mục) sang kỳ kế (carry / return_unassigned) hoặc sang quỹ mục tiêu.
 *   UNIQUE(from_period, from_category) WHERE kind = 'rollover' (NULL = Chưa phân bổ cũng chỉ một lần)
 *   ⇒ chạy lại không sinh trùng.
 * - goal_hold: từ (kỳ, danh mục | NULL = Chưa phân bổ) → `to_goal_id` (giữ tiền cho quỹ).
 * - goal_release: `from_goal_id` → (kỳ, Chưa phân bổ) (nhả tiền quỹ). Cả hai hiện ở cột
 *   Chuyển vào/ra có nhãn quỹ (D14.1).
 * - reversal: chép nguyên các phía + số tiền của movement gốc và trỏ `reverses_movement_id`;
 *   engine trừ đi tác động của bản gốc (vẫn quy về đúng cột transfer/advance/rollover…).
 *   `reverses_movement_id` UNIQUE ⇒ mỗi movement chỉ đảo được một lần.
 */
export const budgetMovements = sqliteTable(
  "budget_movements",
  {
    id: id(),
    kind: text("kind", { enum: MOVEMENT_KINDS }).notNull(),
    fromPeriodId: text("from_period_id").references(() => budgetPeriods.id, {
      onDelete: "restrict",
    }),
    fromCategoryId: text("from_category_id").references(() => categories.id, {
      onDelete: "restrict",
    }),
    toPeriodId: text("to_period_id").references(() => budgetPeriods.id, { onDelete: "restrict" }),
    toCategoryId: text("to_category_id").references(() => categories.id, {
      onDelete: "restrict",
    }),
    toGoalId: text("to_goal_id").references(() => goals.id, { onDelete: "restrict" }),
    fromGoalId: text("from_goal_id").references(() => goals.id, { onDelete: "restrict" }),
    amount: integer("amount").notNull(),
    reason: text("reason").notNull().default(""),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    reversesMovementId: text("reverses_movement_id")
      .unique()
      .references((): AnySQLiteColumn => budgetMovements.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    check("budget_movements_kind", sql`${t.kind} IN (${inList(MOVEMENT_KINDS)})`),
    check("budget_movements_amount", sql`${t.amount} > 0 AND ${yenRangeCheck(t.amount)}`),
    check(
      "budget_movements_reversal_ref",
      sql`(${t.kind} = 'reversal') = (${t.reversesMovementId} IS NOT NULL)`,
    ),
    check(
      "budget_movements_from_category_needs_period",
      sql`${t.fromCategoryId} IS NULL OR ${t.fromPeriodId} IS NOT NULL`,
    ),
    check(
      "budget_movements_to_category_needs_period",
      sql`${t.toCategoryId} IS NULL OR ${t.toPeriodId} IS NOT NULL`,
    ),
    check(
      "budget_movements_has_side",
      sql`${t.fromPeriodId} IS NOT NULL OR ${t.toPeriodId} IS NOT NULL OR ${t.toGoalId} IS NOT NULL
        OR ${t.fromGoalId} IS NOT NULL`,
    ),
    check(
      "budget_movements_adjustment_shape",
      sql`${t.kind} <> 'adjustment' OR ((${t.fromPeriodId} IS NULL) <> (${t.toPeriodId} IS NULL) AND ${t.toGoalId} IS NULL)`,
    ),
    check(
      "budget_movements_transfer_shape",
      sql`${t.kind} <> 'transfer' OR (${t.fromPeriodId} IS NOT NULL AND ${t.toPeriodId} IS NOT NULL
        AND ${t.fromPeriodId} = ${t.toPeriodId}
        AND ${t.fromCategoryId} IS NOT ${t.toCategoryId} AND ${t.toGoalId} IS NULL)`,
    ),
    check(
      "budget_movements_advance_shape",
      sql`${t.kind} <> 'advance' OR (${t.fromPeriodId} IS NOT NULL AND ${t.toPeriodId} IS NOT NULL
        AND ${t.fromPeriodId} <> ${t.toPeriodId} AND ${t.toGoalId} IS NULL)`,
    ),
    check(
      "budget_movements_rollover_shape",
      sql`${t.kind} <> 'rollover' OR (${t.fromPeriodId} IS NOT NULL
        AND ((${t.toPeriodId} IS NOT NULL) <> (${t.toGoalId} IS NOT NULL)))`,
    ),
    check(
      "budget_movements_goal_hold_shape",
      sql`${t.kind} <> 'goal_hold' OR (${t.fromPeriodId} IS NOT NULL AND ${t.toGoalId} IS NOT NULL
        AND ${t.toPeriodId} IS NULL AND ${t.fromGoalId} IS NULL)`,
    ),
    check(
      "budget_movements_goal_release_shape",
      sql`${t.kind} <> 'goal_release' OR (${t.fromGoalId} IS NOT NULL AND ${t.toPeriodId} IS NOT NULL
        AND ${t.toCategoryId} IS NULL AND ${t.fromPeriodId} IS NULL AND ${t.toGoalId} IS NULL)`,
    ),
    check(
      "budget_movements_from_goal_kinds",
      sql`${t.fromGoalId} IS NULL OR ${t.kind} IN ('goal_release', 'reversal')`,
    ),
    // Hai index một phần thay cho coalesce(): drizzle-kit chưa sinh đúng index biểu thức.
    uniqueIndex("budget_movements_rollover_once_category")
      .on(t.fromPeriodId, t.fromCategoryId)
      .where(sql`${t.kind} = 'rollover' AND ${t.fromCategoryId} IS NOT NULL`),
    uniqueIndex("budget_movements_rollover_once_unassigned")
      .on(t.fromPeriodId)
      .where(sql`${t.kind} = 'rollover' AND ${t.fromCategoryId} IS NULL`),
    index("budget_movements_from_period_idx").on(t.fromPeriodId),
    index("budget_movements_to_period_idx").on(t.toPeriodId),
    index("budget_movements_to_goal_idx").on(t.toGoalId),
    index("budget_movements_from_goal_idx").on(t.fromGoalId),
  ],
);

/** Ảnh chụp các dòng danh mục khi chốt kỳ (D6). `category_id` NULL = Chưa phân bổ. */
export const periodSnapshots = sqliteTable(
  "period_snapshots",
  {
    id: id(),
    periodId: text("period_id")
      .notNull()
      .references(() => budgetPeriods.id, { onDelete: "restrict" }),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "restrict" }),
    base: integer("base").notNull(),
    adjustments: integer("adjustments").notNull(),
    transferIn: integer("transfer_in").notNull(),
    transferOut: integer("transfer_out").notNull(),
    advanceIn: integer("advance_in").notNull(),
    advanceOut: integer("advance_out").notNull(),
    rolloverIn: integer("rollover_in").notNull(),
    rolloverOut: integer("rollover_out").notNull(),
    adjustedLimit: integer("adjusted_limit").notNull(),
    spent: integer("spent").notNull(),
    remaining: integer("remaining").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "period_snapshots_adjusted_limit",
      sql`${t.adjustedLimit} = ${t.base} + ${t.adjustments} + ${t.transferIn} - ${t.transferOut}
        + ${t.advanceIn} - ${t.advanceOut} + ${t.rolloverIn} - ${t.rolloverOut}`,
    ),
    check("period_snapshots_remaining", sql`${t.remaining} = ${t.adjustedLimit} - ${t.spent}`),
    check(
      "period_snapshots_integers",
      sql`${yenRangeCheck(t.base)} AND ${yenRangeCheck(t.adjustments)} AND ${yenRangeCheck(t.transferIn)}
        AND ${yenRangeCheck(t.transferOut)} AND ${yenRangeCheck(t.advanceIn)} AND ${yenRangeCheck(t.advanceOut)}
        AND ${yenRangeCheck(t.rolloverIn)} AND ${yenRangeCheck(t.rolloverOut)}
        AND ${yenRangeCheck(t.adjustedLimit)} AND ${yenRangeCheck(t.spent)} AND ${yenRangeCheck(t.remaining)}`,
    ),
    uniqueIndex("period_snapshots_period_category")
      .on(t.periodId, t.categoryId)
      .where(sql`${t.categoryId} IS NOT NULL`),
    uniqueIndex("period_snapshots_period_unassigned")
      .on(t.periodId)
      .where(sql`${t.categoryId} IS NULL`),
  ],
);

/** Thay đổi chạm vào kỳ đã chốt: không sửa im lặng, ghi cờ để người dùng xem lại (D6). */
export const periodReviewFlags = sqliteTable(
  "period_review_flags",
  {
    id: id(),
    periodId: text("period_id")
      .notNull()
      .references(() => budgetPeriods.id, { onDelete: "restrict" }),
    reason: text("reason", { enum: REVIEW_FLAG_REASONS }).notNull(),
    message: text("message").notNull(),
    transactionId: text("transaction_id").references(() => transactions.id, {
      onDelete: "restrict",
    }),
    movementId: text("movement_id").references(() => budgetMovements.id, {
      onDelete: "restrict",
    }),
    createdAt: createdAt(),
    resolvedAt: integer("resolved_at"),
    resolutionNote: text("resolution_note"),
  },
  (t) => [
    check("period_review_flags_reason", sql`${t.reason} IN (${inList(REVIEW_FLAG_REASONS)})`),
    index("period_review_flags_period_idx").on(t.periodId, t.resolvedAt),
  ],
);

/**
 * Cờ bảo trì cho thao tác xóa toàn bộ dữ liệu nghiệp vụ (`pnpm db:seed --reset`, test).
 * Trigger "chỉ thêm" của `budget_movements`/`period_snapshots` (SEC-6, migration 0004) chỉ cho
 * DELETE khi bảng này có dòng; hàm reset chèn dòng, xóa, rồi xóa dòng trong CÙNG transaction.
 * Ứng dụng không bao giờ ghi bảng này.
 */
export const ledgerResetGuard = sqliteTable(
  "ledger_reset_guard",
  { id: integer("id").primaryKey() },
  (t) => [check("ledger_reset_guard_singleton", sql`${t.id} = 1`)],
);

// ---------------------------------------------------------------------------
// Kiểu hàng (row) cho repo/seed
// ---------------------------------------------------------------------------

export type SettingsRow = typeof settings.$inferSelect;
export type CurrencyChangeRow = typeof currencyChanges.$inferSelect;
export type NewSettingsRow = typeof settings.$inferInsert;
export type PayScheduleRow = typeof payScheduleHistory.$inferSelect;
export type NewPayScheduleRow = typeof payScheduleHistory.$inferInsert;
export type AccountRow = typeof accounts.$inferSelect;
export type NewAccountRow = typeof accounts.$inferInsert;
export type GoalRow = typeof goals.$inferSelect;
export type NewGoalRow = typeof goals.$inferInsert;
export type CategoryRow = typeof categories.$inferSelect;
export type NewCategoryRow = typeof categories.$inferInsert;
export type TransactionRow = typeof transactions.$inferSelect;
export type NewTransactionRow = typeof transactions.$inferInsert;
export type TransactionSplitRow = typeof transactionSplits.$inferSelect;
export type NewTransactionSplitRow = typeof transactionSplits.$inferInsert;
export type PlannedItemRow = typeof plannedItems.$inferSelect;
export type NewPlannedItemRow = typeof plannedItems.$inferInsert;
export type BudgetPeriodRow = typeof budgetPeriods.$inferSelect;
export type NewBudgetPeriodRow = typeof budgetPeriods.$inferInsert;
export type BudgetAllocationRow = typeof budgetAllocations.$inferSelect;
export type NewBudgetAllocationRow = typeof budgetAllocations.$inferInsert;
export type BudgetMovementRow = typeof budgetMovements.$inferSelect;
export type NewBudgetMovementRow = typeof budgetMovements.$inferInsert;
export type PeriodSnapshotRow = typeof periodSnapshots.$inferSelect;
export type NewPeriodSnapshotRow = typeof periodSnapshots.$inferInsert;
export type PeriodReviewFlagRow = typeof periodReviewFlags.$inferSelect;
export type NewPeriodReviewFlagRow = typeof periodReviewFlags.$inferInsert;
