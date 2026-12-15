/**
 * D39: "Nhận lương" — mỗi kỳ lương một lần:
 *  1. Dồn về Tiết kiệm tự do: chốt kỳ trước (mọi phần dư hạn mức về "Chưa phân bổ" kỳ mới) và nhả
 *     hết tiền đang giữ trong các quỹ mục tiêu.
 *  2. Hỏi: lương thực nhận, khoản lớn tháng này, muốn để dành bao nhiêu, danh mục muốn siết/nới.
 *  3. Bộ tính tư vấn (biến thể "Theo mục tiêu") chia hạn mức từng danh mục + nạp quỹ; AI chỉ giải
 *     thích. Người dùng sửa số rồi Áp dụng. Phần chưa chia nằm lại Tiết kiệm tự do.
 *
 * Query `getPayday()`; action `paydaySweep`, `planPayday`, `explainPaydayPlan`, `applyPayday`.
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import {
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  moneyWriteBase,
  nonNegativeYenSchema,
  positiveYenSchema,
} from "./primitives";

export const PAYDAY_TIGHTEN_FACTOR = 0.85;
export const PAYDAY_LOOSEN_FACTOR = 1.15;
export const PAYDAY_MAX_SPECIAL = 10;

export interface PaydayPeriodVM {
  start: LocalDate;
  endExclusive: LocalDate;
  /** Kỳ đích là kỳ kế (bấm trước ngày lương ≤ 3 ngày, ví dụ lương về sớm vì cuối tuần). */
  isNext: boolean;
}

export interface PaydayVM {
  today: LocalDate;
  target: PaydayPeriodVM;
  sweep: {
    /** Đã dồn trong kỳ đích (lần gần nhất, ms). */
    doneAt: number | null;
    previous: {
      start: LocalDate;
      endExclusive: LocalDate;
      /** Đã chốt (trước hoặc bởi lần dồn). */
      closed: boolean;
      /** Đã hết kỳ, chốt được ngay. */
      canClose: boolean;
      leftovers: { categoryId: string; name: string; amount: Yen }[];
      leftoverTotal: Yen;
      /** D41: danh mục kỳ trước còn âm (chi lố, để âm tới kỳ lương). `amount` > 0. */
      overspent: { categoryId: string; name: string; amount: Yen }[];
    } | null;
    /** D41: lựa chọn đã lưu ở lần dồn trước (trừ vào tháng này). */
    deductions: { categoryId: string; name: string; amount: Yen }[];
    goals: { goalId: string; name: string; held: Yen }[];
    goalsTotal: Yen;
    poolNow: Yen;
    /** Tiết kiệm tự do sau khi dồn (nhả quỹ cộng thẳng vào). */
    poolAfter: Yen;
  };
  prefill: {
    income: Yen;
    incomeSource: "actual" | "planned" | "mixed" | "history" | "none";
    /** Gợi ý để dành: lần trước, hoặc 20 % thu nhập. */
    savings: Yen;
  };
  categories: {
    id: string;
    name: string;
    bucket: "fixed" | "essential" | "flexible";
    /** Chi kỳ gần nhất / trung vị lịch sử (0 nếu chưa có). */
    last: Yen;
    median: Yen;
  }[];
  goals: { id: string; name: string; targetAmount: Yen | null; targetDate: LocalDate | null }[];
  /** Lần áp dụng gần nhất cho kỳ đích. */
  appliedAt: number | null;
  currency: "JPY" | "VND";
}

export const paydaySweepInputSchema = z.object({
  ...moneyWriteBase.shape,
  idempotencyKey: idempotencyKeySchema,
  targetPeriodStart: localDateSchema,
  /** Nhả cả tiền đang giữ trong quỹ mục tiêu (mặc định có). */
  includeGoals: z.boolean().default(true),
  /**
   * D41: danh mục kỳ trước chi lố — `savings` = coi như rút Tiết kiệm tự do bù (không ghi gì vì
   * phần lố đã trừ lúc chi), `next` = trừ vào hạn mức danh mục đó ở tháng này (sau khi chia).
   */
  overspent: z
    .array(z.object({ categoryId: idSchema, mode: z.enum(["savings", "next"]) }))
    .max(100)
    .default([]),
});
export type PaydaySweepInput = z.input<typeof paydaySweepInputSchema>;

