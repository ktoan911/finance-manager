/**
 * Nhập CSV (D13.5). Mapping trùng `ImportMapping` (version 1) của src/domain/import/mapping.ts;
 * lỗi dòng trùng `RowIssue`; trạng thái trùng = `DuplicateVerdict`.
 * Luồng: previewImport (tạo lô `draft`) → người dùng quyết định từng dòng → commitImport.
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import { idSchema, nameSchema, moneyWriteBase } from "../primitives";
import type { AccountRef, CategoryRef } from "../view-models/common";
import {
  CSV_DELIMITERS,
  IMPORT_ENCODINGS,
  IMPORT_ROW_DECISIONS,
  type ImportEncoding,
  type ImportRowDecision,
  type ImportRowStatus,
} from "./enums";

/**
 * Giới hạn tệp nhập (server action kiểm lại). Tệp gửi dạng base64 (×4/3) trong body của server action, mà body
 * của Vercel Functions tối đa 4,5 MB: 3 MB tệp → 4 MB base64 + phần JSON, còn dư an toàn (IMP-2). Muốn nhận tệp
 * lớn hơn phải đổi sang route handler stream. `next.config.ts` đặt `serverActions.bodySizeLimit` ≥ 5 MB.
 */
export const MAX_IMPORT_FILE_BYTES = 3 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 20_000;

const column = z.number().int().min(0).max(200);

/** = `ImportMapping` version 1 của domain/import. */
export const importMappingSchema = z.object({
  version: z.literal(1),
  encoding: z.enum(IMPORT_ENCODINGS).optional(),
  delimiter: z.enum(CSV_DELIMITERS).optional(),
  hasHeader: z.boolean(),
  headers: z.array(z.string().max(200)).max(200).optional(),
  dateOrder: z.enum(["auto", "ymd", "dmy", "mdy"]),
  dateColumn: column,
  amount: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("signed"), column, negativeIs: z.enum(["outflow", "inflow"]) }),
    z.object({ kind: z.literal("split"), outColumn: column, inColumn: column }),
  ]),
  descriptionColumn: column.optional(),
  externalIdColumn: column.optional(),
  noteColumn: column.optional(),
  categoryColumn: column.optional(),
  balanceColumn: column.optional(),
});
export type ImportMappingInput = z.input<typeof importMappingSchema>;
export type ImportMappingData = z.output<typeof importMappingSchema>;

/**
 * Đọc + kiểm + xem trước. Tệp gửi dạng base64 (hoặc `File` trong FormData, action tự đổi).
 * Bỏ trống `mapping` → dùng hồ sơ `profileId` hoặc `suggestMapping` từ tiêu đề.
 */
export const previewImportInputSchema = z.object({
  accountId: idSchema,
  fileName: z.string().trim().min(1).max(255),
  fileBase64: z
    .string()
    .min(1)
    .max(Math.ceil((MAX_IMPORT_FILE_BYTES * 4) / 3) + 4, "Tệp quá lớn"),
  /** Ép mã hóa/dấu phân cách (người dùng chọn lại khi đoán sai). */
  encoding: z.enum(IMPORT_ENCODINGS).optional(),
  delimiter: z.enum(CSV_DELIMITERS).optional(),
  profileId: idSchema.optional(),
  mapping: importMappingSchema.optional(),
});
export type PreviewImportInput = z.input<typeof previewImportInputSchema>;
export type PreviewImportData = z.output<typeof previewImportInputSchema>;

/**
 * Xác nhận nhập. `idempotencyKey` = `importIdempotencyKey(bytes, accountId, mapping)` từ bản xem
 * trước (UNIQUE ở `import_batches`) → xác nhận lại cùng tệp không nhập hai lần (`replayed`).
 * Không xác nhận được khi còn dòng lỗi/nghi trùng chưa quyết định trong tập sẽ nhập.
 */
export const commitImportInputSchema = z.object({
  ...moneyWriteBase.shape,
  batchId: idSchema,
  idempotencyKey: z.string().regex(/^[0-9a-f]{64}$/, "Khóa nhập không hợp lệ"),
  decisions: z
    .array(
      z.object({
        line: z.number().int().min(1),
        decision: z.enum(IMPORT_ROW_DECISIONS),
        /** Danh mục chọn cho dòng (ghi đè gợi ý). Bỏ qua khi `transferAccountId` có giá trị. */
        categoryId: idSchema.nullish(),
        /**
         * Nhập dòng này thành CHUYỂN NỘI BỘ (D5) với tài khoản đối ứng này, không phải chi/thu: dòng tiền ra →
         * chuyển từ tài khoản của lô sang đối ứng; dòng tiền vào → chuyển từ đối ứng sang tài khoản của lô.
         * Dùng cho trả thẻ, nạp PASMO, rút tiền. Chỉ hợp lệ với `decision: "import" | "keep_both"`.
         */
        transferAccountId: idSchema.nullish(),
      }),
    )
    .max(MAX_IMPORT_ROWS),
  /** Lưu mapping đã dùng thành hồ sơ của tài khoản. */
  saveProfileAs: nameSchema.optional(),
});
export type CommitImportInput = z.input<typeof commitImportInputSchema>;
export type CommitImportData = z.output<typeof commitImportInputSchema>;

