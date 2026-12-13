/**
 * Thẻ tín dụng: lịch thẻ có hiệu lực, kỳ sao kê, phân bổ khoản trả (D13.1, D13.3).
 * Tên trường trùng src/domain/planning/card-statement.ts (`CardSchedule`, `StatementObligation`).
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import { idSchema, localDateSchema, positiveYenSchema, moneyWriteBase } from "../primitives";
import type { AccountRef, DateRangeVM, PlannedItemRef } from "../view-models/common";
import { CARD_PAYMENT_MONTHS, type CardPaymentMonth } from "./enums";

/**
 * "Cài lịch thẻ": thêm phiên bản lịch áp cho các kỳ có ngày chốt ≥ `effectiveFrom`.
 * Idempotent theo UNIQUE(card, effectiveFrom). Chỉ sinh lại kế hoạch trả thẻ chưa khớp, ngày ≥
 * effectiveFrom (D13.3).
 */
export const setCardScheduleInputSchema = z
  .object({
    cardAccountId: idSchema,
    closingDay: z.number().int().min(1).max(31),
    paymentDay: z.number().int().min(1).max(31),
    paymentMonth: z.enum(CARD_PAYMENT_MONTHS),
    paymentAccountId: idSchema,
    effectiveFrom: localDateSchema,
  })
  .superRefine((v, ctx) => {
    if (v.paymentMonth === "same_month" && !(v.closingDay <= 27 && v.paymentDay > v.closingDay)) {
      ctx.addIssue({
        code: "custom",
        path: ["paymentDay"],
        message: "Trích cùng tháng cần ngày chốt ≤ 27 và ngày trích sau ngày chốt",
      });
    }
    if (v.cardAccountId === v.paymentAccountId) {
      ctx.addIssue({
        code: "custom",
        path: ["paymentAccountId"],
        message: "Chọn tài khoản trả khác thẻ",
      });
    }
  });
export type SetCardScheduleInput = z.input<typeof setCardScheduleInputSchema>;
export type SetCardScheduleData = z.output<typeof setCardScheduleInputSchema>;

/** Sửa mốc trích của riêng một kỳ (`null` = về ngày theo lịch). */
export const overrideStatementDueDateInputSchema = z.object({
  statementId: idSchema,
  paymentDueDate: localDateSchema.nullable(),
});
export type OverrideStatementDueDateInput = z.input<typeof overrideStatementDueDateInputSchema>;

/**
 * Thay toàn bộ phân bổ tay của một khoản trả. `statementId: null` = dư nợ đầu. Phần còn lại đi
 * theo FIFO. Σ ≤ số tiền khoản trả (kiểm ở tầng ghi).
 */
export const setManualPaymentAllocationsInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    paymentTransactionId: idSchema,
    allocations: z
      .array(z.object({ statementId: idSchema.nullable(), amount: positiveYenSchema }))
      .max(24),
  })
  .superRefine((v, ctx) => {
    const keys = v.allocations.map((a) => a.statementId ?? "opening");
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: "custom", path: ["allocations"], message: "Mỗi kỳ chỉ một dòng" });
    }
  });
export type SetManualPaymentAllocationsInput = z.input<
  typeof setManualPaymentAllocationsInputSchema
>;
export type SetManualPaymentAllocationsData = z.output<
  typeof setManualPaymentAllocationsInputSchema
>;

/** Liên kết một kế hoạch nhập tay có sẵn làm nguồn nghĩa vụ của kỳ (tránh hai dòng dự báo). */
export const linkStatementPlannedItemInputSchema = z.object({
  statementId: idSchema,
  plannedItemId: idSchema,
});
export type LinkStatementPlannedItemInput = z.input<typeof linkStatementPlannedItemInputSchema>;

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

export interface CardScheduleVM {
  id: string;
  closingDay: number;
  paymentDay: number;
  paymentMonth: CardPaymentMonth;
  paymentAccount: AccountRef;
  effectiveFrom: LocalDate;
  /** Xem trước hai kỳ kế tiếp theo lịch này. */
  preview: { range: DateRangeVM; closeDate: LocalDate; paymentDate: LocalDate }[];
}

/** = `SettlementStatus` của domain/planning. */
export type CardSettlementStatus = "nothing_due" | "unpaid" | "partial" | "paid";

export interface CardPaymentAllocationVM {
  /** Id giao dịch trả, hoặc `credit:<statementKey>` cho phần hoàn vượt chi. */
  paymentId: string;
  date: LocalDate | null;
  amount: Yen;
  manual: boolean;
}

export interface CardStatementVM {
  /** Id bản ghi `card_statements`; null khi kỳ chỉ được tính (chưa lưu). */
  id: string | null;
  /** Khóa kỳ = ngày chốt; `"opening"` cho dòng dư nợ đầu. */
  key: string;
  closeDate: LocalDate | null;
  range: DateRangeVM | null;
  paymentDate: LocalDate | null;
  dueDateOverridden: boolean;
  transitional: boolean;
  purchases: Yen;
  refunds: Yen;
  net: Yen;
  /** "Số phải trả kỳ sao kê". */
  due: Yen;
  paid: Yen;
  /** "Còn phải trả". */
  outstanding: Yen;
  /** false → UI ghi "Dự kiến". */
  closed: boolean;
  settlement: CardSettlementStatus;
  overdue: boolean;
  allocations: CardPaymentAllocationVM[];
  /** Nguồn nghĩa vụ duy nhất của kỳ trong dự báo. */
  plannedItem: PlannedItemRef | null;
  /** Số đã chốt và chênh phát sinh sau chốt (để đối chiếu); null khi chưa chốt. */
  closedObligation: Yen | null;
  changedSinceClose: Yen | null;
}

export interface CardOverviewVM {
  card: AccountRef;
  /** "Dư nợ hiện tại" toàn thẻ (dương = nợ). Âm → UI ghi "Số dư có" với trị tuyệt đối. */
  totalDebt: Yen;
  schedule: CardScheduleVM | null;
  scheduleHistory: CardScheduleVM[];
  /** Dư nợ đầu (nếu có) rồi các kỳ theo ngày chốt. */
  statements: CardStatementVM[];
  /** Giao dịch thẻ ngoài mọi kỳ ("mục chưa phân kỳ"). */
  unassignedCharges: { count: number; amount: Yen };
  /** Phần trả/tín dụng thừa ("Số dư có"). */
  unallocatedCredit: Yen;
}
