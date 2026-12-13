/**
 * Schema Đợt 3 (nhập CSV, quy tắc, cảnh báo, chia tiền, hoàn tiền, đối soát, khôi phục).
 * Xem `docs/wave23-data-model.md`. Chỉ THÊM bảng; thay đổi bảng Đợt 1 ghi ở
 * `docs/wave23-schema-changes.md`. Chống trùng chắc chắn theo mã ngoài dựa vào
 * UNIQUE(account_id, external_id) đã có trên `transactions` (D13.5).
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
} from "drizzle-orm/sqlite-core";
import {
  ALERT_LEVELS,
  ALERT_SCOPES,
  ALERT_THRESHOLD_TYPES,
  CATEGORY_RULE_KINDS,
  CATEGORY_RULE_MATCH_TYPES,
  COST_SHARE_KINDS,
  CSV_DELIMITERS,
  IMPORT_BATCH_STATUSES,
  IMPORT_ENCODINGS,
  IMPORT_ROW_DECISIONS,
  IMPORT_ROW_STATUSES,
  RECONCILIATION_SOURCES,
  RECONCILIATION_STATUSES,
} from "../contracts/wave3/enums";
import type { LocalDate } from "../domain/dates/local-date";
import { accounts, budgetPeriods, categories, transactionSplits, transactions } from "./schema";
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
  yenCheck,
} from "./sql-checks";

const date = (name: string) => text(name).$type<LocalDate>();
const sha256Check = (column: Parameters<typeof textCheck>[0]) =>
  sql`(${column} IS NULL OR (length(${column}) = 64 AND ${column} NOT GLOB '*[^0-9a-f]*'))`;

// ---------------------------------------------------------------------------
// Nhập CSV (D13.5)
// ---------------------------------------------------------------------------

/**
 * Hồ sơ nhập theo tài khoản: mapping cột đã lưu (JSON có `version`, kiểm bằng
 * `importMappingSchema` trong src/contracts/wave3/import.ts).
 */
