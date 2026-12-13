/**
 * Kakeibo: câu hỏi phản tư + ghi chú cuối kỳ (`period_reflections`). Ghi được cả kỳ đã chốt.
 * Trùng src/domain/planning/kakeibo.ts (`KAKEIBO_QUESTION_IDS`, `KakeiboNote`, giới hạn độ dài).
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import { localDateSchema, nonNegativeYenSchema, moneyWriteBase } from "../primitives";
import type { BudgetPeriodRefVM } from "../view-models/budget";
import { KAKEIBO_NOTE_STATUSES, type KakeiboNoteStatus } from "./enums";

/** = `KAKEIBO_QUESTION_IDS` của domain/planning (thứ tự hiển thị). */
export const KAKEIBO_QUESTION_IDS = ["available", "save", "spent_on", "change_next"] as const;
export type KakeiboQuestionId = (typeof KAKEIBO_QUESTION_IDS)[number];
export const KAKEIBO_ANSWER_MAX = 2000;
export const KAKEIBO_NOTE_MAX = 5000;

export const kakeiboAnswersSchema = z
  .object(
    Object.fromEntries(
      KAKEIBO_QUESTION_IDS.map((id) => [id, z.string().trim().max(KAKEIBO_ANSWER_MAX).optional()]),
    ) as Record<KakeiboQuestionId, z.ZodOptional<z.ZodString>>,
  )
  .strict();

/** "Lưu nháp" (`draft`, có thể rỗng) / "Lưu ghi chú" (`final`, cần ít nhất một nội dung). */
export const saveReflectionInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    periodStart: localDateSchema,
    answers: kakeiboAnswersSchema.default({}),
    closingNote: z.string().trim().max(KAKEIBO_NOTE_MAX).default(""),
    status: z.enum(KAKEIBO_NOTE_STATUSES).default("draft"),
    savingsTarget: nonNegativeYenSchema.nullish(),
    expectedUpdatedAt: z.number().int().nonnegative().optional(),
  })
  .superRefine((v, ctx) => {
    const hasContent = Object.values(v.answers).some((a) => a) || v.closingNote !== "";
    if (v.status === "final" && !hasContent) {
      ctx.addIssue({
        code: "custom",
        path: ["closingNote"],
        message: "Nhập ít nhất một câu trả lời hoặc ghi chú",
      });
    }
  });
export type SaveReflectionInput = z.input<typeof saveReflectionInputSchema>;
export type SaveReflectionData = z.output<typeof saveReflectionInputSchema>;

export interface KakeiboReflectionVM {
  period: BudgetPeriodRefVM;
  questions: { id: KakeiboQuestionId; prompt: string; answer: string }[];
  closingNote: string;
  status: KakeiboNoteStatus | null;
  savingsTarget: Yen | null;
  /** Số liệu tham chiếu của kỳ (D6) = `kakeiboSummary`: thu, chi, phần để dành thực tế. */
  figures: { income: Yen; spent: Yen; saved: Yen };
  updatedAt: number | null;
  lastEditedOn: LocalDate | null;
}
