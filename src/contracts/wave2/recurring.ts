/**
 * Lịch định kỳ (hóa đơn, lương thực nhận) — input + view-model.
 * Hình dạng `frequency` trùng `RecurrenceFrequency` của src/domain/planning/recurrence.ts
 * (+ `payday` do backend đổi thành monthly theo ngày lương trong Cài đặt).
 * `endDate` là ngày kết thúc BAO GỒM (như domain và UI "ngày kết thúc bao gồm").
 */
import { z } from "zod";
import { daysInMonth, type LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import {
  moneyWriteBase,
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  noteSchema,
  positiveYenSchema,
} from "../primitives";
import type { AccountRef, CategoryRef } from "../view-models/common";
import { RECURRING_KINDS, type RecurringKind } from "./enums";

export const recurrenceFrequencySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("monthly"),
    dayOfMonth: z.number().int().min(1).max(31),
    intervalMonths: z.number().int().min(1).max(120).optional(),
  }),
  z.object({
    kind: z.literal("weekly"),
    /** ISO: 1 = thứ Hai … 7 = Chủ nhật. */
    weekday: z.number().int().min(1).max(7),
    intervalWeeks: z.number().int().min(1).max(52).optional(),
  }),
  z
    .object({
      kind: z.literal("yearly"),
      month: z.number().int().min(1).max(12),
      dayOfMonth: z.number().int().min(1).max(31),
    })
    .refine((f) => f.dayOfMonth <= daysInMonth(2000, f.month), {
      message: "Ngày không có trong tháng đã chọn",
      path: ["dayOfMonth"],
    }),
  /** Theo ngày nhận lương trong Cài đặt. */
  z.object({ kind: z.literal("payday") }),
]);
export type RecurrenceFrequencyInput = z.input<typeof recurrenceFrequencySchema>;
export type RecurrenceFrequencyData = z.output<typeof recurrenceFrequencySchema>;

/** Hướng tiền của từng loại lịch. */
export function directionOfRecurringKind(kind: RecurringKind): "in" | "out" {
  return kind === "salary" || kind === "other_income" ? "in" : "out";
}

const ruleFields = {
  kind: z.enum(RECURRING_KINDS),
  name: z.string().trim().min(1, "Nhập tên lịch").max(80, "Tối đa 80 ký tự"),
  /** Số thực nhận với lương (D13.2). */
  amount: positiveYenSchema,
  accountId: idSchema,
  categoryId: idSchema.nullish(),
  frequency: recurrenceFrequencySchema,
  startDate: localDateSchema,
  /** Ngày kết thúc bao gồm; null/bỏ trống = không có ngày kết thúc. */
  endDate: localDateSchema.nullish(),
  /** Chỉ khoản thu: "Tự xác nhận số tiền theo lịch". */
  autoConfirm: z.boolean().default(false),
  note: noteSchema,
};

function refineRule(
  v: { kind?: RecurringKind; autoConfirm?: boolean; startDate?: string; endDate?: string | null },
  ctx: z.RefinementCtx,
) {
  if (v.kind && v.autoConfirm && directionOfRecurringKind(v.kind) === "out") {
    ctx.addIssue({
      code: "custom",
      path: ["autoConfirm"],
      message: "Chỉ khoản thu mới tự xác nhận",
    });
  }
  if (v.startDate && v.endDate && v.endDate < v.startDate) {
    ctx.addIssue({
      code: "custom",
      path: ["endDate"],
      message: "Ngày kết thúc phải từ ngày bắt đầu trở đi",
    });
  }
}

/** Tạo lịch và sinh kế hoạch trong tầm dự báo (idempotent theo (lịch, ngày gốc)). */
export const createRecurringRuleInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    idempotencyKey: idempotencyKeySchema,
    ...ruleFields,
    /** D67: khoản chi có danh mục tự ghi khi đến hạn (mặc định có); khoản thu bỏ qua cờ này. */
    autoRecord: z.boolean().default(true),
  })
  .superRefine(refineRule);