export interface PaydaySweepResult {
  closedPrevious: boolean;
  /** D41: phần chi lố sẽ trừ vào tháng này (ghi khi Áp dụng). */
  deductions: { categoryId: string; name: string; amount: Yen }[];
  leftoverTotal: Yen;
  goalsReleased: { goalId: string; name: string; amount: Yen }[];
  poolBefore: Yen;
  poolAfter: Yen;
}

const specialItemSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên khoản").max(60),
  amount: positiveYenSchema,
  categoryId: idSchema.nullable().default(null),
});

export const paydayAnswersSchema = z.object({
  targetPeriodStart: localDateSchema,
  income: positiveYenSchema,
  specialItems: z.array(specialItemSchema).max(PAYDAY_MAX_SPECIAL).default([]),
  savings: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("amount"), amount: nonNegativeYenSchema }),
    z.object({ mode: z.literal("percent"), percent: z.number().min(0).max(90) }),
  ]),
  adjustments: z
    .array(z.object({ categoryId: idSchema, direction: z.enum(["tighten", "loosen"]) }))
    .max(100)
    .default([]),
});
export type PaydayAnswers = z.input<typeof paydayAnswersSchema>;
export type PaydayAnswersData = z.output<typeof paydayAnswersSchema>;

export interface PaydayPlanLineVM {
  categoryId: string;
  name: string;
  bucket: "fixed" | "essential" | "flexible";
  last: Yen;
  median: Yen;
  proposed: Yen;
  special: Yen;
  adjustment: "tighten" | "loosen" | null;
  reason: string | null;
  /** D40: tháng trước đã "ứng" của danh mục này ở kỳ đích (tháng này nhịn): trừ vào hạn mức. */
  advancedOut: Yen;
  /** D41: chi lố tháng trước chọn "trừ vào tháng này" (trừ khi Áp dụng). */
  overspendDeduct: Yen;
}

export interface PaydayPlanVM {
  target: PaydayPeriodVM;
  income: Yen;
  desiredSavings: Yen;
  categories: PaydayPlanLineVM[];
  goals: { goalId: string; name: string; proposed: Yen; neededPerPeriod: Yen }[];
  /** Khoản lớn không gắn danh mục: hạn mức danh mục "Khoản đặc biệt tháng này". */
  uncategorizedSpecial: Yen;
  debtTotal: Yen;
  limitsTotal: Yen;
  goalsTotal: Yen;
  /** Thu nhập − hạn mức − nạp quỹ − trả nợ: phần nằm lại Tiết kiệm tự do. */
  toFreeSavings: Yen;
  feasible: boolean;
  notes: string[];
}

export const applyPaydayInputSchema = z.object({
  ...moneyWriteBase.shape,
  idempotencyKey: idempotencyKeySchema,
  answers: paydayAnswersSchema,
  /** Số người dùng sửa trong bảng (ghi đè số đề xuất). */
  edits: z
    .object({
      categories: z
        .array(z.object({ categoryId: idSchema, amount: nonNegativeYenSchema }))
        .max(200)
        .default([]),
      goals: z
        .array(z.object({ goalId: idSchema, amount: nonNegativeYenSchema }))
        .max(50)
        .default([]),
      uncategorizedSpecial: nonNegativeYenSchema.optional(),
    })
    .default({ categories: [], goals: [] }),
});
export type ApplyPaydayInput = z.input<typeof applyPaydayInputSchema>;

export interface ApplyPaydayResult {
  periodStart: LocalDate;
  /** D41: tổng chi lố tháng trước đã trừ vào hạn mức tháng này. */
  overspendDeducted: Yen;
  allocationsChanged: number;
  goalsHeld: Yen;
  /** Quỹ chưa nạp đủ vì "Chưa phân bổ" chưa có tiền; nạp dần khi có. */
  goalsPending: Yen;
  toFreeSavings: Yen;
  poolAfter: Yen;
}

export interface PaydayExplanation {
  summary: string;
  tips: string[];
  source: "ai" | "rules";
}
