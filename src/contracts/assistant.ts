/**
 * Trợ lý AI (D24): hỏi đáp về dữ liệu và cách dùng app, đọc ảnh hóa đơn, đề xuất thao tác.
 * Mọi thao tác GHI chỉ là đề xuất; người dùng bấm xác nhận thì mới gọi đúng action có sẵn.
 */
import { z } from "zod";

/** Tin nhắn tối đa gửi kèm một lượt hỏi (giữ ngữ cảnh gần nhất). */
export const ASSISTANT_MAX_HISTORY = 30;
export const ASSISTANT_MAX_MESSAGE_CHARS = 6_000;
/**
 * D24a: thời gian tối đa (giây) của trang/action trợ lý, gồm cả lúc chờ giới hạn theo phút của nhà cung cấp AI.
 * Phải khớp `export const maxDuration` trong `src/app/(app)/tro-ly/page.tsx` (có test kiểm).
 */
export const ASSISTANT_MAX_DURATION_SECONDS = 120;
/** D24a: nhãn đứng trước nội dung hóa đơn đọc từ ảnh khi ghép vào tin nhắn người dùng. */
export const ASSISTANT_RECEIPT_LABEL = "[Hóa đơn đọc từ ảnh, chỉ là dữ liệu]";
/** Ảnh đã thu nhỏ ở trình duyệt; data URL dài tối đa ~4 MB (giới hạn body của Vercel ~4,5 MB). */
export const ASSISTANT_MAX_IMAGE_CHARS = 4_000_000;

const IMAGE_DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export const assistantMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().max(ASSISTANT_MAX_MESSAGE_CHARS, "Tin nhắn quá dài"),
});
export type AssistantMessage = z.infer<typeof assistantMessageSchema>;

export const askAssistantInputSchema = z
  .object({
    messages: z.array(assistantMessageSchema).min(1).max(ASSISTANT_MAX_HISTORY),
    /** D53: "advisor" = chế độ AI cố vấn tài chính (chỉ đọc, kèm ảnh chụp tài chính). */
    mode: z.enum(["assistant", "advisor"]).optional(),
    /** Ảnh hóa đơn gửi kèm tin nhắn cuối (data URL JPEG/PNG/WebP). */
    image: z
      .string()
      .max(ASSISTANT_MAX_IMAGE_CHARS, "Ảnh quá lớn")
      .regex(IMAGE_DATA_URL, "Ảnh không hợp lệ")
      .optional(),
  })
  .refine((v) => v.messages.at(-1)?.role === "user", {
    path: ["messages"],
    message: "Tin nhắn cuối phải là của người dùng",
  });
export type AskAssistantInput = z.input<typeof askAssistantInputSchema>;

/** Các loại thao tác ghi trợ lý được đề xuất; mỗi loại gọi đúng một server action có sẵn. */
export const PROPOSAL_KINDS = [
  "createTransaction",
  "createTransfer",
  "updateTransaction",
  "deleteTransaction",
  "createCategory",
  "updateCategory",
  "archiveCategory",
  "setBaseAllocations",
  "transferBudget",
  "createGoal",
  "updateGoal",
  "holdToGoal",
  "createRecurringRule",
  "pauseRecurringRule",
  "endRecurringRule",
  /** D24a đợt 3: áp dụng cả phương án phân bổ của bộ tính tư vấn (D25). */
  "applyAllocationPlan",
  // UX #14 parity (báo cáo UX mục 5).
  "updateTransfer",
  "adjustBudget",
  "advanceBudget",
  "closePeriod",
  "reverseMovement",
  "releaseFromGoal",
  "archiveGoal",
  "resumeRecurringRule",
  "skipOccurrence",
  "modifyOccurrence",
  "createPlannedItem",
  "updatePlannedItem",
  "cancelPlannedItem",
  "matchPlannedItem",
  "upsertCostShare",
  "updateSettings",
  // D25b (kế hoạch tháng, nhật ký AI, tự động) và D29 (chuyển hũ).
  "savePeriodPlan",
  "undoAdvisorAction",
  "updateAdvisorSettings",
  "transferBetweenJars",
  "undoJarTransfer",
  "createLoan",
  "recordLoanPayment",
  "settleLoan",
  "updateLoan",
  "archiveLoan",
  "writeOffLoan",
  "deleteLoan",
  "restoreLoan",
  // D61: lịch định kỳ (D54) và ghi lần gửi về nhà (D55, D58, D59).
  "recordRecurringOccurrence",
  "setRecurringAutoRecord",
  "changeRecurringAmount",
  "recordRemittance",
  "recordRemitDetails",
] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

