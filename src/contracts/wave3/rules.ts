/** Quy tắc gợi ý danh mục và ngưỡng cảnh báo. Quy tắc trùng `CategoryRule` của domain/import. */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import {
  idSchema,
  idempotencyKeySchema,
  nameSchema,
  positiveYenSchema,
  moneyWriteBase,
} from "../primitives";
import type { BudgetPeriodRefVM } from "../view-models/budget";
import type { AccountRef, CategoryRef } from "../view-models/common";
import {
  ALERT_SCOPES,
  ALERT_THRESHOLD_TYPES,
  CATEGORY_RULE_KINDS,
  CATEGORY_RULE_MATCH_TYPES,
  type AlertLevel,
  type AlertScope,
  type AlertThresholdType,
  type CategoryRuleKind,
  type CategoryRuleMatchType,
} from "./enums";

/** = `MAX_PATTERN_LENGTH` của domain/import (regex); chuỗi thường tối đa 200. */
export const MAX_REGEX_PATTERN_LENGTH = 80;

const ruleFields = {
  name: nameSchema,
  matchType: z.enum(CATEGORY_RULE_MATCH_TYPES),
  pattern: z.string().trim().min(1, "Nhập cụm chữ").max(200, "Tối đa 200 ký tự"),
  /** Loại `category` (mặc định): bắt buộc. Loại `transfer`: để trống. */
  categoryId: idSchema.nullish(),
  /**
   * `category` (mặc định) gợi ý danh mục; `transfer` gợi ý đây là chuyển nội bộ tới `transferAccountId` (trả thẻ,
   * nạp PASMO…). Khi nhập CSV, dòng khớp quy tắc `transfer` được gợi ý/nhập thành `transfer` (D5).
   */
  kind: z.enum(CATEGORY_RULE_KINDS).optional(),
  /** Bắt buộc với loại `transfer`, không dùng với `category`. */
  transferAccountId: idSchema.nullish(),
  accountId: idSchema.nullish(),
  enabled: z.boolean().default(true),
};

const refineKind = (
  v: {
    kind?: string | undefined;
    categoryId?: string | null | undefined;
    transferAccountId?: string | null | undefined;
  },
  ctx: z.RefinementCtx,
  partial: boolean,
) => {
  const kind = v.kind ?? (v.transferAccountId ? "transfer" : "category");
  if (kind === "transfer") {
    if (!v.transferAccountId) {
      ctx.addIssue({
        code: "custom",
        path: ["transferAccountId"],
        message: "Chọn tài khoản đối ứng",
      });
    }
    if (v.categoryId) {
      ctx.addIssue({
        code: "custom",
        path: ["categoryId"],
        message: "Quy tắc chuyển nội bộ không có danh mục",
      });
    }
  } else {
    if (!partial && !v.categoryId) {
      ctx.addIssue({ code: "custom", path: ["categoryId"], message: "Chọn danh mục" });
    }
    if (v.transferAccountId) {
      ctx.addIssue({
        code: "custom",
        path: ["transferAccountId"],
        message: "Chỉ quy tắc chuyển nội bộ mới có tài khoản đối ứng",
      });
    }
  }
};

const refineRegex = (v: { matchType?: string; pattern?: string }, ctx: z.RefinementCtx) => {
  if (v.matchType === "regex" && v.pattern && v.pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    ctx.addIssue({ code: "custom", path: ["pattern"], message: "Biểu thức tối đa 80 ký tự" });
  }
};

/** Quy tắc mới thêm cuối danh sách ưu tiên. Mẫu regex nguy hiểm bị `validateRegexPattern` chặn ở server. */
export const createCategoryRuleInputSchema = z.object(ruleFields).superRefine((v, ctx) => {
  refineRegex(v, ctx);
  refineKind(v, ctx, false);
});
export type CreateCategoryRuleInput = z.input<typeof createCategoryRuleInputSchema>;
export const updateCategoryRuleInputSchema = z
  .object({ id: idSchema, ...ruleFields })
  .partial()
  .required({ id: true })
  .superRefine((v, ctx) => {
    refineRegex(v, ctx);
    // Sửa một phần: chỉ kiểm khi đổi loại hoặc đụng tới trường của loại.
    if (v.kind !== undefined || v.transferAccountId) refineKind(v, ctx, true);
  });
export type UpdateCategoryRuleInput = z.input<typeof updateCategoryRuleInputSchema>;
export const deleteCategoryRuleInputSchema = z.object({ id: idSchema });
/** Thứ tự ưu tiên mới (trên xuống) = thứ tự mảng id. */
export const reorderCategoryRulesInputSchema = z.object({
  ids: z.array(idSchema).min(1).max(500),
});
export type ReorderCategoryRulesInput = z.input<typeof reorderCategoryRulesInputSchema>;
/** Dòng thử: nhập tên giao dịch, xem quy tắc thắng. */
export const testCategoryRulesInputSchema = z.object({
  name: z.string().max(256),
  accountId: idSchema.optional(),
});