export type CreateRecurringRuleInput = z.input<typeof createRecurringRuleInputSchema>;
export type CreateRecurringRuleData = z.output<typeof createRecurringRuleInputSchema>;

export const previewSeriesChangeInputSchema = z
  .object({
    ruleId: idSchema,
    fromOriginalDate: localDateSchema,
    mode: z.enum(["from_this", "from_next"]),
    /** Chỉ các trường đổi; bỏ trống = giữ. Không đổi được `kind`. */
    changes: z
      .object({ ...ruleFields, autoConfirm: z.boolean().optional() })
      .omit({ kind: true })
      .partial(),
    keepModified: z.boolean().default(true),
  })
  .superRefine((v, ctx) => refineRule(v.changes, ctx));
export type PreviewSeriesChangeInput = z.input<typeof previewSeriesChangeInputSchema>;
export type PreviewSeriesChangeData = z.output<typeof previewSeriesChangeInputSchema>;

/**
 * "Sửa cả chuỗi": tách chuỗi tại `fromOriginalDate` (`from_this`) hoặc lần kế tiếp (`from_next`).
 * Lần đã khớp/đã qua giữ nguyên; lần đã chỉnh riêng giữ nếu `keepModified`. Gửi kèm `previewToken`
 * lấy từ `SeriesChangePreviewVM` → dữ liệu đổi trong lúc xem trước thì trả CONFLICT.
 */
export const updateRecurringSeriesInputSchema = previewSeriesChangeInputSchema.safeExtend({
  ...moneyWriteBase.shape,
  idempotencyKey: idempotencyKeySchema,
  previewToken: z.string().min(1).max(128),
});
export type UpdateRecurringSeriesInput = z.input<typeof updateRecurringSeriesInputSchema>;
export type UpdateRecurringSeriesData = z.output<typeof updateRecurringSeriesInputSchema>;

/** "Sửa lần này" (ngoại lệ `modify` theo ngày gốc). Bỏ trống trường = giữ theo lịch. */
export const modifyOccurrenceInputSchema = z.object({
  ...moneyWriteBase.shape,
  ruleId: idSchema,
  originalDate: localDateSchema,
  date: localDateSchema.optional(),
  amount: positiveYenSchema.optional(),
  accountId: idSchema.optional(),
  note: noteSchema,
  confirmed: z.boolean().optional(),
});
export type ModifyOccurrenceInput = z.input<typeof modifyOccurrenceInputSchema>;
export type ModifyOccurrenceData = z.output<typeof modifyOccurrenceInputSchema>;

/** "Bỏ qua lần này" / "Dùng lại lịch gốc" (xóa ngoại lệ). */
export const occurrenceRefInputSchema = z.object({
  ruleId: idSchema,
  originalDate: localDateSchema,
});
export type OccurrenceRefInput = z.input<typeof occurrenceRefInputSchema>;
export type OccurrenceRefData = z.output<typeof occurrenceRefInputSchema>;

/** Tạm dừng từ `from` / tiếp tục từ `from` / kết thúc ở `endDate` (bao gồm). */
export const pauseRecurringRuleInputSchema = z.object({ ruleId: idSchema, from: localDateSchema });
export type PauseRecurringRuleInput = z.input<typeof pauseRecurringRuleInputSchema>;
export const resumeRecurringRuleInputSchema = z.object({ ruleId: idSchema, from: localDateSchema });
export type ResumeRecurringRuleInput = z.input<typeof resumeRecurringRuleInputSchema>;
export const endRecurringRuleInputSchema = z.object({ ruleId: idSchema, endDate: localDateSchema });
export type EndRecurringRuleInput = z.input<typeof endRecurringRuleInputSchema>;

/** D54: bật/tắt tự ghi khoản chi định kỳ khi đến hạn. */
export const setRecurringAutoRecordInputSchema = z.object({ ruleId: idSchema, on: z.boolean() });
export type SetRecurringAutoRecordInput = z.input<typeof setRecurringAutoRecordInputSchema>;

