/**
 * D38: công cụ — サブスク (khoản chi định kỳ), gửi tiền về nhà + tỷ giá, thử thách không chi tiêu.
 * Dữ liệu tính khi đọc từ giao dịch; cài đặt và thử thách lưu trong `app_preferences` khóa `server:`.
 *
 * Query: `getSubscriptions()`, `getRemittance()`, `getChallenges()`.
 * Action: `dismissSubscription`, `updateRemittanceSettings`, `refreshFxRate`, `createChallenge`,
 * `endChallenge`, `deleteChallenge`.
 */
import { z } from "zod";
import type { ChallengeProgress, Challenge } from "@/domain/challenges";
import { CHALLENGE_MAX_DAYS } from "@/domain/challenges";
import type { LocalDate } from "@/domain/dates";
import type { FxStats } from "@/domain/remittance";
import type { DetectedSubscription } from "@/domain/subscriptions";
import { idSchema, localDateSchema } from "./primitives";

// --- サブスク ---------------------------------------------------------------

export interface SubscriptionsVM {
  today: LocalDate;
  items: DetectedSubscription[];
  dismissed: DetectedSubscription[];
  /** Tổng các khoản đang trả, quy ra tháng / năm. */
  monthlyTotal: number;
  yearlyTotal: number;
}

export const dismissSubscriptionInputSchema = z.object({
  key: z.string().trim().min(1).max(120),
  dismissed: z.boolean(),
});
export type DismissSubscriptionInput = z.input<typeof dismissSubscriptionInputSchema>;

// --- Gửi tiền về nhà --------------------------------------------------------

export interface RemittanceSettings {
  /** null = tự nhận theo tên danh mục ("Gửi tiền về nhà", "仕送り"…). */
  categoryIds: string[] | null;
  /** Báo khi 1 ¥ ≥ số ₫ này. */
  alertRate: number | null;
  lastAlertDate: LocalDate | null;
}

export interface RemittanceVM {
  today: LocalDate;
  categories: { id: string; name: string; archived: boolean }[];
  categoryIds: string[];
  autoDetected: boolean;
  thisYear: number;
  last12: number;
  avgPerMonth: number;
  months: { month: string; label: string; amount: number }[];
  recent: {
    id: string;
    date: LocalDate;
    amount: number;
    label: string | null;
    account: string;
    vndNow: number | null;
  }[];
  fx: (FxStats & { history: { date: LocalDate; rate: number }[]; fetchedAt: number }) | null;
  thisYearVnd: number | null;
  alertRate: number | null;
}

export const updateRemittanceSettingsInputSchema = z.object({
  categoryIds: z.array(idSchema).max(20).nullable().optional(),
  alertRate: z.number().positive().max(10_000).nullable().optional(),
});
export type UpdateRemittanceSettingsInput = z.input<typeof updateRemittanceSettingsInputSchema>;

// --- Thử thách ----------------------------------------------------------------

export interface ChallengeVM extends Challenge {
  categoryNames: string[];
  progress: ChallengeProgress;
}

export interface ChallengesVM {
  today: LocalDate;
  items: ChallengeVM[];
  categories: { id: string; name: string }[];
}

export const createChallengeInputSchema = z
  .object({
    name: z.string().trim().max(60).optional(),
    kind: z.enum(["no_spend", "categories"]),
    categoryIds: z.array(idSchema).max(20).default([]),
    days: z.number().int().min(1).max(CHALLENGE_MAX_DAYS),
    start: localDateSchema.optional(),
  })
  .refine((v) => v.kind === "no_spend" || v.categoryIds.length > 0, {
    message: "Chọn ít nhất một danh mục",
    path: ["categoryIds"],
  });
export type CreateChallengeInput = z.input<typeof createChallengeInputSchema>;

export const challengeIdInputSchema = z.object({ id: z.string().trim().min(1).max(64) });
export type ChallengeIdInput = z.input<typeof challengeIdInputSchema>;
