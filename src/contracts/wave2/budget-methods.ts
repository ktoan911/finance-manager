/**
 * Phương pháp ngân sách: cấu hình (lưu `budget_method_configs.params`), xem trước và áp dụng mẫu.
 * Cấu hình trùng các `…Config` của src/domain/planning/budget-methods.ts; xem trước/áp dụng trùng
 * `CombinedPlan` của budget-combine.ts. Mọi phương pháp dùng chung một bộ phân bổ D6 của kỳ.
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import {
  moneyWriteBase,
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  nonNegativeYenSchema,
} from "../primitives";
import type { BudgetPeriodRefVM } from "../view-models/budget";
import type { CategoryRef, GoalRef } from "../view-models/common";
import {
  BUDGET_METHODS,
  FIFTY_THIRTY_TWENTY_GROUPS,
  type BudgetMethod,
  type IncomeBasisSource,
  type TemplateItemTarget,
} from "./enums";

/** Phiên bản cấu trúc `params`. Tăng khi đổi hình dạng; backend chuyển đổi bản cũ khi đọc. */
export const BUDGET_METHOD_PARAMS_VERSION = 1;

/** = `AllocationTarget` của domain/planning. */
export const allocationTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("category"), categoryId: idSchema }),
  z.object({ kind: z.literal("goal"), goalId: idSchema }),
]);
export type AllocationTargetInput = z.input<typeof allocationTargetSchema>;

const version = z.literal(BUDGET_METHOD_PARAMS_VERSION);

export const envelopeParamsSchema = z.object({
  version,
  /** Hạn mức phong bì theo danh mục; `null` = không đặt (giữ hiện tại). */
  envelopes: z
    .array(z.object({ categoryId: idSchema, limit: nonNegativeYenSchema.nullable() }))
    .max(200),
});

export const zeroBasedParamsSchema = z.object({
  version,
  /** Đích nhận phần chưa phân bổ còn lại (tùy chọn). */
  remainderTo: allocationTargetSchema.optional(),
});

export const payYourselfFirstParamsSchema = z.object({
  version,
  basis: z.enum(["income", "unassigned"]).default("income"),
  /** Thứ tự ưu tiên (Lên/Xuống) = thứ tự mảng. */
  funds: z
    .array(z.object({ goalId: idSchema, amount: nonNegativeYenSchema }))
    .max(50)
    .refine((f) => new Set(f.map((x) => x.goalId)).size === f.length, "Mỗi quỹ chỉ một lần"),
});

/** Các kỳ còn lại được tính từ hạn của quỹ lúc xem trước; ở đây chỉ chọn quỹ tham gia. */
export const sinkingFundParamsSchema = z.object({
  version,
  goalIds: z.array(idSchema).max(50),
});

export const fiftyThirtyTwentyParamsSchema = z.object({
  version,
  ratios: z
    .object({
      needs: z.number().int().min(0).max(100),
      wants: z.number().int().min(0).max(100),
      savings: z.number().int().min(0).max(100),
    })
    .refine((r) => r.needs + r.wants + r.savings === 100, "Tổng tỷ lệ phải bằng 100"),
  assignments: z
    .array(z.object({ target: allocationTargetSchema, group: z.enum(FIFTY_THIRTY_TWENTY_GROUPS) }))
    .max(200),
  distribute: z.enum(["none", "proportional", "even"]).default("none"),
});

export const kakeiboParamsSchema = z.object({
  version,
  /** Nhắc ghi phản tư khi chốt kỳ. */
  remindOnClose: z.boolean().default(true),
});

/** Cấu hình theo phương pháp, phân biệt bằng `method`. */
export const budgetMethodConfigSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("envelope"), params: envelopeParamsSchema }),
  z.object({ method: z.literal("zero_based"), params: zeroBasedParamsSchema }),
  z.object({ method: z.literal("pay_yourself_first"), params: payYourselfFirstParamsSchema }),
  z.object({ method: z.literal("sinking_fund"), params: sinkingFundParamsSchema }),
  z.object({ method: z.literal("fifty_thirty_twenty"), params: fiftyThirtyTwentyParamsSchema }),
  z.object({ method: z.literal("kakeibo"), params: kakeiboParamsSchema }),
]);
export type BudgetMethodConfigInput = z.input<typeof budgetMethodConfigSchema>;
export type BudgetMethodConfigData = z.output<typeof budgetMethodConfigSchema>;