export const importProfiles = sqliteTable(
  "import_profiles",
  {
    id: idColumn(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    /** `ImportMapping` (version 1) của src/domain/import/mapping.ts, gồm hasHeader/encoding/delimiter. */
    mapping: text("mapping").notNull(),
    archivedAt: integer("archived_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("import_profiles_name", textCheck(t.name, 60)),
    check(
      "import_profiles_mapping",
      sql`json_valid(${t.mapping}) AND json_type(${t.mapping}) = 'object'`,
    ),
    unique("import_profiles_account_name").on(t.accountId, t.name),
  ],
);

/**
 * Một lần nhập (lô). `idempotency_key` = sha256(nội dung file) + account_id + mapping (D13.5),
 * UNIQUE ⇒ xác nhận lại cùng file không nhập hai lần. Lô `draft` giữ kết quả kiểm để xem trước;
 * xác nhận chuyển sang `committed` trong cùng transaction với việc ghi giao dịch.
 */
export const importBatches = sqliteTable(
  "import_batches",
  {
    id: idColumn(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    profileId: text("profile_id").references(() => importProfiles.id, { onDelete: "set null" }),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    fileName: text("file_name").notNull(),
    fileSha256: text("file_sha256").notNull(),
    fileSize: integer("file_size").notNull(),
    /** Mã hóa thực dùng (kết quả `decodeCsvBytes`; `utf-8-bom` = có BOM). */
    encoding: text("encoding", { enum: IMPORT_ENCODINGS }).notNull(),
    delimiter: text("delimiter", { enum: CSV_DELIMITERS }).notNull(),
    /** Ảnh chụp mapping dùng cho lô (hồ sơ có thể đổi sau). */
    mapping: text("mapping").notNull(),
    status: text("status", { enum: IMPORT_BATCH_STATUSES }).notNull().default("draft"),
    rowCount: integer("row_count").notNull().default(0),
    importedCount: integer("imported_count").notNull().default(0),
    skippedCount: integer("skipped_count").notNull().default(0),
    errorCount: integer("error_count").notNull().default(0),
    duplicateCount: integer("duplicate_count").notNull().default(0),
    /** Khoảng ngày nghiệp vụ của các dòng hợp lệ (để mở đối soát đúng tài khoản/ngày). */
    minDate: date("min_date"),
    maxDate: date("max_date"),
    createdAt: createdAtColumn(),
    committedAt: integer("committed_at"),
  },
  (t) => [
    check("import_batches_file_name", textCheck(t.fileName, 255)),
    check("import_batches_sha", sha256Check(t.fileSha256)),
    check("import_batches_file_size", intRangeCheck(t.fileSize, 0, 50_000_000)),
    check("import_batches_encoding", enumCheck(t.encoding, IMPORT_ENCODINGS)),
    // `;` và tab viết bằng char(): drizzle-kit cắt chuỗi CHECK tại dấu `;`.
    check("import_batches_delimiter", sql`${t.delimiter} IN (',', char(59), char(9))`),
    check(
      "import_batches_mapping",
      sql`json_valid(${t.mapping}) AND json_type(${t.mapping}) = 'object'`,
    ),
    check("import_batches_status", enumCheck(t.status, IMPORT_BATCH_STATUSES)),
    check("import_batches_row_count", intRangeCheck(t.rowCount, 0, 1_000_000)),
    check("import_batches_imported", intRangeCheck(t.importedCount, 0, 1_000_000)),
    check("import_batches_skipped", intRangeCheck(t.skippedCount, 0, 1_000_000)),
    check("import_batches_errors", intRangeCheck(t.errorCount, 0, 1_000_000)),
    check("import_batches_duplicates", intRangeCheck(t.duplicateCount, 0, 1_000_000)),
    check("import_batches_counts", sql`${t.importedCount} + ${t.skippedCount} <= ${t.rowCount}`),
    check("import_batches_min_date", realDateCheck(t.minDate)),
    check("import_batches_max_date", realDateCheck(t.maxDate)),
    check(
      "import_batches_committed",
      sql`(${t.status} = 'committed') = (${t.committedAt} IS NOT NULL)`,
    ),
    index("import_batches_account_idx").on(t.accountId, t.createdAt),
  ],
);

/**
 * Một dòng của file sau khi đọc + kiểm. Lưu ô gốc (`raw`) để xem đối chiếu; giá trị đã phân tích
 * có thể NULL khi dòng lỗi. `transaction_id` UNIQUE: mỗi giao dịch sinh từ đúng một dòng.
 */
export const importRows = sqliteTable(
  "import_rows",
  {
    id: idColumn(),
    batchId: text("batch_id")
      .notNull()
      .references(() => importBatches.id, { onDelete: "cascade" }),
    /** Dòng vật lý nơi bản ghi bắt đầu (`CsvRecord.line`, 1 = dòng đầu kể cả tiêu đề). */
    line: integer("line").notNull(),
    raw: text("raw").notNull(),
    date: date("date"),
    /** Có dấu theo tác động lên tài khoản: âm = tiền ra, dương = tiền vào. */
    signedAmount: integer("signed_amount"),
    description: text("description"),
    externalId: text("external_id"),
    note: text("note"),
    /** Chữ danh mục trong tệp (`ImportedRow.categoryName`), backend tự ánh xạ sang category_id. */
    categoryName: text("category_name"),
    /** Số dư theo sao kê sau dòng này (`ImportedRow.balance`) — dùng cho đối soát. */
    balance: integer("balance"),
    fingerprint: text("fingerprint"),
    suggestedCategoryId: text("suggested_category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    suggestedByRuleId: text("suggested_by_rule_id").references(() => categoryRules.id, {
      onDelete: "set null",
    }),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "restrict" }),
    status: text("status", { enum: IMPORT_ROW_STATUSES }).notNull(),
    /** JSON mảng `RowIssue` (`{ line, column, field, code, value, message }`). */
    errors: text("errors").notNull().default("[]"),
    /** Giao dịch đã có bị nghi/khớp trùng. */
    duplicateOfTransactionId: text("duplicate_of_transaction_id").references(
      () => transactions.id,
      { onDelete: "set null" },
    ),
    /** Dòng khác trong cùng file bị trùng (`DuplicateMatch` nguồn `file`). */
    duplicateOfLine: integer("duplicate_of_line"),
    decision: text("decision", { enum: IMPORT_ROW_DECISIONS }),
    transactionId: text("transaction_id")
      .unique()
      .references(() => transactions.id, { onDelete: "set null" }),
  },
  (t) => [
    check("import_rows_line", intRangeCheck(t.line, 1, 10_000_000)),
    check("import_rows_raw", sql`json_valid(${t.raw}) AND json_type(${t.raw}) = 'array'`),
    check("import_rows_date", realDateCheck(t.date)),
    check("import_rows_amount", yenCheck(t.signedAmount)),
    check("import_rows_amount_nonzero", sql`${t.signedAmount} IS NULL OR ${t.signedAmount} <> 0`),
    check("import_rows_balance", yenCheck(t.balance)),
    check("import_rows_note", sql`${t.note} IS NULL OR length(${t.note}) <= 500`),
    check(
      "import_rows_category_name",
      sql`${t.categoryName} IS NULL OR length(${t.categoryName}) <= 100`,
    ),
    check(
      "import_rows_description",
      sql`${t.description} IS NULL OR length(${t.description}) <= 500`,
    ),
    check(
      "import_rows_external_id",
      sql`${t.externalId} IS NULL OR length(${t.externalId}) BETWEEN 1 AND 200`,
    ),
    check("import_rows_status", enumCheck(t.status, IMPORT_ROW_STATUSES)),
    check("import_rows_decision", enumCheck(t.decision, IMPORT_ROW_DECISIONS)),
    check("import_rows_errors", sql`json_valid(${t.errors}) AND json_type(${t.errors}) = 'array'`),
    check(
      "import_rows_error_shape",
      sql`(${t.status} = 'error') = (json_array_length(${t.errors}) > 0)`,
    ),
    check(
      "import_rows_valid_has_values",
      sql`${t.status} = 'error' OR (${t.date} IS NOT NULL AND ${t.signedAmount} IS NOT NULL)`,
    ),
    check(
      "import_rows_error_not_imported",
      sql`${t.status} <> 'error' OR ((${t.decision} IS NULL OR ${t.decision} = 'skip') AND ${t.transactionId} IS NULL)`,
    ),
    check(
      "import_rows_keep_both_only_for_suspects",
      sql`${t.decision} IS NOT 'keep_both' OR ${t.status} = 'possible_duplicate'`,
    ),
    check("import_rows_dup_line", isIntegerCheck(t.duplicateOfLine)),
    unique("import_rows_batch_line").on(t.batchId, t.line),
    index("import_rows_fingerprint_idx").on(t.fingerprint),
  ],
);