export const saveImportProfileInputSchema = z.object({
  id: idSchema.optional(),
  accountId: idSchema,
  name: nameSchema,
  mapping: importMappingSchema,
});
export type SaveImportProfileInput = z.input<typeof saveImportProfileInputSchema>;

export const abandonImportInputSchema = z.object({ batchId: idSchema });
export type AbandonImportInput = z.input<typeof abandonImportInputSchema>;

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

/** = `RowIssue` của domain/import. */
export interface ImportRowIssueVM {
  line: number;
  column: number | null;
  field: "row" | "date" | "amount" | "amountOut" | "amountIn" | "balance";
  code: string;
  value: string;
  /** Đã gồm "Dòng {n}: …". */
  message: string;
}

export interface ImportDuplicateMatchVM {
  source: "existing" | "file";
  by: "external_id" | "fingerprint";
  transactionId: string | null;
  line: number | null;
  /** Tóm tắt bản ghi trùng để xem song song. */
  date: LocalDate | null;
  signedAmount: Yen | null;
  description: string | null;
}

export interface ImportRowVM {
  line: number;
  cells: string[];
  status: ImportRowStatus;
  date: LocalDate | null;
  signedAmount: Yen | null;
  description: string | null;
  externalId: string | null;
  note: string | null;
  balance: Yen | null;
  issues: ImportRowIssueVM[];
  duplicates: ImportDuplicateMatchVM[];
  suggestedCategory: CategoryRef | null;
  /**
   * Gợi ý đây là chuyển nội bộ: ưu tiên quy tắc loại `transfer` (`reason: "rule"`, khi đó `suggestedByRule` cũng có
   * giá trị), rồi tên tài khoản trong nội dung / trả thẻ / nạp ví. Chỉ là gợi ý:
   * người dùng xác nhận bằng cách gửi `transferAccountId` ở `commitImport`.
   */
  suggestedTransfer?: {
    account: AccountRef;
    reason: "rule" | "name_match" | "card_payment" | "wallet_topup";
  } | null;
  /** "Gợi ý theo quy tắc {tên}". */
  suggestedByRule: { id: string; name: string } | null;
  /**
   * UX #13: nguồn của `suggestedCategory`: quy tắc, cột danh mục trong tệp, hoặc lịch sử cửa hàng
   * (danh mục dùng nhiều nhất cho cùng cửa hàng). Gợi ý AI không lưu ở đây (UI giữ riêng).
   */
  suggestedBy?: "rule" | "file" | "history" | null;
  /** Quyết định hiện tại (mặc định: new → import, already_exists → skip, còn lại → null). */
  decision: ImportRowDecision | null;
}

export interface ImportPreviewVM {
  batchId: string;
  idempotencyKey: string;
  account: AccountRef;
  fileName: string;
  decode: {
    encoding: ImportEncoding;
    confidence: "certain" | "high" | "medium" | "low";
    hadBom: boolean;
    replacementCount: number;
    alternatives: ImportEncoding[];
  };
  delimiter: (typeof CSV_DELIMITERS)[number];
  header: string[] | null;
  mapping: ImportMappingData;
  mappingIssues: { code: string; message: string }[];
  rows: ImportRowVM[];
  counts: {
    total: number;
    new: number;
    error: number;
    alreadyExists: number;
    externalIdConflict: number;
    possibleDuplicate: number;
    undecided: number;
  };
  dateRange: { min: LocalDate; max: LocalDate } | null;
  /** Đã từng xác nhận cùng tệp + mapping (lô committed có cùng khóa). */
  alreadyImportedBatchId: string | null;
}

export interface ImportResultVM {
  batchId: string;
  importedCount: number;
  skippedCount: number;
  keptBothCount: number;
  transactionIds: string[];
  /**
   * Chuyển nội bộ trả thẻ vừa nhập đã được tự khớp với khoản kế hoạch trả thẻ (D13.1): cùng tài khoản nguồn, cùng
   * thẻ, cùng số tiền, ngày lệch ≤ 7 ngày. Bỏ trống/rỗng nếu không có.
   */
  matchedPlannedItems?: { transactionId: string; plannedItemId: string }[];
  dateRange: { min: LocalDate; max: LocalDate } | null;
  committedAt: number;
}

export interface ImportProfileVM {
  id: string;
  accountId: string;
  name: string;
  mapping: ImportMappingData;
  updatedAt: number;
}
