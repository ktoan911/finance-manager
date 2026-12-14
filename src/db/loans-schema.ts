/**
 * Schema cho vay / đang nợ (D27, migration 0017). Quy ước như `planning-schema.ts`.
 *
 * - Mỗi khoản = một tài khoản đặc biệt (`accounts.type ∈ {loan_receivable, loan_payable}`) +
 *   một dòng `loans` (1–1 qua `account_id` UNIQUE). Số còn lại là số dư tài khoản vay (suy từ sổ
 *   cái), nên bảng này KHÔNG có cột tiền gốc hay trạng thái: trạng thái tính khi đọc (D19).
 * - Bên kia: người (`person_id` → `people`) hoặc tên tổ chức (`counterparty_name`), đúng một.
 * - Hạn trả: không có, một ngày (`due_date`), hoặc lịch trả góp (`installment_*`, đủ cả ba cột).
 * - `settlement_account_id`: tài khoản thật mặc định để trả/nhận trả và để dự báo dòng tiền.
 */
import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { LocalDate } from "../domain/dates/local-date";
import { people } from "./import-schema";
import { accounts } from "./schema";
import {
  createdAtColumn,
  idColumn,
  intRangeCheck,
  positiveYenCheck,
  realDateCheck,
  textCheck,
  updatedAtColumn,
} from "./sql-checks";

const date = (name: string) => text(name).$type<LocalDate>();

export const loans = sqliteTable(
  "loans",
  {
    id: idColumn(),
    accountId: text("account_id")
      .notNull()
      .unique()
      .references(() => accounts.id, { onDelete: "restrict" }),
    personId: text("person_id").references(() => people.id, { onDelete: "restrict" }),
    counterpartyName: text("counterparty_name"),
    startDate: date("start_date").notNull(),
    dueDate: date("due_date"),
    installmentAmount: integer("installment_amount"),
    installmentFirstDate: date("installment_first_date"),
    installmentIntervalMonths: integer("installment_interval_months"),
    settlementAccountId: text("settlement_account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "restrict" }),
    note: text("note"),
    /** D5: UUID do client tạo khi tạo khoản; gửi lại trả bản gốc. */
    idempotencyKey: text("idempotency_key").unique(),
    archivedAt: integer("archived_at"),
    /**
     * D27 (0019): xóa khoản nhập nhầm = xóa mềm. Giao dịch đưa/nhận tiền vay bị xóa mềm cùng mốc
     * `deleted_at` này, nên "Hoàn tác" khôi phục đúng các giao dịch đó.
     */
    deletedAt: integer("deleted_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("loans_counterparty", sql`(${t.personId} IS NULL) <> (${t.counterpartyName} IS NULL)`),
    check("loans_counterparty_name", textCheck(t.counterpartyName, 40)),
    check("loans_start_date", realDateCheck(t.startDate)),
    check("loans_due_date", realDateCheck(t.dueDate)),
    check("loans_due_after_start", sql`${t.dueDate} IS NULL OR ${t.dueDate} >= ${t.startDate}`),
    check("loans_installment_amount", positiveYenCheck(t.installmentAmount)),
    check("loans_installment_first_date", realDateCheck(t.installmentFirstDate)),
    check("loans_installment_interval", intRangeCheck(t.installmentIntervalMonths, 1, 12)),
    check(
      "loans_installment_shape",
      sql`(${t.installmentAmount} IS NULL AND ${t.installmentFirstDate} IS NULL AND ${t.installmentIntervalMonths} IS NULL)
        OR (${t.installmentAmount} IS NOT NULL AND ${t.installmentFirstDate} IS NOT NULL AND ${t.installmentIntervalMonths} IS NOT NULL
          AND ${t.installmentFirstDate} >= ${t.startDate})`,
    ),
    check("loans_one_schedule", sql`${t.dueDate} IS NULL OR ${t.installmentAmount} IS NULL`),
    check("loans_note", textCheck(t.note, 500)),
    check("loans_distinct_accounts", sql`${t.settlementAccountId} <> ${t.accountId}`),
    index("loans_person_idx").on(t.personId),
  ],
);

export const LOANS_TABLE_NAMES = ["loans"] as const;

export type LoanRow = typeof loans.$inferSelect;
export type NewLoanRow = typeof loans.$inferInsert;