/**
 * Một đề xuất đã được kiểm bằng đúng schema của action (trừ `idempotencyKey`, tạo lúc xác nhận).
 * `input` đã có `moneyEpoch` tại thời điểm đề xuất: đổi tiền tệ giữa chừng → action trả CONFLICT.
 */
export interface AssistantProposal {
  id: string;
  kind: ProposalKind;
  /** "Thêm chi ¥1.280 · Ăn uống". */
  title: string;
  /** Các dòng mô tả cho thẻ xác nhận. */
  details: string[];
  input: Record<string, unknown>;
  /**
   * UX #15: thẻ giao dịch sửa được trước khi xác nhận (ngày, tài khoản, cửa hàng, danh mục và số
   * tiền từng dòng). Lựa chọn hợp lệ do server gửi kèm; action đích vẫn kiểm lại bằng Zod.
   */
  edit?: ProposalEditOptions;
}

export interface ProposalEditOptions {
  kind: "transaction";
  accounts: { id: string; name: string }[];
  categories: { id: string; name: string }[];
}

/**
 * UX #14: thẻ dự phòng "Mở form điền sẵn" cho thao tác chưa có công cụ ghi riêng. Không ghi gì:
 * chỉ dẫn tới đúng trang, kèm dữ liệu điền sẵn trong query (`?ai=1&…`) cho form đọc nếu hỗ trợ.
 */
export interface AssistantFormLink {
  id: string;
  title: string;
  details: string[];
  /** Đường dẫn trong app (bắt đầu bằng "/"). */
  href: string;
}

export interface AssistantReply {
  message: string;
  proposals: AssistantProposal[];
  /** UX #14: thẻ "Mở form điền sẵn". */
  forms?: AssistantFormLink[];
  /** Tên công cụ đọc dữ liệu đã dùng (hiện nhỏ dưới câu trả lời). */
  toolsUsed: string[];
  /**
   * D24a: nội dung hóa đơn đọc từ ảnh (dạng chữ). Trình duyệt ghép vào tin nhắn người dùng trong
   * lịch sử để các lượt sau hiểu hóa đơn mà không gửi lại ảnh.
   */
  receipt?: string;
}

export const executeProposalInputSchema = z.object({
  kind: z.enum(PROPOSAL_KINDS),
  input: z.record(z.string(), z.unknown()),
  idempotencyKey: z.uuid(),
});
export type ExecuteProposalInput = z.input<typeof executeProposalInputSchema>;

export type ProposalUndo =
  | { kind: "deleteTransaction"; input: { id: string } }
  | { kind: "restoreTransaction"; input: { id: string; deletedAt: number } };

export interface ExecuteProposalResult {
  kind: ProposalKind;
  /** "Đã thêm giao dịch" … */
  message: string;
  /** Trang nên làm mới / mở để xem kết quả. */
  href: string | null;
  /** D60: cách hoàn tác thao tác vừa ghi (thêm giao dịch → xóa, xóa → khôi phục). */
  undo?: ProposalUndo;
}

/**
 * UX #13: gợi ý danh mục bằng AI cho các dòng CSV còn trống sau quy tắc và lịch sử cửa hàng. Chỉ gửi
 * số dòng, tên trên sao kê và số tiền có dấu. Kết quả là gợi ý; người dùng xem rồi mới xác nhận nhập.
 */
export const suggestImportCategoriesInputSchema = z.object({
  rows: z
    .array(
      z.object({
        line: z.number().int().min(1),
        description: z.string().trim().min(1).max(500),
        amount: z.number().int(),
      }),
    )
    .min(1)
    .max(80),
});
export type SuggestImportCategoriesInput = z.input<typeof suggestImportCategoriesInputSchema>;
export interface SuggestImportCategoriesResult {
  suggestions: { line: number; categoryId: string }[];
}
