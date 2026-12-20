/**
 * Schema máy tính lãi tiết kiệm (D15, D15a). Chỉ THÊM bảng; không sửa bảng Đợt 1/2/3.
 * Quy ước như `planning-schema.ts`: tiền INTEGER yên, ngày TEXT `YYYY-MM-DD` (Tokyo), timestamp ms
 * epoch, id TEXT, lãi suất INTEGER theo RatePpm (1 = 0,001 %/năm).
 *
 * Máy tính chỉ mô phỏng: các bảng ở đây không bao giờ chạm giao dịch, số dư hay ngân sách.
 */
import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import type { LocalDate } from "../domain/dates/local-date";
import { CURRENCIES } from "../domain/money";
import { goals } from "./schema";
import {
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
  yenCheck,
} from "./sql-checks";

const date = (name: string) => text(name).$type<LocalDate>();

export const SAVINGS_COMPOUNDINGS = ["none", "monthly", "semiannual", "annual"] as const;
export const SAVINGS_MATURITY_ACTIONS = [
  "rollover_principal_and_interest",
  "rollover_principal",
  "to_ordinary",
] as const;
export const SAVINGS_VALUATIONS = ["at_end", "hold_to_maturity"] as const;

/** Bảng lãi suất của một sản phẩm tại một tổ chức (người dùng tự nhập). */
export const savingsRateTables = sqliteTable(
  "savings_rate_tables",
  {
    id: idColumn(),
    institution: text("institution").notNull(),
    productName: text("product_name").notNull(),
    /** Ngày ghi nhận (Tokyo). */
    recordedOn: date("recorded_on").notNull(),
    source: text("source"),
    /** Lãi không kỳ hạn dùng chung; NULL = chưa nhập (khác 0). */
    ordinaryRatePpm: integer("ordinary_rate_ppm"),
    /** Lãi rút trước hạn; NULL = tạm dùng lãi không kỳ hạn (có nhãn). */
    earlyWithdrawalRatePpm: integer("early_withdrawal_rate_ppm"),
    interestBaseUnit: integer("interest_base_unit").notNull().default(1),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("savings_rate_tables_institution_chk", textCheck(t.institution, 100)),
    check("savings_rate_tables_product_chk", textCheck(t.productName, 100)),
    check("savings_rate_tables_source_chk", textCheck(t.source, 200)),
    check("savings_rate_tables_recorded_on_chk", realDateCheck(t.recordedOn)),
    check("savings_rate_tables_ordinary_chk", intRangeCheck(t.ordinaryRatePpm, 0, 100_000)),
    check("savings_rate_tables_early_chk", intRangeCheck(t.earlyWithdrawalRatePpm, 0, 100_000)),
    check("savings_rate_tables_unit_chk", intRangeCheck(t.interestBaseUnit, 1, 1_000_000)),
    unique("savings_rate_tables_name_uq").on(t.institution, t.productName),
  ],
);

/** Một kỳ hạn trong bảng lãi. UNIQUE(bảng, kỳ hạn): hai dòng cùng kỳ hạn là lỗi nhập. */
export const savingsRateRows = sqliteTable(
  "savings_rate_rows",
  {
    id: idColumn(),
    tableId: text("table_id")
      .notNull()
      .references(() => savingsRateTables.id, { onDelete: "cascade" }),
    termMonths: integer("term_months").notNull(),
    ratePpm: integer("rate_ppm").notNull(),
    compounding: text("compounding", { enum: SAVINGS_COMPOUNDINGS }).notNull().default("none"),
    interimPayoutMonths: integer("interim_payout_months"),
    onMaturity: text("on_maturity", { enum: SAVINGS_MATURITY_ACTIONS })
      .notNull()
      .default("to_ordinary"),
  },
  (t) => [
    check("savings_rate_rows_term_chk", intRangeCheck(t.termMonths, 1, 120)),
    check("savings_rate_rows_rate_chk", intRangeCheck(t.ratePpm, 0, 100_000)),
    check("savings_rate_rows_interim_chk", intRangeCheck(t.interimPayoutMonths, 1, 120)),
    check("savings_rate_rows_compounding_chk", enumCheck(t.compounding, SAVINGS_COMPOUNDINGS)),
    check("savings_rate_rows_maturity_chk", enumCheck(t.onMaturity, SAVINGS_MATURITY_ACTIONS)),
    unique("savings_rate_rows_term_uq").on(t.tableId, t.termMonths),
  ],
);

