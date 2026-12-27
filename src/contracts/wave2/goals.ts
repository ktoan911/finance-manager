/**
 * Quỹ mục tiêu. Số đang giữ = Σ movement vào quỹ − Σ movement ra quỹ − Σ `goal_spendings`
 * (một nguồn duy nhất, không tính hai lần). Nạp/rút là movement ngân sách (D6), không chạm số dư.
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import {
  moneyWriteBase,
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  nameSchema,
  noteSchema,
  positiveYenSchema,
  reasonSchema,
} from "../primitives";
import type { CategoryRef, DateRangeVM } from "../view-models/common";

export const createGoalInputSchema = z.object({
  ...moneyWriteBase.shape,
  name: nameSchema,
  targetAmount: positiveYenSchema,
  targetDate: localDateSchema.nullish(),
  note: noteSchema,
  /** Trợ lý gửi mã thẻ: bấm lại không tạo quỹ thứ hai (mã này thành id của quỹ). */
  idempotencyKey: idempotencyKeySchema.optional(),
});
export type CreateGoalInput = z.input<typeof createGoalInputSchema>;
export type CreateGoalData = z.output<typeof createGoalInputSchema>;

/** "Đổi hạn mục tiêu" cũng dùng input này. */
export const updateGoalInputSchema = z.object({
  ...moneyWriteBase.shape,
  id: idSchema,
  name: nameSchema.optional(),
  targetAmount: positiveYenSchema.optional(),
  targetDate: localDateSchema.nullish(),
  note: noteSchema,
});
export type UpdateGoalInput = z.input<typeof updateGoalInputSchema>;
export type UpdateGoalData = z.output<typeof updateGoalInputSchema>;

/** Lưu trữ chỉ khi số đang giữ = 0 và không còn danh mục chuyển dư vào quỹ (CONFLICT kèm danh sách). */
export const archiveGoalInputSchema = z.object({
  id: idSchema,
  archived: z.boolean().default(true),
});
export type ArchiveGoalInput = z.input<typeof archiveGoalInputSchema>;

/**
 * "Nạp quỹ": giữ tiền từ Chưa phân bổ (`fromCategoryId: null`) hoặc từ một danh mục của kỳ.
 * Movement ngân sách → giảm "Còn tiêu được" qua khoản giữ quỹ (D7), không chạm giao dịch.
 */
export const holdToGoalInputSchema = z.object({
  ...moneyWriteBase.shape,
  idempotencyKey: idempotencyKeySchema,
  goalId: idSchema,
  periodStart: localDateSchema,
  fromCategoryId: idSchema.nullable().default(null),
  amount: positiveYenSchema,
  reason: reasonSchema,
  dryRun: z.boolean().default(false),
});
export type HoldToGoalInput = z.input<typeof holdToGoalInputSchema>;
export type HoldToGoalData = z.output<typeof holdToGoalInputSchema>;

/** "Rút quỹ": giải phóng về Chưa phân bổ của kỳ được chọn; không vượt số đang giữ. */
export const releaseFromGoalInputSchema = z.object({
  ...moneyWriteBase.shape,
  idempotencyKey: idempotencyKeySchema,
  goalId: idSchema,
  periodStart: localDateSchema,
  amount: positiveYenSchema,
  reason: reasonSchema,
  dryRun: z.boolean().default(false),
});
export type ReleaseFromGoalInput = z.input<typeof releaseFromGoalInputSchema>;
export type ReleaseFromGoalData = z.output<typeof releaseFromGoalInputSchema>;

/** Đánh dấu một giao dịch chi đã dùng tiền quỹ (giảm số giữ đúng một lần). */
export const linkGoalSpendingInputSchema = z.object({
  ...moneyWriteBase.shape,
  goalId: idSchema,
  transactionId: idSchema,
  amount: positiveYenSchema,
  note: noteSchema,
});
export type LinkGoalSpendingInput = z.input<typeof linkGoalSpendingInputSchema>;
export const unlinkGoalSpendingInputSchema = z.object({
  goalId: idSchema,
  transactionId: idSchema,
});
export type UnlinkGoalSpendingInput = z.input<typeof unlinkGoalSpendingInputSchema>;

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

export interface GoalSummaryVM {
  id: string;
  name: string;
  targetAmount: Yen | null;
  targetDate: LocalDate | null;
  note: string | null;
  /** Số đang giữ. */
  held: Yen;
  /** held / target × 100 (làm tròn xuống); null khi không có mục tiêu. */
  progressPct: number | null;
  remainingToTarget: Yen;
  achieved: boolean;
  /** Đã qua hạn mà còn thiếu. */
  overdueShortfall: Yen | null;
  archived: boolean;
  /** Lịch góp dự kiến theo kỳ (sinking fund, phần dư làm tròn ở kỳ cuối). */
  contributionPlan: { period: DateRangeVM; amount: Yen }[];
}

export type GoalLedgerKind = "hold" | "release" | "rollover" | "spending" | "reversal" | "template";

export interface GoalLedgerEntryVM {
  id: string;
  kind: GoalLedgerKind;
  /** + vào quỹ, − ra quỹ. */
  amount: Yen;
  heldAfter: Yen;
  period: DateRangeVM | null;
  category: CategoryRef | null;
  reason: string;
  movementId: string | null;
  transactionId: string | null;
  createdAt: number;
}

export interface GoalsListVM {
  filter: "active" | "archived";
  goals: GoalSummaryVM[];
  totalHeld: Yen;
}

export interface GoalDetailVM {
  goal: GoalSummaryVM;
  history: GoalLedgerEntryVM[];
  /** Danh mục đang chuyển dư vào quỹ này (chính sách `to_goal`). */
  rolloverSourceCategories: CategoryRef[];
  /** "Còn tiêu được đến kỳ lương" hiện tại (để xem trước tác động nạp/rút). */
  availableUntilPayday: Yen;
}

export interface GoalMovementResult {
  goal: GoalSummaryVM;
  heldBefore: Yen;
  heldAfter: Yen;
  availableBefore: Yen;
  availableAfter: Yen;
  /** null khi `dryRun`. */
  movementId: string | null;
}
