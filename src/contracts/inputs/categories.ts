import { z } from "zod";
import {
  moneyWriteBase,
  categoryKindSchema,
  idSchema,
  idempotencyKeySchema,
  nameSchema,
  nonNegativeYenSchema,
  positiveYenSchema,
  rolloverPolicySchema,
  spendingGroupSchema,
} from "../primitives";

export const createCategoryInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    /** FND-3/D5: gửi lại cùng khóa → trả danh mục gốc, không tạo trùng. */
    idempotencyKey: idempotencyKeySchema,
    name: nameSchema,
    kind: categoryKindSchema,
    /** Bắt buộc với danh mục chi, bỏ trống với danh mục thu. */
    spendingGroup: spendingGroupSchema.nullish(),
    rolloverPolicy: rolloverPolicySchema.default("carry"),
    /** Bắt buộc khi `rolloverPolicy = 'to_goal'`. */
    rolloverGoalId: idSchema.nullish(),
    /** D6a: hạn mức mặc định cho kỳ mới (chỉ danh mục chi); null = không tự đặt. */
    defaultLimit: nonNegativeYenSchema.nullish(),
  })
  .superRefine((c, ctx) => {
    if (c.kind === "income" && c.defaultLimit != null) {
      ctx.addIssue({
        code: "custom",
        path: ["defaultLimit"],
        message: "Danh mục thu không có hạn mức",
      });
    }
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
    if ((c.rolloverPolicy === "to_goal") !== Boolean(c.rolloverGoalId)) {
      ctx.addIssue({
        code: "custom",
        path: ["rolloverGoalId"],
        message: "Chọn quỹ mục tiêu khi chuyển phần dư vào quỹ (và chỉ khi đó)",
      });
    }
  });
export type CreateCategoryInput = z.input<typeof createCategoryInputSchema>;
export type CreateCategoryData = z.output<typeof createCategoryInputSchema>;

/** Không đổi được `kind`. Đổi chính sách phần dư chỉ ảnh hưởng các lần chốt kỳ sau. */
export const updateCategoryInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    id: idSchema,
    name: nameSchema.optional(),
    spendingGroup: spendingGroupSchema.optional(),
    rolloverPolicy: rolloverPolicySchema.optional(),
    rolloverGoalId: idSchema.nullish(),
    /** D6a: `undefined` = giữ nguyên, `null` = bỏ hạn mức mặc định. Chỉ ảnh hưởng kỳ tạo sau. */
    defaultLimit: nonNegativeYenSchema.nullish(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
  })
  .superRefine((c, ctx) => {
    if (c.rolloverPolicy === "to_goal" && !c.rolloverGoalId) {
      ctx.addIssue({ code: "custom", path: ["rolloverGoalId"], message: "Chọn quỹ mục tiêu" });
    }
    if (c.rolloverPolicy !== undefined && c.rolloverPolicy !== "to_goal" && c.rolloverGoalId) {
      ctx.addIssue({
        code: "custom",
        path: ["rolloverGoalId"],
        message: "Chỉ chọn quỹ mục tiêu khi chuyển phần dư vào quỹ",
      });
    }
  });
export type UpdateCategoryInput = z.input<typeof updateCategoryInputSchema>;
export type UpdateCategoryData = z.output<typeof updateCategoryInputSchema>;

/**
 * D48: đặt nhóm chi tiêu cho nhiều danh mục chi một lần (hộp thoại "Khoản cố định hàng tháng" ở
 * trang Ngân sách). Chỉ gửi các danh mục đổi nhóm.
 */
export const setSpendingGroupsInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    items: z
      .array(z.object({ id: idSchema, spendingGroup: spendingGroupSchema }))
      .max(200)
      .default([]),
    /**
     * D50: lịch trả hằng tháng cho khoản cố định chưa có lịch ⇒ tạo lịch định kỳ (hóa đơn) gắn danh
     * mục, nên khoản đó hiện ở Dòng tiền và tab Định kỳ. Mỗi lịch một khóa chống trùng riêng.
     */
    schedules: z
      .array(
        z.object({
          categoryId: idSchema,
          dayOfMonth: z.number().int().min(1).max(31),
          accountId: idSchema,
          amount: positiveYenSchema,
          idempotencyKey: idempotencyKeySchema,
        }),
      )
      .max(50)
      .default([]),
  })
  .refine((v) => v.items.length + v.schedules.length > 0, {
    message: "Chưa có thay đổi nào",
    path: ["items"],
  });
export type SetSpendingGroupsInput = z.input<typeof setSpendingGroupsInputSchema>;
export type SetSpendingGroupsData = z.output<typeof setSpendingGroupsInputSchema>;
export interface SetSpendingGroupsResult {
  /** Số danh mục thật sự đổi nhóm. */
  updated: number;
  /** D50: số lịch trả định kỳ mới tạo (gửi lại → 0). */
  schedulesCreated: number;
}

export const archiveCategoryInputSchema = z.object({
  id: idSchema,
  archived: z.boolean().default(true),
});
export type ArchiveCategoryInput = z.input<typeof archiveCategoryInputSchema>;
export type ArchiveCategoryData = z.output<typeof archiveCategoryInputSchema>;
