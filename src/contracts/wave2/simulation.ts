/**
 * "Nếu mua món này?" — mô phỏng trên bản tạm, không ghi gì. Lưu chỉ khi người dùng xác nhận
 * (giao dịch chi qua `createTransaction` của Đợt 1, hoặc khoản mua dự kiến qua `savePlannedPurchase`).
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import {
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  noteSchema,
  positiveYenSchema,
} from "../primitives";
import type { BudgetPeriodRefVM } from "../view-models/budget";
import type { BalancePointVM } from "../view-models/cashflow";
import type { CategoryRef } from "../view-models/common";

export const purchaseMethodSchema = z.discriminatedUnion("kind", [
  /** Tiền mặt/ngân hàng/ví: tiền ra ở ngày mua. */
  z.object({ kind: z.literal("cash"), accountId: idSchema }),
  /** Thẻ: tiền ra ở ngày trích của kỳ sao kê chứa ngày mua; nhập tay nếu thẻ chưa có lịch. */
  z.object({
    kind: z.literal("card"),
    cardAccountId: idSchema,
    expectedPaymentDate: localDateSchema.optional(),
  }),
]);

const purchaseFields = {
  label: z.string().trim().min(1, "Nhập tên món").max(80),
  amount: positiveYenSchema,
  /** Từ hôm nay trở đi (kiểm ở server theo giờ Tokyo). */
  date: localDateSchema,
  categoryId: idSchema,
  method: purchaseMethodSchema,
};

export const simulatePurchaseInputSchema = z.object(purchaseFields);
export type SimulatePurchaseInput = z.input<typeof simulatePurchaseInputSchema>;
export type SimulatePurchaseData = z.output<typeof simulatePurchaseInputSchema>;

/** "Lưu khoản mua dự kiến": kế hoạch tiền mặt ở ngày mua, hoặc góp vào nghĩa vụ kỳ sao kê (thẻ). */
export const savePlannedPurchaseInputSchema = z.object({
  ...purchaseFields,
  idempotencyKey: idempotencyKeySchema,
  note: noteSchema,
  /** Băm kết quả mô phỏng đã xem; số liệu đổi → CONFLICT, yêu cầu xem lại. */
  simulationHash: z.string().min(16).max(128),
});
export type SavePlannedPurchaseInput = z.input<typeof savePlannedPurchaseInputSchema>;

export type SimulationMissingPart = "budget_period" | "forecast" | "card_schedule";

export interface PurchaseSimulationVM {
  budget: {
    period: BudgetPeriodRefVM;
    /** Kỳ chưa tạo → số theo hạn mức mặc định (D6a). */
    isPreview: boolean;
    category: CategoryRef;
    adjustedLimit: Yen;
    spentBefore: Yen;
    spentAfter: Yen;
    remainingBefore: Yen;
    remainingAfter: Yen;
  };
  /** Ngày tiền rời tài khoản thanh khoản (ngày mua, hoặc ngày trích thẻ). */
  cashOutDate: LocalDate;
  cardStatementKey: string | null;
  availableBefore: Yen;
  availableAfter: Yen;
  lowestBefore: { date: LocalDate; balance: Yen };
  lowestAfter: { date: LocalDate; balance: Yen };
  shortfallAfter: { amount: Yen; date: LocalDate } | null;
  /** Ngày tiền ra nằm ngoài tầm dự báo (mở cài đặt D7a). */
  beyondHorizon: boolean;
  missing: SimulationMissingPart[];
  seriesBefore: BalancePointVM[];
  seriesAfter: BalancePointVM[];
  simulationHash: string;
}
