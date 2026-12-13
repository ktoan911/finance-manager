import { z } from "zod";
import { ZERO_YEN } from "@/domain/money";
import {
  accountTypeSchema,
  budgetModeSchema,
  categoryKindSchema,
  localDateSchema,
  nameSchema,
  nonNegativeYenSchema,
  payDaySchema,
  spendingGroupSchema,
  yenSchema,
} from "../primitives";

/** Tài khoản khai báo khi thiết lập ban đầu (kèm số dư đầu). */
export const onboardingAccountSchema = z.object({
  name: nameSchema,
  type: accountTypeSchema,
  openingBalance: yenSchema,
  openingDate: localDateSchema,
  /** Bỏ trống = mặc định theo loại (D5). */
  includeInCashflow: z.boolean().optional(),
});

/** Danh mục khai báo khi thiết lập ban đầu (chưa có quỹ mục tiêu nên không có `to_goal`). */
export const onboardingCategorySchema = z
  .object({
    name: nameSchema,
    kind: categoryKindSchema,
    spendingGroup: spendingGroupSchema.nullish(),
    rolloverPolicy: z.enum(["carry", "return_unassigned"]).default("carry"),
    /**
     * D6a: hạn mức mặc định (chỉ danh mục chi). Kỳ đầu tiên được tạo khi hoàn tất thiết lập và
     * nhận `budget_allocations` từ giá trị này.
     */
    defaultLimit: nonNegativeYenSchema.nullish(),
  })
  .superRefine((c, ctx) => {
    if (c.kind === "expense" && !c.spendingGroup) {
      ctx.addIssue({ code: "custom", path: ["spendingGroup"], message: "Chọn nhóm chi tiêu" });
    }
    if (c.kind === "income" && c.spendingGroup) {
      ctx.addIssue({
        code: "custom",
        path: ["spendingGroup"],
        message: "Danh mục thu không có nhóm",
      });
    }
    if (c.kind === "income" && c.defaultLimit != null) {
      ctx.addIssue({
        code: "custom",
        path: ["defaultLimit"],
        message: "Danh mục thu không có hạn mức",
      });
    }
  });

/**
 * Thiết lập ban đầu (Đợt 1 mục 1): ngày lương, số dư đầu, danh mục — ghi nguyên tử.
 * Gọi khi `settings.onboardingCompleted = true` → `CONFLICT`.
 */
export const completeOnboardingInputSchema = z
  .object({
    payDay: payDaySchema,
    budgetMode: budgetModeSchema.default("pay_period"),
    reserveAmount: nonNegativeYenSchema.default(ZERO_YEN),
    accounts: z.array(onboardingAccountSchema).min(1, "Cần ít nhất một tài khoản").max(20),
    categories: z.array(onboardingCategorySchema).min(1, "Cần ít nhất một danh mục").max(60),
  })
  .superRefine((v, ctx) => {
    if (!v.categories.some((c) => c.kind === "expense")) {
      ctx.addIssue({
        code: "custom",
        path: ["categories"],
        message: "Cần ít nhất một danh mục chi",
      });
    }
  });
export type CompleteOnboardingInput = z.input<typeof completeOnboardingInputSchema>;
export type CompleteOnboardingData = z.output<typeof completeOnboardingInputSchema>;

/**
 * Sửa cài đặt. `forecastExtraDays` (D7a, 0–366): "Dự báo thêm sau ngày lương (ngày)". Đổi `payDay`/`budgetMode` ghi `pay_schedule_history` và chỉ áp dụng cho các kỳ
 * bắt đầu sau kỳ cuối đã tạo (D4); kết quả trả về `effectiveFrom`.
 */
export const updateSettingsInputSchema = z
  .object({
    payDay: payDaySchema.optional(),
    budgetMode: budgetModeSchema.optional(),
    reserveAmount: nonNegativeYenSchema.optional(),
    forecastExtraDays: z.coerce.number().int().min(0).max(366).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Không có thay đổi nào",
    path: ["_form"],
  });
export type UpdateSettingsInput = z.input<typeof updateSettingsInputSchema>;
export type UpdateSettingsData = z.output<typeof updateSettingsInputSchema>;