/** D54: "Đã trả" — ghi một lần đến hạn thành giao dịch chi và khớp kế hoạch. */
export const recordOccurrenceInputSchema = z.object({
  ...moneyWriteBase.shape,
  ruleId: idSchema,
  originalDate: localDateSchema,
  /** Số thực trả (hóa đơn điện, gas… mỗi tháng một khác); bỏ trống = số của lịch. */
  amount: positiveYenSchema.optional(),
  note: noteSchema,
});
export type RecordOccurrenceInput = z.input<typeof recordOccurrenceInputSchema>;

/** D54: đổi số tiền của lịch từ lần đến hạn kế tiếp (サブスク tăng giá). */
export const changeRecurringAmountInputSchema = z.object({
  ...moneyWriteBase.shape,
  idempotencyKey: idempotencyKeySchema,
  ruleId: idSchema,
  amount: positiveYenSchema,
});
export type ChangeRecurringAmountInput = z.input<typeof changeRecurringAmountInputSchema>;

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

/** = `OccurrenceStatus` của domain + `matched` (đã khớp giao dịch) + `cancelled`. */
export type RecurringOccurrenceStatus =
  "scheduled" | "modified" | "skipped" | "paused" | "matched" | "cancelled";

export interface RecurringOccurrenceVM {
  /** `${ruleId}:${originalDate}`. */
  key: string;
  ruleId: string;
  originalDate: LocalDate;
  date: LocalDate;
  amount: Yen;
  account: AccountRef;
  status: RecurringOccurrenceStatus;
  /** Ngày bị dời vì tháng ngắn hơn ("ngày dịch"). */
  clamped: boolean;
  confirmed: boolean;
  overdue: boolean;
  /** Khoản kế hoạch đã sinh; null = chỉ là bản xem trước (ngoài tầm đã sinh). */
  plannedItemId: string | null;
  matchedTransactionId: string | null;
}

export interface RecurringRuleVM {
  id: string;
  kind: RecurringKind;
  direction: "in" | "out";
  name: string;
  amount: Yen;
  account: AccountRef;
  category: CategoryRef | null;
  frequency: RecurrenceFrequencyData;
  /** Mô tả sẵn ("Hằng tháng ngày 31", "Theo ngày nhận lương"). */
  frequencyLabel: string;
  startDate: LocalDate;
  endDate: LocalDate | null;
  autoConfirm: boolean;
  /** D54: tự ghi giao dịch khi đến hạn (từ ngày này); null = không. */
  autoRecordSince: LocalDate | null;
  note: string | null;
  status: "active" | "paused" | "ended";
  pauses: { start: LocalDate; endExclusive: LocalDate | null }[];
  supersedesRuleId: string | null;
  /** Ít nhất 3 lần sắp tới còn hiệu lực (hoặc hết lịch nếu ít hơn). */
  upcoming: RecurringOccurrenceVM[];
  updatedAt: number;
}

export interface RecurringListVM {
  rules: RecurringRuleVM[];
  /** Mốc cuối (nửa mở) mà kế hoạch đã được sinh tới. */
  generatedUntil: LocalDate;
}

/** Xem trước "Sửa cả chuỗi"/tạm dừng/tiếp tục/kết thúc. */
export interface SeriesChangePreviewVM {
  ruleId: string;
  affectedCount: number;
  firstDate: LocalDate | null;
  lastDate: LocalDate | null;
  /** Lần đã chỉnh riêng / đã khớp được giữ nguyên. */
  keptModified: RecurringOccurrenceVM[];
  keptMatched: RecurringOccurrenceVM[];
  before: RecurringOccurrenceVM[];
  after: RecurringOccurrenceVM[];
  previewToken: string;
}

export interface RecurringRuleResult {
  rule: RecurringRuleVM;
  /** Số khoản kế hoạch mới sinh (gửi lại → 0). */
  generatedCount: number;
}
