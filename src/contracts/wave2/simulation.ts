/**
 * "Nếu mua món này?" — mô phỏng trên bản tạm, không ghi gì. Trùng `PurchaseDraft`/`PurchaseSimulation`
 * của src/domain/planning/purchase-simulation.ts. Lưu chỉ khi người dùng xác nhận
 * (giao dịch chi qua `createTransaction` của Đợt 1, hoặc khoản mua dự kiến qua `savePlannedPurchase`).
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import {
  moneyWriteBase,
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  noteSchema,
  positiveYenSchema,
} from "../primitives";
import type { BudgetPeriodRefVM } from "../view-models/budget";
import type { BalancePointVM } from "../view-models/cashflow";
import type { PurchaseDateAdvice } from "@/domain/automation";
import type { CategoryRef } from "../view-models/common";

export const purchaseMethodSchema = z.discriminatedUnion("kind", [
  /** Tiền mặt/ngân hàng/ví: tiền ra ở ngày mua. */
  z.object({ kind: z.literal("cash"), accountId: idSchema }),
  /** Thẻ: tiền ra ở ngày trích của kỳ sao kê chứa ngày mua; nhập tay nếu thẻ chưa có lịch. */
  z.object({
    kind: z.literal("card"),
    cardAccountId: idSchema,
    /** Ngày trích nhập tay (thay ngày tính từ lịch thẻ). */
    paymentDate: localDateSchema.nullish(),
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
  ...moneyWriteBase.shape,
  ...purchaseFields,
  idempotencyKey: idempotencyKeySchema,
  note: noteSchema,
  /** Băm kết quả mô phỏng đã xem; số liệu đổi → CONFLICT, yêu cầu xem lại. */
  simulationHash: z.string().min(16).max(128),
});
export type SavePlannedPurchaseInput = z.input<typeof savePlannedPurchaseInputSchema>;

/** = `SimulationGap` của domain/planning. */
export type SimulationGap = "no_forecast" | "no_budget_period" | "missing_card_schedule";

export interface PurchaseSimulationVM {
  /** null khi không tính được (gap `no_budget_period`). */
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
    overBudgetAfter: boolean;
  } | null;
  /** Ngày tiền rời tài khoản thanh khoản (ngày mua, hoặc ngày trích thẻ); null nếu chưa tính được. */
  outflowDate: LocalDate | null;
  cardStatementKey: string | null;
  availableBefore: Yen;
  availableAfter: Yen | null;
  lowestBefore: { date: LocalDate; balance: Yen } | null;
  lowestAfter: { date: LocalDate; balance: Yen } | null;
  /** Ngày đầu tiên số dư dự báo xuống dưới 0, trước/sau. */
  firstNegative: { before: LocalDate | null; after: LocalDate | null } | null;
  shortfallAfter: { amount: Yen; date: LocalDate } | null;
  /** Ngày tiền ra nằm ngoài tầm dự báo (mở cài đặt D7a). */
  outsideHorizon: boolean;
  gaps: SimulationGap[];
  seriesBefore: BalancePointVM[];
  seriesAfter: BalancePointVM[];
  /**
   * D51 · C4: gợi ý ngày mua (chỉ khi trả bằng tiền mặt/ngân hàng/ví và đang bật). Mức an toàn =
   * dự phòng trong Cài đặt.
   */
  dateAdvice?: PurchaseDateAdvice | null;
  simulationHash: string;
}
