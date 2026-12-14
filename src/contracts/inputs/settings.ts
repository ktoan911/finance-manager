import { z } from "zod";
import { CURRENCIES, DEFAULT_CURRENCY, ZERO_YEN } from "@/domain/money";
import { CURRENCY_CHANGE_MODES } from "../enums";
import {
  moneyWriteBase,
  accountTypeSchema,
  budgetModeSchema,
  categoryKindSchema,
  idempotencyKeySchema,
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

/** D18: đơn vị tiền của cả ứng dụng. */
export const currencySchema = z.enum(CURRENCIES);

/**
 * Thiết lập ban đầu (Đợt 1 mục 1): ngày lương, số dư đầu, danh mục — ghi nguyên tử.
 * Gọi khi `settings.onboardingCompleted = true` → `CONFLICT`.
 */
export const completeOnboardingInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    payDay: payDaySchema,
    budgetMode: budgetModeSchema.default("pay_period"),
    reserveAmount: nonNegativeYenSchema.default(ZERO_YEN),
    /** D18: chọn ngay ở màn Chào mừng; mặc định JPY. */
    currency: currencySchema.default(DEFAULT_CURRENCY),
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
    ...moneyWriteBase.shape,
    payDay: payDaySchema.optional(),
    budgetMode: budgetModeSchema.optional(),
    reserveAmount: nonNegativeYenSchema.optional(),
    forecastExtraDays: z.coerce.number().int().min(0).max(366).optional(),
    /**
     * #33/D28: "Lương trả sớm khi rơi vào cuối tuần/ngày lễ". Chỉ đổi ngày tiền về trong dự báo,
     * không đổi ranh giới kỳ; áp dụng ngay.
     */
    paydayEarly: z.boolean().optional(),
  })
  .refine(
    (v) =>
      [v.payDay, v.budgetMode, v.reserveAmount, v.forecastExtraDays, v.paydayEarly].some(
        (x) => x !== undefined,
      ),
    {
      message: "Không có thay đổi nào",
      path: ["_form"],
    },
  );
export type UpdateSettingsInput = z.input<typeof updateSettingsInputSchema>;
export type UpdateSettingsData = z.output<typeof updateSettingsInputSchema>;

/**
 * D18 "Đổi đơn vị tiền". `relabel` = chỉ đổi ký hiệu (giữ nguyên số, khi trước đó nhập nhầm đơn
 * vị); `convert` = quy đổi mọi số tiền theo tỷ giá phân số nguyên `rateNum/rateDen` (1 đơn vị cũ =
 * rateNum/rateDen đơn vị mới), làm tròn half-even. Một transaction; idempotent theo
 * `idempotencyKey`; `dryRun` trả số bản ghi bị ảnh hưởng và các ví dụ trước/sau mà không ghi.
 */
export const changeCurrencyInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    to: currencySchema,
    mode: z.enum(CURRENCY_CHANGE_MODES),
    rateNum: z.coerce.number().int().positive().max(1_000_000_000).optional(),
    rateDen: z.coerce.number().int().positive().max(1_000_000_000).optional(),
    previewFingerprint: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    dryRun: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (v.mode === "convert" && (v.rateNum === undefined || v.rateDen === undefined)) {
      ctx.addIssue({ code: "custom", path: ["rateNum"], message: "Nhập tỷ giá quy đổi" });
    }
    if (v.mode === "relabel" && (v.rateNum !== undefined || v.rateDen !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["rateNum"],
        message: "Chỉ đổi ký hiệu không dùng tỷ giá",
      });
    }
  });
export type ChangeCurrencyInput = z.input<typeof changeCurrencyInputSchema>;
export type ChangeCurrencyData = z.output<typeof changeCurrencyInputSchema>;