// ---------------------------------------------------------------------------
// Quy tắc gợi ý danh mục, ngưỡng cảnh báo
// ---------------------------------------------------------------------------

/**
 * Quy tắc theo tên giao dịch, ưu tiên `priority` nhỏ trước (trên xuống). So sau khi chuẩn hóa
 * NFKC + bỏ khoảng trắng thừa + không phân biệt hoa thường, giữ dấu tiếng Việt.
 * `regex` ≤ 80 ký tự (`MAX_PATTERN_LENGTH`); mẫu nguy hiểm bị `validateRegexPattern` của domain/import chặn.
 */
export const categoryRules = sqliteTable(
  "category_rules",
  {
    id: idColumn(),
    name: text("name").notNull(),
    matchType: text("match_type", { enum: CATEGORY_RULE_MATCH_TYPES }).notNull(),
    pattern: text("pattern").notNull(),
    /** Quy tắc loại `category`: danh mục gợi ý; loại `transfer`: NULL. */
    categoryId: text("category_id").references(() => categories.id, { onDelete: "restrict" }),
    /** `category` (mặc định) hoặc `transfer` (gợi ý chuyển nội bộ tới `transfer_account_id`). */
    kind: text("kind", { enum: CATEGORY_RULE_KINDS }).notNull().default("category"),
    /** Tài khoản đối ứng của quy tắc `transfer` (trả thẻ → thẻ, nạp PASMO → ví). */
    transferAccountId: text("transfer_account_id").references(() => accounts.id, {
      onDelete: "cascade",
    }),
    /** NULL = áp dụng mọi tài khoản. */
    accountId: text("account_id").references(() => accounts.id, { onDelete: "cascade" }),
    priority: integer("priority").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("category_rules_name", textCheck(t.name, 60)),
    check("category_rules_match_type", enumCheck(t.matchType, CATEGORY_RULE_MATCH_TYPES)),
    check("category_rules_pattern", textCheck(t.pattern, 200)),
    check(
      "category_rules_regex_length",
      sql`${t.matchType} <> 'regex' OR length(${t.pattern}) <= 80`,
    ),
    check("category_rules_kind", enumCheck(t.kind, CATEGORY_RULE_KINDS)),
    check(
      "category_rules_kind_shape",
      sql`(${t.kind} = 'category' AND ${t.categoryId} IS NOT NULL AND ${t.transferAccountId} IS NULL)
        OR (${t.kind} = 'transfer' AND ${t.categoryId} IS NULL AND ${t.transferAccountId} IS NOT NULL)`,
    ),
    check("category_rules_priority", intRangeCheck(t.priority, 0, 100_000)),
    check("category_rules_enabled", boolCheck(t.enabled)),
    index("category_rules_priority_idx").on(t.priority),
  ],
);