export const alertThresholdInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    scope: z.enum(ALERT_SCOPES),
    categoryId: idSchema.nullish(),
    thresholdType: z.enum(ALERT_THRESHOLD_TYPES),
    /** percent: 1–1000; amount: yên > 0. */
    value: z.union([z.number().int(), positiveYenSchema]),
    enabled: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if ((v.scope === "category") !== Boolean(v.categoryId)) {
      ctx.addIssue({
        code: "custom",
        path: ["categoryId"],
        message: "Chọn danh mục khi cảnh báo theo danh mục",
      });
    }
    if (v.scope === "cashflow" && v.thresholdType !== "amount") {
      ctx.addIssue({
        code: "custom",
        path: ["thresholdType"],
        message: "Cảnh báo số dư thấp nhất chỉ dùng ngưỡng theo số tiền",
      });
    }
    if (v.thresholdType === "percent" && !(v.value >= 1 && v.value <= 1000)) {
      ctx.addIssue({ code: "custom", path: ["value"], message: "Tỷ lệ từ 1% đến 1000%" });
    }
    if (v.thresholdType === "amount" && !(v.value > 0)) {
      ctx.addIssue({ code: "custom", path: ["value"], message: "Số tiền phải lớn hơn 0" });
    }
  });
export type AlertThresholdInput = z.input<typeof alertThresholdInputSchema>;
export const updateAlertThresholdInputSchema = z.object({
  ...moneyWriteBase.shape,
  id: idSchema,
  value: z.number().int().positive().optional(),
  enabled: z.boolean().optional(),
});
export const deleteAlertThresholdInputSchema = z.object({ id: idSchema });

/**
 * Khóa cảnh báo = `{thresholdId}:{ngày đầu kỳ ngân sách}` (`AlertVM.alertKey`). Ẩn/khôi phục chỉ áp cho kỳ
 * hiện hành; idempotent theo khóa tự nhiên (ngưỡng, kỳ), `idempotencyKey` chỉ để client gửi lại an toàn.
 */
export const alertKeySchema = z
  .string()
  .regex(/^.{1,64}:\d{4}-\d{2}-\d{2}$/, "Khóa cảnh báo không hợp lệ");
export const dismissAlertInputSchema = z.object({
  alertKey: alertKeySchema,
  idempotencyKey: idempotencyKeySchema,
});
export type DismissAlertInput = z.input<typeof dismissAlertInputSchema>;
export const restoreAlertInputSchema = dismissAlertInputSchema;
export type RestoreAlertInput = DismissAlertInput;

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

export interface CategoryRuleVM {
  id: string;
  name: string;
  matchType: CategoryRuleMatchType;
  pattern: string;
  /** `category` (mặc định) hoặc `transfer`. */
  kind: CategoryRuleKind;
  /** Danh mục gợi ý; `null` với quy tắc `transfer`. */
  category: CategoryRef | null;
  /** Tài khoản đối ứng của quy tắc `transfer`; `null` với quy tắc `category`. */
  transferAccount: AccountRef | null;
  accountId: string | null;
  priority: number;
  enabled: boolean;
  /** Danh mục/tài khoản đối ứng đã lưu trữ → quy tắc bị vô hiệu, cần chọn lại. */
  invalidReason: "category_archived" | "account_archived" | "unsafe_regex" | null;
}

export interface RuleTestResultVM {
  name: string;
  winner: CategoryRuleVM | null;
  /** Mọi quy tắc khớp theo thứ tự ưu tiên (để giải thích "nhiều quy tắc cùng khớp"). */
  matched: CategoryRuleVM[];
  ignored: { rule: CategoryRuleVM; reason: string }[];
}

export interface AlertThresholdVM {
  id: string;
  scope: AlertScope;
  category: CategoryRef | null;
  thresholdType: AlertThresholdType;
  value: number;
  enabled: boolean;
}

/** Một cảnh báo hiển thị theo (ngưỡng, kỳ). */
export interface AlertVM {
  /** `{thresholdId}:{ngày đầu kỳ}`; đưa cho `dismissAlert`/`restoreAlert`. */
  alertKey?: string;
  threshold: AlertThresholdVM;
  period: BudgetPeriodRefVM;
  level: AlertLevel | "below";
  spent: Yen;
  adjustedLimit: Yen | null;
  /** spent / adjustedLimit × 100; null khi hạn mức ≤ 0 (ngưỡng % không đủ cơ sở). */
  usedPct: number | null;
  firstReachedAt: number | null;
  unsupportedReason: "limit_not_positive" | null;
  /** Đã ẩn bằng `dismissAlert` ở đúng mức hiện tại (mức đổi → hiện lại). */
  dismissed?: boolean;
  dismissedAt?: number | null;
  /**
   * Chỉ với `threshold.scope = "cashflow"`: số dư thanh khoản thấp nhất dự kiến và ngày xảy ra (D7).
   * Với loại này `spent` = số tiền thấp hơn ngưỡng (max(0, ngưỡng − số dư thấp nhất)), `adjustedLimit`/`usedPct` = null.
   */
  lowestProjected?: { date: LocalDate; balance: Yen } | null;
}
