import { z } from "zod";
import {
  categoryKindSchema,
  idSchema,
  nameSchema,
  rolloverPolicySchema,
  spendingGroupSchema,
} from "../primitives";

export const createCategoryInputSchema = z
  .object({
    name: nameSchema,
    kind: categoryKindSchema,
    /** Bắt buộc với danh mục chi, bỏ trống với danh mục thu. */
    spendingGroup: spendingGroupSchema.nullish(),
    rolloverPolicy: rolloverPolicySchema.default("carry"),
    /** Bắt buộc khi `rolloverPolicy = 'to_goal'`. */
    rolloverGoalId: idSchema.nullish(),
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
    id: idSchema,
    name: nameSchema.optional(),
    spendingGroup: spendingGroupSchema.optional(),
    rolloverPolicy: rolloverPolicySchema.optional(),
    rolloverGoalId: idSchema.nullish(),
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

export const archiveCategoryInputSchema = z.object({
  id: idSchema,
  archived: z.boolean().default(true),
});
export type ArchiveCategoryInput = z.input<typeof archiveCategoryInputSchema>;
export type ArchiveCategoryData = z.output<typeof archiveCategoryInputSchema>;
