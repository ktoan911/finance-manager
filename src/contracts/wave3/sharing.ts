/**
 * Chi hộ, chia tiền, khoản nhận lại; liên kết hoàn tiền với giao dịch gốc (D13.4).
 * "Phần tôi thực sự chịu" = phần của tôi − hoàn tiền thuộc phần của tôi; khoản nhận lại chỉ giảm
 * số còn chờ của người khác, không giảm phần của tôi lần nữa.
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import {
  idSchema,
  noteSchema,
  nonNegativeYenSchema,
  positiveYenSchema,
  moneyWriteBase,
} from "../primitives";
import type { CategoryRef } from "../view-models/common";
import { COST_SHARE_KINDS, type CostShareKind } from "./enums";

export const personNameSchema = z.string().trim().min(1, "Nhập tên").max(40, "Tối đa 40 ký tự");

export const createPersonInputSchema = z.object({ name: personNameSchema });
export type CreatePersonInput = z.input<typeof createPersonInputSchema>;
export const archivePersonInputSchema = z.object({
  id: idSchema,
  archived: z.boolean().default(true),
});
export type ArchivePersonInput = z.input<typeof archivePersonInputSchema>;

const participantSchema = z
  .object({
    personId: idSchema.optional(),
    /** Tạo người mới ngay trong form. */
    newPersonName: personNameSchema.optional(),
    amount: positiveYenSchema,
  })
  .refine((p) => Boolean(p.personId) !== Boolean(p.newPersonName), {
    message: "Chọn người hoặc nhập tên mới",
  });

/**
 * Chia một dòng chi (dòng tách). `myShare` + Σ phần người tham gia = số tiền dòng (server kiểm
 * với dữ liệu thật). Chia đều: UI dùng `splitEvenly` (phần dư dồn người cuối) rồi cho sửa tay.
 */
export const upsertCostShareInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    splitId: idSchema,
    kind: z.enum(COST_SHARE_KINDS),
    myShare: nonNegativeYenSchema,
    participants: z.array(participantSchema).min(1, "Cần ít nhất một người").max(30),
    note: noteSchema,
    expectedUpdatedAt: z.number().int().nonnegative().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "split" && v.myShare <= 0) {
      ctx.addIssue({ code: "custom", path: ["myShare"], message: "Chia tiền cần có phần của bạn" });
    }
    const ids = v.participants.map((p) => p.personId).filter(Boolean);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", path: ["participants"], message: "Mỗi người một dòng" });
    }
  });
export type UpsertCostShareInput = z.input<typeof upsertCostShareInputSchema>;
export type UpsertCostShareData = z.output<typeof upsertCostShareInputSchema>;

export const deleteCostShareInputSchema = z.object({ splitId: idSchema });
export type DeleteCostShareInput = z.input<typeof deleteCostShareInputSchema>;

/**
 * Liên kết khoản nhận lại: một giao dịch thu có sẵn (`incomeTransactionId`) trả cho một hoặc nhiều
 * phần. Σ ≤ số giao dịch thu và ≤ số còn chờ từng phần (tầng ghi). Ghi mới giao dịch thu thì gọi
 * `createTransaction` của Đợt 1 trước.
 */
export const linkReimbursementInputSchema = z.object({
  ...moneyWriteBase.shape,
  incomeTransactionId: idSchema,
  links: z
    .array(z.object({ participantId: idSchema, amount: positiveYenSchema }))
    .min(1)
    .max(30),
});
export type LinkReimbursementInput = z.input<typeof linkReimbursementInputSchema>;
export const unlinkReimbursementInputSchema = z.object({
  incomeTransactionId: idSchema,
  participantId: idSchema,
});
export type UnlinkReimbursementInput = z.input<typeof unlinkReimbursementInputSchema>;

/** Liên kết hoàn tiền với giao dịch gốc (từng phần được; Σ ≤ dòng gốc). */
export const linkRefundInputSchema = z.object({
  ...moneyWriteBase.shape,
  refundTransactionId: idSchema,
  originalTransactionId: idSchema,
  originalSplitId: idSchema.nullish(),
  amount: positiveYenSchema,
});
export type LinkRefundInput = z.input<typeof linkRefundInputSchema>;
export const unlinkRefundInputSchema = z.object({
  refundTransactionId: idSchema,
  originalTransactionId: idSchema,
  originalSplitId: idSchema.nullish(),
});
export type UnlinkRefundInput = z.input<typeof unlinkRefundInputSchema>;

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

export interface PersonRef {
  id: string;
  name: string;
  archived: boolean;
}

export interface CostShareParticipantVM {
  id: string;
  person: PersonRef;
  amount: Yen;
  received: Yen;
  outstanding: Yen;
}

export interface CostShareVM {
  id: string;
  kind: CostShareKind;
  transactionId: string;
  splitId: string;
  date: LocalDate;
  category: CategoryRef;
  total: Yen;
  myShare: Yen;
  /** Hoàn tiền đã áp vào phần của tôi. */
  myRefunded: Yen;
  /** "Phần tôi thực sự chịu". */
  myNetCost: Yen;
  participants: CostShareParticipantVM[];
  note: string | null;
  updatedAt: number;
}

export interface PeopleBalancesVM {
  people: (PersonRef & { owed: Yen; received: Yen; outstanding: Yen })[];
  totalOutstanding: Yen;
}

export interface RefundStatusVM {
  originalTransactionId: string;
  lines: {
    splitId: string | null;
    category: CategoryRef | null;
    original: Yen;
    refunded: Yen;
    refundable: Yen;
  }[];
  refunds: { refundTransactionId: string; date: LocalDate; amount: Yen }[];
  /** Hoàn đã lưu nhưng chưa liên kết giao dịch gốc ("Chưa liên kết giao dịch gốc"). */
  unlinked: boolean;
}