/** Ngưỡng cảnh báo theo danh mục hoặc tổng ngân sách, trên kỳ ngân sách (D4a). */
export const alertThresholds = sqliteTable(
  "alert_thresholds",
  {
    id: idColumn(),
    scope: text("scope", { enum: ALERT_SCOPES }).notNull(),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "restrict" }),
    thresholdType: text("threshold_type", { enum: ALERT_THRESHOLD_TYPES }).notNull(),
    /** percent: 1–1000 (%); amount: yên > 0. */
    value: integer("value").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("alert_thresholds_scope", enumCheck(t.scope, ALERT_SCOPES)),
    check(
      "alert_thresholds_scope_shape",
      sql`(${t.scope} = 'category') = (${t.categoryId} IS NOT NULL)`,
    ),
    check("alert_thresholds_type", enumCheck(t.thresholdType, ALERT_THRESHOLD_TYPES)),
    // Ngưỡng dòng tiền là số dư tối thiểu (yên), không có dạng %.
    check(
      "alert_thresholds_cashflow_amount",
      sql`${t.scope} <> 'cashflow' OR ${t.thresholdType} = 'amount'`,
    ),
    check(
      "alert_thresholds_value",
      sql`(${t.thresholdType} = 'percent' AND typeof(${t.value}) = 'integer' AND ${t.value} BETWEEN 1 AND 1000)
        OR (${t.thresholdType} = 'amount' AND ${positiveYenCheck(t.value)} AND ${t.value} IS NOT NULL)`,
    ),
    check("alert_thresholds_enabled", boolCheck(t.enabled)),
    uniqueIndex("alert_thresholds_unique_category")
      .on(t.categoryId, t.thresholdType, t.value)
      .where(sql`${t.categoryId} IS NOT NULL`),
    uniqueIndex("alert_thresholds_unique_total")
      .on(t.scope, t.thresholdType, t.value)
      .where(sql`${t.categoryId} IS NULL`),
  ],
);

/**
 * Trạng thái cảnh báo theo (ngưỡng, kỳ): một dòng mỗi cặp, cập nhật khi số liệu đổi.
 * Lưu để hiển thị "thời điểm đạt ngưỡng"; giá trị hiện tại vẫn tính lại từ engine ngân sách.
 */
export const alertEvents = sqliteTable(
  "alert_events",
  {
    id: idColumn(),
    thresholdId: text("threshold_id")
      .notNull()
      .references(() => alertThresholds.id, { onDelete: "cascade" }),
    periodId: text("period_id")
      .notNull()
      .references(() => budgetPeriods.id, { onDelete: "cascade" }),
    level: text("level", { enum: ALERT_LEVELS }).notNull(),
    spentAtTrigger: integer("spent_at_trigger").notNull(),
    limitAtTrigger: integer("limit_at_trigger"),
    firstReachedAt: integer("first_reached_at").notNull(),
    updatedAt: updatedAtColumn(),
    dismissedAt: integer("dismissed_at"),
  },
  (t) => [
    check("alert_events_level", enumCheck(t.level, ALERT_LEVELS)),
    check("alert_events_spent", yenCheck(t.spentAtTrigger)),
    check("alert_events_limit", yenCheck(t.limitAtTrigger)),
    check("alert_events_first", isIntegerCheck(t.firstReachedAt)),
    unique("alert_events_threshold_period").on(t.thresholdId, t.periodId),
  ],
);

// ---------------------------------------------------------------------------
// Chi hộ, chia tiền, khoản nhận lại; liên kết hoàn tiền
// ---------------------------------------------------------------------------

