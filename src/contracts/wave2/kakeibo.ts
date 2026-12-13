/** Kakeibo: câu hỏi phản tư + ghi chú cuối kỳ (`period_reflections`). Ghi được cả kỳ đã chốt. */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import { localDateSchema, nonNegativeYenSchema } from "../primitives";
import type { BudgetPeriodRefVM } from "../view-models/budget";

/**
 * Khóa câu hỏi (ổn định, lưu trong JSON `answers`). Nhãn tiếng Việt lấy từ copy thiết kế;
 * domain/planning có thể thêm câu hỏi mới bằng khóa mới (khóa lạ vẫn được giữ khi đọc).
 */
export const KAKEIBO_QUESTION_KEYS = [
  "income_available",
  "savings_goal",
  "spending_review",
  "improvement",
] as const;
export type KakeiboQuestionKey = (typeof KAKEIBO_QUESTION_KEYS)[number];

export const kakeiboAnswersSchema = z.record(
  z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  z.string().trim().max(2000),
);

export const saveReflectionInputSchema = z.object({
  periodStart: localDateSchema,
  answers: kakeiboAnswersSchema.default({}),
  note: z.string().trim().max(4000).nullish(),
  savingsTarget: nonNegativeYenSchema.nullish(),
  expectedUpdatedAt: z.number().int().nonnegative().optional(),
});
export type SaveReflectionInput = z.input<typeof saveReflectionInputSchema>;
export type SaveReflectionData = z.output<typeof saveReflectionInputSchema>;

export interface KakeiboReflectionVM {
  period: BudgetPeriodRefVM;
  questions: { key: string; label: string; answer: string }[];
  note: string | null;
  savingsTarget: Yen | null;
  /** Số liệu tham chiếu của kỳ (D6): thu, chi, phần để dành thực tế. */
  figures: { income: Yen; spent: Yen; saved: Yen };
  updatedAt: number | null;
  lastEditedOn: LocalDate | null;
}