/** Lưu cấu hình + bật/tắt một phương pháp. */
export const saveBudgetMethodConfigInputSchema = z.intersection(
  budgetMethodConfigSchema,
  moneyWriteBase.extend({ enabled: z.boolean() }),
);
export type SaveBudgetMethodConfigInput = z.input<typeof saveBudgetMethodConfigInputSchema>;

/** = `ConflictResolution` của domain/planning/budget-combine.ts. */
export const conflictResolutionSchema = z.union([
  z.object({ method: z.enum(BUDGET_METHODS) }),
  z.object({ amount: nonNegativeYenSchema }),
]);

const templateRequestFields = {
  /** Kỳ ngân sách (đã lưu hoặc chưa tạo → D6a, chỉ tạo khi áp dụng). */
  periodStart: localDateSchema,
  methods: z
    .array(z.enum(BUDGET_METHODS))
    .min(1, "Chọn ít nhất một phương pháp")
    .refine((m) => new Set(m).size === m.length, "Mỗi phương pháp một lần"),
  /** Cấu hình dùng thử (không lưu); bỏ trống = cấu hình đã lưu. */
  configs: z.array(budgetMethodConfigSchema).max(6).optional(),
  /** Lựa chọn ở các đích có xung đột, khóa = `targetKey` (`category:<id>` | `goal:<id>`). */
  resolutions: z.record(z.string().min(1).max(80), conflictResolutionSchema).default({}),
};

export const previewBudgetTemplateInputSchema = z.object(templateRequestFields);
export type PreviewBudgetTemplateInput = z.input<typeof previewBudgetTemplateInputSchema>;
export type PreviewBudgetTemplateData = z.output<typeof previewBudgetTemplateInputSchema>;

/**
 * Áp dụng đúng bản xem trước: `previewHash` lấy từ `TemplatePreviewVM`; dữ liệu đổi → CONFLICT.
 * Kỳ đã chốt → PERIOD_CLOSED (dùng "Điều chỉnh hạn mức"). Idempotent theo `idempotencyKey`.
 */
export const applyBudgetTemplateInputSchema = z.object({
  ...moneyWriteBase.shape,
  ...templateRequestFields,
  idempotencyKey: idempotencyKeySchema,
  previewHash: z.string().min(16).max(128),
});
export type ApplyBudgetTemplateInput = z.input<typeof applyBudgetTemplateInputSchema>;
export type ApplyBudgetTemplateData = z.output<typeof applyBudgetTemplateInputSchema>;

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

export interface BudgetMethodConfigVM {
  method: BudgetMethod;
  enabled: boolean;
  config: BudgetMethodConfigData;
  updatedAt: number | null;
}

export interface IncomeBasisVM {
  amount: Yen;
  source: IncomeBasisSource;
  /** "Theo lương đã nhận", "Dự kiến từ lương chưa nhận"… */
  label: string;
  /** UI2-6: phần đã nhận (số thực tế) và phần dự kiến từ lương chưa nhận; tổng = `amount`. */
  received?: Yen;
  expected?: Yen;
}

/** = `CombinedRowStatus`. */
export type TemplateRowStatus = "agreed" | "resolved" | "conflict";

export interface TemplatePreviewRowVM {
  /** `category:<id>` | `goal:<id>`. */
  key: string;
  kind: TemplateItemTarget;
  category: CategoryRef | null;
  goal: GoalRef | null;
  before: Yen;
  after: Yen;
  delta: Yen;
  status: TemplateRowStatus;
  contributors: {
    method: BudgetMethod;
    amount: Yen;
    source: "income" | "unassigned" | "current";
  }[];
}

export interface TemplatePreviewVM {
  period: BudgetPeriodRefVM;
  /** Kỳ chưa tạo: áp dụng sẽ tạo kỳ (D6a) trước khi ghi. */
  requiresPeriodCreation: boolean;
  income: IncomeBasisVM;
  unassignedBefore: Yen;
  unassignedAfter: Yen;
  rows: TemplatePreviewRowVM[];
  changedCount: number;
  conflictCount: number;
  canApply: boolean;
  /** Lý do không áp dụng được / ghi chú từng phương pháp (tiếng Việt). */
  issues: { code: string; message: string; method: BudgetMethod | null }[];
  /** Chi tiết riêng của từng phương pháp cho UI (bảng 50/30/20, lịch sinking fund…). */
  methodDetails: { method: BudgetMethod; details: unknown }[];
  previewHash: string;
}

export interface TemplateApplicationResult {
  applicationId: string;
  periodId: string;
  periodStart: LocalDate;
  appliedAt: number;
  changedCount: number;
  unassignedAfter: Yen;
}