/** Người tham gia (tên ngắn tùy ý, dữ liệu do chủ sở hữu nhập). */
export const people = sqliteTable(
  "people",
  {
    id: idColumn(),
    name: text("name").notNull(),
    archivedAt: integer("archived_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [check("people_name", textCheck(t.name, 40))],
);

/**
 * Chia một dòng chi (dòng tách của giao dịch `expense`). `total_amount` = số của dòng được chia;
 * `my_share` + Σ phần người tham gia = `total_amount` (kiểm ở tầng ghi, cùng transaction).
 * Một dòng tách chỉ được chia một lần.
 */
export const costShares = sqliteTable(
  "cost_shares",
  {
    id: idColumn(),
    kind: text("kind", { enum: COST_SHARE_KINDS }).notNull(),
    transactionId: text("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    splitId: text("split_id")
      .notNull()
      .unique()
      .references(() => transactionSplits.id, { onDelete: "cascade" }),
    totalAmount: integer("total_amount").notNull(),
    myShare: integer("my_share").notNull(),
    note: text("note"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("cost_shares_kind", enumCheck(t.kind, COST_SHARE_KINDS)),
    check("cost_shares_total", positiveYenCheck(t.totalAmount)),
    check("cost_shares_my_share", nonNegativeYenCheck(t.myShare)),
    check("cost_shares_my_share_le_total", sql`${t.myShare} <= ${t.totalAmount}`),
    check("cost_shares_split_has_my_share", sql`${t.kind} = 'paid_for_others' OR ${t.myShare} > 0`),
  ],
);

/** Phần của từng người trong một lần chia. */
export const costShareParticipants = sqliteTable(
  "cost_share_participants",
  {
    id: idColumn(),
    costShareId: text("cost_share_id")
      .notNull()
      .references(() => costShares.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "restrict" }),
    amount: integer("amount").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    check("cost_share_participants_amount", positiveYenCheck(t.amount)),
    check("cost_share_participants_sort", intRangeCheck(t.sortOrder, 0, 1000)),
    unique("cost_share_participants_share_person").on(t.costShareId, t.personId),
  ],
);

/**
 * Khoản nhận lại: một phần của giao dịch thu (`income`) trả cho phần của một người.
 * Nhận từng phần được; Σ theo người ≤ phần của họ, Σ theo giao dịch thu ≤ số giao dịch (tầng ghi).
 */
export const reimbursementLinks = sqliteTable(
  "reimbursement_links",
  {
    id: idColumn(),
    incomeTransactionId: text("income_transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    participantId: text("participant_id")
      .notNull()
      .references(() => costShareParticipants.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check("reimbursement_links_amount", positiveYenCheck(t.amount)),
    unique("reimbursement_links_income_participant").on(t.incomeTransactionId, t.participantId),
  ],
);

/**
 * Liên kết hoàn tiền ↔ giao dịch gốc (D13.4: ngân sách dùng ngày hoàn; báo cáo "phần tôi thực sự
 * chịu" quy về giao dịch gốc). Hoàn từng phần nhiều lần được; có thể chỉ rõ dòng tách gốc.
 * Σ hoàn theo dòng gốc ≤ số dòng gốc (tầng ghi). Thay cho cột `transactions.refund_of_transaction_id`.
 */
export const refundLinks = sqliteTable(
  "refund_links",
  {
    id: idColumn(),
    refundTransactionId: text("refund_transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    originalTransactionId: text("original_transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "restrict" }),
    originalSplitId: text("original_split_id").references(() => transactionSplits.id, {
      onDelete: "set null",
    }),
    amount: integer("amount").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check("refund_links_amount", positiveYenCheck(t.amount)),
    check("refund_links_not_self", sql`${t.refundTransactionId} <> ${t.originalTransactionId}`),
    uniqueIndex("refund_links_refund_split")
      .on(t.refundTransactionId, t.originalSplitId)
      .where(sql`${t.originalSplitId} IS NOT NULL`),
    uniqueIndex("refund_links_refund_original_whole")
      .on(t.refundTransactionId, t.originalTransactionId)
      .where(sql`${t.originalSplitId} IS NULL`),
    index("refund_links_original_idx").on(t.originalTransactionId),
  ],
);

// ---------------------------------------------------------------------------
// Đối soát, khôi phục
// ---------------------------------------------------------------------------

/**
 * Một lần ghi nhận đối soát `[start, end_exclusive)` cho một tài khoản. Số dư theo quy ước sổ
 * (thẻ: âm = dư nợ). `book_fingerprint` = băm các giao dịch trong khoảng lúc đối soát; khác về sau
 * → "Đã đổi sau đối soát".
 */
export const reconciliations = sqliteTable(
  "reconciliations",
  {
    id: idColumn(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    start: date("start").notNull(),
    endExclusive: date("end_exclusive").notNull(),
    statementBalance: integer("statement_balance").notNull(),
    bookBalance: integer("book_balance").notNull(),
    /** = book − statement. */
    difference: integer("difference").notNull(),
    status: text("status", { enum: RECONCILIATION_STATUSES }).notNull(),
    source: text("source", { enum: RECONCILIATION_SOURCES }).notNull(),
    batchId: text("batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    bookFingerprint: text("book_fingerprint").notNull(),
    note: text("note"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check("reconciliations_start", realDateCheck(t.start)),
    check("reconciliations_end", realDateCheck(t.endExclusive)),
    check("reconciliations_order", sql`${t.endExclusive} > ${t.start}`),
    check("reconciliations_statement", yenCheck(t.statementBalance)),
    check("reconciliations_book", yenCheck(t.bookBalance)),
    check("reconciliations_difference", yenCheck(t.difference)),
    check(
      "reconciliations_difference_value",
      sql`${t.difference} = ${t.bookBalance} - ${t.statementBalance}`,
    ),
    check("reconciliations_status", enumCheck(t.status, RECONCILIATION_STATUSES)),
    check(
      "reconciliations_reconciled_zero",
      sql`${t.status} = 'needs_review' OR ${t.difference} = 0`,
    ),
    check("reconciliations_source", enumCheck(t.source, RECONCILIATION_SOURCES)),
    check(
      "reconciliations_source_batch",
      sql`(${t.source} = 'import') = (${t.batchId} IS NOT NULL)`,
    ),
    check("reconciliations_fingerprint", sha256Check(t.bookFingerprint)),
    check("reconciliations_note", sql`${t.note} IS NULL OR length(${t.note}) <= 1000`),
    index("reconciliations_account_idx").on(t.accountId, t.endExclusive),
  ],
);

/**
 * Nhật ký khôi phục (D13.6). `idempotency_key` UNIQUE ⇒ bấm "Xác nhận khôi phục" hai lần chỉ chạy
 * một lần. Bảng này KHÔNG nằm trong bản sao lưu và không bị khôi phục ghi đè.
 */
export const restoreRuns = sqliteTable(
  "restore_runs",
  {
    id: idColumn(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    fileSha256: text("file_sha256").notNull(),
    fileSchemaVersion: integer("file_schema_version").notNull(),
    appSchemaVersion: integer("app_schema_version").notNull(),
    /** JSON `{ [table]: count }` sau khôi phục. */
    counts: text("counts").notNull(),
    restoredAt: integer("restored_at").notNull(),
  },
  (t) => [
    check("restore_runs_sha", sha256Check(t.fileSha256)),
    check("restore_runs_file_version", intRangeCheck(t.fileSchemaVersion, 1, 1000)),
    check("restore_runs_app_version", intRangeCheck(t.appSchemaVersion, 1, 1000)),
    check("restore_runs_version_supported", sql`${t.fileSchemaVersion} <= ${t.appSchemaVersion}`),
    check("restore_runs_counts", sql`${jsonCheck(t.counts)} AND json_type(${t.counts}) = 'object'`),
    check("restore_runs_restored_at", isIntegerCheck(t.restoredAt)),
  ],
);

export const IMPORT_TABLE_NAMES = [
  "import_profiles",
  "import_batches",
  "import_rows",
  "category_rules",
  "alert_thresholds",
  "alert_events",
  "people",
  "cost_shares",
  "cost_share_participants",
  "reimbursement_links",
  "refund_links",
  "reconciliations",
  "restore_runs",
] as const;

export type ImportProfileRow = typeof importProfiles.$inferSelect;
export type ImportBatchRow = typeof importBatches.$inferSelect;
export type ImportRowRow = typeof importRows.$inferSelect;
export type CategoryRuleRow = typeof categoryRules.$inferSelect;
export type AlertThresholdRow = typeof alertThresholds.$inferSelect;
export type AlertEventRow = typeof alertEvents.$inferSelect;
export type PersonRow = typeof people.$inferSelect;
export type CostShareRow = typeof costShares.$inferSelect;
export type CostShareParticipantRow = typeof costShareParticipants.$inferSelect;
export type ReimbursementLinkRow = typeof reimbursementLinks.$inferSelect;
export type RefundLinkRow = typeof refundLinks.$inferSelect;
export type ReconciliationRow = typeof reconciliations.$inferSelect;
export type RestoreRunRow = typeof restoreRuns.$inferSelect;