/**
 * Kịch bản đã lưu: giữ nguyên đầu vào, bản sao bảng lãi, kết quả và phiên bản mô hình lúc lưu.
 * Mở lại không tính lại. `idempotency_key` UNIQUE ⇒ bấm "Lưu" hai lần chỉ ghi một bản.
 */
export const savingsScenarios = sqliteTable(
  "savings_scenarios",
  {
    id: idColumn(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    name: text("name").notNull(),
    note: text("note"),
    /** Quỹ liên kết (tùy chọn). Xóa quỹ thì giữ kịch bản, bỏ liên kết. */
    goalId: text("goal_id").references(() => goals.id, { onDelete: "set null" }),
    /** Mục tiêu tại thời điểm lưu (không đổi theo quỹ). */
    targetAmount: integer("target_amount"),
    /** Bảng lãi nguồn (không khóa ngoại: bảng có thể bị xóa, bản sao nằm ở `rate_snapshot_json`). */
    rateTableId: text("rate_table_id"),
    rateTableLabel: text("rate_table_label"),
    rateTableRecordedOn: date("rate_table_recorded_on"),
    rateSnapshotJson: text("rate_snapshot_json"),
    inputJson: text("input_json").notNull(),
    resultJson: text("result_json").notNull(),
    valuation: text("valuation", { enum: SAVINGS_VALUATIONS }).notNull(),
    /** D18: đơn vị tiền lúc lưu. Kịch bản là ảnh chụp: không quy đổi khi đổi đơn vị. */
    currency: text("currency", { enum: CURRENCIES }).notNull().default("JPY"),
    modelVersion: text("model_version").notNull(),
    taxLabel: text("tax_label").notNull(),
    calculatedOn: date("calculated_on").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    bestStrategy: text("best_strategy"),
    bestFinalTotal: integer("best_final_total"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("savings_scenarios_name_chk", textCheck(t.name, 100)),
    check("savings_scenarios_note_chk", textCheck(t.note, 500)),
    check("savings_scenarios_input_chk", jsonCheck(t.inputJson)),
    check("savings_scenarios_result_chk", jsonCheck(t.resultJson)),
    check("savings_scenarios_snapshot_chk", jsonCheck(t.rateSnapshotJson)),
    check("savings_scenarios_valuation_chk", enumCheck(t.valuation, SAVINGS_VALUATIONS)),
    check("savings_scenarios_currency_chk", enumCheck(t.currency, CURRENCIES)),
    check("savings_scenarios_calculated_chk", realDateCheck(t.calculatedOn)),
    check("savings_scenarios_start_chk", realDateCheck(t.startDate)),
    check("savings_scenarios_end_chk", realDateCheck(t.endDate)),
    check("savings_scenarios_recorded_chk", realDateCheck(t.rateTableRecordedOn)),
    check("savings_scenarios_target_chk", intRangeCheck(t.targetAmount, 1, 1_000_000_000_000)),
    check("savings_scenarios_best_chk", isIntegerCheck(t.bestFinalTotal)),
    index("savings_scenarios_goal_idx").on(t.goalId),
  ],
);

/**
 * Nhắc trước đáo hạn trong ứng dụng (chỉ cho kịch bản đã lưu). Một mục cho mỗi (kịch bản, sổ,
 * mốc đáo hạn). Không tạo giao dịch hay thông báo ngoài ứng dụng.
 */
export const savingsReminders = sqliteTable(
  "savings_reminders",
  {
    id: idColumn(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    scenarioId: text("scenario_id")
      .notNull()
      .references(() => savingsScenarios.id, { onDelete: "cascade" }),
    strategy: text("strategy").notNull(),
    bookId: text("book_id").notNull(),
    bookLabel: text("book_label").notNull(),
    maturityDate: date("maturity_date").notNull(),
    remindOn: date("remind_on").notNull(),
    daysBefore: integer("days_before").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check("savings_reminders_maturity_chk", realDateCheck(t.maturityDate)),
    check("savings_reminders_remind_chk", realDateCheck(t.remindOn)),
    check("savings_reminders_days_chk", intRangeCheck(t.daysBefore, 0, 60)),
    check("savings_reminders_order_chk", sql`${t.remindOn} <= ${t.maturityDate}`),
    unique("savings_reminders_book_uq").on(t.scenarioId, t.strategy, t.bookId, t.maturityDate),
    index("savings_reminders_remind_idx").on(t.remindOn),
  ],
);

// ---------------------------------------------------------------------------
// D33: Tổng tiết kiệm và sổ gửi (migration 0020). Khác máy tính ở trên: đây là sổ THẬT của chủ
// sổ trong app, nhưng vẫn chỉ "trích trong app" (không ghi giao dịch, không đổi số dư tài khoản).
// ---------------------------------------------------------------------------

export const SAVINGS_BOOK_TAX_PROFILES = ["japan", "exempt"] as const;

/**
 * Sổ tiết kiệm gửi ngân hàng: trích `principal` từ Tổng tiết kiệm lúc mở; lãi nhập gốc theo
 * `compounding` nên giá trị sổ tăng dần (tính khi đọc). Rút sổ (`closed_date` + `payout`) trả giá trị
 * lúc rút về Tổng tiết kiệm. Xóa (`deleted_at`) = như chưa từng mở.
 */
export const savingsBooks = sqliteTable(
  "savings_books",
  {
    id: idColumn(),
    name: text("name").notNull(),
    principal: integer("principal").notNull(),
    ratePpm: integer("rate_ppm").notNull(),
    compounding: text("compounding", { enum: SAVINGS_COMPOUNDINGS }).notNull(),
    taxProfile: text("tax_profile", { enum: SAVINGS_BOOK_TAX_PROFILES }).notNull(),
    openDate: date("open_date").notNull(),
    closedDate: date("closed_date"),
    payout: integer("payout"),
    note: text("note"),
    idempotencyKey: text("idempotency_key").unique(),
    deletedAt: integer("deleted_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    /** D53: ngày đáo hạn (sổ có kỳ hạn); null = không kỳ hạn / chưa nhập. */
    maturityDate: date("maturity_date"),
    /** D53: lãi suất khi rút trước hạn (ppm, 中途解約利率); null = chưa nhập. */
    earlyRatePpm: integer("early_rate_ppm"),
  },
  (t) => [
    check("savings_books_name", textCheck(t.name, 40)),
    check("savings_books_principal", positiveYenCheck(t.principal)),
    check("savings_books_rate", intRangeCheck(t.ratePpm, 0, 100_000)),
    check("savings_books_compounding", enumCheck(t.compounding, SAVINGS_COMPOUNDINGS)),
    check("savings_books_tax", enumCheck(t.taxProfile, SAVINGS_BOOK_TAX_PROFILES)),
    check("savings_books_open_date", realDateCheck(t.openDate)),
    check("savings_books_closed_date", realDateCheck(t.closedDate)),
    check(
      "savings_books_closed_after_open",
      sql`${t.closedDate} IS NULL OR ${t.closedDate} >= ${t.openDate}`,
    ),
    check("savings_books_payout", nonNegativeYenCheck(t.payout)),
    check("savings_books_closed_shape", sql`(${t.closedDate} IS NULL) = (${t.payout} IS NULL)`),
    check("savings_books_note", textCheck(t.note, 200)),
  ],
);

/** Điều chỉnh tay Tổng tiết kiệm (+ thêm tiền có sẵn, − rút ra dùng). */
export const savingsAdjustments = sqliteTable(
  "savings_adjustments",
  {
    id: idColumn(),
    date: date("date").notNull(),
    amount: integer("amount").notNull(),
    note: text("note"),
    idempotencyKey: text("idempotency_key").unique(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check("savings_adjustments_date", realDateCheck(t.date)),
    check("savings_adjustments_amount", yenCheck(t.amount)),
    check("savings_adjustments_note", textCheck(t.note, 200)),
    index("savings_adjustments_date_idx").on(t.date),
  ],
);

export type SavingsBookRow = typeof savingsBooks.$inferSelect;
export type SavingsAdjustmentRow = typeof savingsAdjustments.$inferSelect;

export type SavingsRateTableRow = typeof savingsRateTables.$inferSelect;
export type SavingsRateRowRow = typeof savingsRateRows.$inferSelect;
export type SavingsScenarioRow = typeof savingsScenarios.$inferSelect;
export type SavingsReminderRow = typeof savingsReminders.$inferSelect;

export const SAVINGS_TABLE_NAMES = [
  "savings_rate_tables",
  "savings_rate_rows",
  "savings_scenarios",
  "savings_reminders",
  "savings_books",
  "savings_adjustments",
] as const;
