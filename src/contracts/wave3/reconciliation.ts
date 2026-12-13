/**
 * Đối soát theo tài khoản và ngày. Chênh lệch = số dư sổ − số dư sao kê (quy ước sổ: thẻ âm = dư
 * nợ; UI cho nhập "Dư nợ theo sao kê" dương rồi đổi dấu). Khoảng là nửa mở theo D4; domain/import
 * `reconcile` nhận `to` bao gồm = `endExclusive − 1`.
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import {
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  yenSchema,
  moneyWriteBase,
} from "../primitives";
import type { AccountRef, DateRangeVM } from "../view-models/common";
import type { ReconciliationSource, ReconciliationStatus } from "./enums";

const rangeFields = {
  accountId: idSchema,
  start: localDateSchema,
  endExclusive: localDateSchema,
};

export const reconciliationQuerySchema = z
  .object({
    ...rangeFields,
    /** Số dư sao kê cuối kỳ (quy ước sổ). Bỏ trống → lấy từ cột số dư của lô nhập. */
    statementBalance: yenSchema.optional(),
    /** Nhập là "dư nợ" dương (thẻ) → đổi dấu. */
    statementBalanceIsDebt: z.boolean().default(false),
    statementOpening: yenSchema.optional(),
    batchId: idSchema.optional(),
  })
  .refine((v) => v.endExclusive > v.start, {
    message: "Khoảng không hợp lệ",
    path: ["endExclusive"],
  });
export type ReconciliationQuery = z.input<typeof reconciliationQuerySchema>;

/** "Ghi nhận đã đối soát": chênh 0 → reconciled; khác 0 → needs_review kèm ghi chú bắt buộc. */
export const saveReconciliationInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    ...rangeFields,
    idempotencyKey: idempotencyKeySchema,
    statementBalance: yenSchema,
    batchId: idSchema.optional(),
    /** Băm sổ lúc xem (từ `ReconciliationVM.bookFingerprint`); đổi → CONFLICT. */
    bookFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.endExclusive > v.start, {
    message: "Khoảng không hợp lệ",
    path: ["endExclusive"],
  });
export type SaveReconciliationInput = z.input<typeof saveReconciliationInputSchema>;

/** = `DayStatus` của domain/import. */
export type ReconcileDayStatus = "match" | "difference" | "no_statement_balance";

export interface ReconcileLineVM {
  kind: "missing_in_book" | "only_in_book" | "amount_differs" | "date_differs";
  date: LocalDate;
  statementLine: number | null;
  transactionId: string | null;
  bookAmount: Yen | null;
  statementAmount: Yen | null;
  description: string | null;
}

export interface ReconcileDayVM {
  date: LocalDate;
  opening: Yen;
  inflow: Yen;
  outflow: Yen;
  closing: Yen;
  statementClosing: Yen | null;
  statementCarriedForward: boolean;
  difference: Yen | null;
  status: ReconcileDayStatus;
  lines: ReconcileLineVM[];
}

export interface ReconciliationRecordVM {
  id: string;
  range: DateRangeVM;
  statementBalance: Yen;
  bookBalance: Yen;
  difference: Yen;
  status: ReconciliationStatus;
  source: ReconciliationSource;
  note: string | null;
  createdAt: number;
  /** Giao dịch trong khoảng đã đổi sau lần ghi nhận ("Đã đổi sau đối soát"). */
  changedSince: boolean;
}

export interface ReconciliationVM {
  account: AccountRef;
  range: DateRangeVM;
  /** Nguồn số sao kê: người nhập / cột số dư của lô nhập / chưa có. */
  statementSource: "manual" | "import" | "none";
  statementBalance: Yen | null;
  bookBalance: Yen;
  difference: Yen | null;
  openingDifference: Yen | null;
  days: ReconcileDayVM[];
  differenceDays: number;
  reconciled: boolean;
  bookFingerprint: string;
  history: ReconciliationRecordVM[];
}
