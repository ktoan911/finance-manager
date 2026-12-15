/**
 * Xuất CSV, sao lưu JSON và khôi phục (D13.6).
 * Envelope: `{ format: "so-tien-backup", schemaVersion, exportedAt, appVersion, data }`.
 * Khôi phục: ghi đè toàn bộ dữ liệu nghiệp vụ trong một transaction sau khi xác nhận; phiên bản tệp
 * > phiên bản app → từ chối; thấp hơn → chạy migrator khai báo trong `BACKUP_MIGRATORS` (backend).
 * Bảng auth (`user`, `session`, `account`, `verification`), `restore_runs` và `currency_changes` (lịch sử đổi đơn vị D18; đơn vị hiện hành nằm ở `settings.currency`) KHÔNG nằm trong bản sao. `ledger_reset_guard` là bảng kỹ thuật cho trigger reset của seed (SEC-6), cũng không sao lưu.
 */
import { z } from "zod";
import type { Yen } from "@/domain/money";
import { idempotencyKeySchema } from "../primitives";
import { transactionListQuerySchema } from "../transaction-filter";

export const BACKUP_FORMAT = "so-tien-backup";
export const BACKUP_SCHEMA_VERSION = 1;

/**
 * Bảng trong bản sao, theo thứ tự cha → con (khôi phục chèn theo thứ tự này, xóa theo thứ tự
 * ngược). Bỏ qua: bảng auth, `restore_runs`, các dòng thô của lô nhập (`import_rows`, lô vẫn giữ
 * để `reconciliations.batch_id` còn chỗ trỏ) và trạng thái suy ra được (`alert_events`).
 */
export const BACKUP_TABLES = [
  // Đợt 1
  "settings",
  "pay_schedule_history",
  "accounts",
  "goals",
  "categories",
  "transactions",
  "transaction_splits",
  "planned_items",
  "budget_periods",
  "budget_allocations",
  "budget_movements",
  "period_snapshots",
  "period_review_flags",
  // Đợt 2
  "recurring_rules",
  "recurring_rule_pauses",
  "recurrence_exceptions",
  "recurring_occurrences",
  "card_schedules",
  "card_statements",
  "card_payment_allocations",
  "goal_spendings",
  "budget_method_configs",
  "budget_template_applications",
  "budget_template_application_items",
  "period_reflections",
  "planned_match_events",
  // Đợt 3
  "import_profiles",
  "import_batches",
  "category_rules",
  "alert_thresholds",
  "people",
  "cost_shares",
  "cost_share_participants",
  "reimbursement_links",
  "refund_links",
  "reconciliations",
  // Máy tính tiết kiệm (D15). Tùy chọn khi khôi phục: tệp cũ thiếu nhóm này coi như rỗng.
  "savings_rate_tables",
  "savings_rate_rows",
  "savings_scenarios",
  "savings_reminders",
  // Tư vấn (D25). Tùy chọn khi khôi phục: tệp cũ thiếu nhóm này coi như rỗng.
  "advisor_reviews",
  "advisor_applications",
  // D25b (0016). Tùy chọn khi khôi phục.
  "advisor_settings",
  "advisor_period_plans",
  "advisor_special_items",
  "advisor_goal_targets",
  "advisor_actions",
  // Vay & nợ (D27). Tùy chọn khi khôi phục: tệp cũ thiếu coi như rỗng.
  "loans",
  // Tổng tiết kiệm và sổ gửi (D33). Tùy chọn khi khôi phục.
  "savings_books",
  "savings_adjustments",
] as const;
export type BackupTable = (typeof BACKUP_TABLES)[number];

/** Bảng thêm sau khi đã phát hành schemaVersion 1: tệp cũ thiếu thì coi như rỗng (không cần migrator). */
export const OPTIONAL_BACKUP_TABLES: readonly BackupTable[] = [
  "savings_rate_tables",
  "savings_rate_rows",
  "savings_scenarios",
  "savings_reminders",
  "advisor_reviews",
  "advisor_applications",
  "advisor_settings",
  "advisor_period_plans",
  "advisor_special_items",
  "advisor_goal_targets",
  "advisor_actions",
  "loans",
  "savings_books",
  "savings_adjustments",
];

/** Một hàng: object phẳng, khóa là tên cột snake_case như trong DB, giá trị JSON nguyên thủy. */
const backupRowSchema = z.record(
  z.string().regex(/^[a-z][a-z0-9_]*$/),
  z.union([z.string(), z.number(), z.boolean(), z.null()]),
);

export const backupDataSchema = z
  .object(
    Object.fromEntries(
      BACKUP_TABLES.map((t) => {
        const rows = z.array(backupRowSchema).max(2_000_000);
        return [t, OPTIONAL_BACKUP_TABLES.includes(t) ? rows.optional() : rows];
      }),
    ) as {
      [K in BackupTable]: z.ZodArray<typeof backupRowSchema>;
    },
  )
  .strict();

/** Envelope chỉ kiểm khung; từng hàng được backend kiểm lại theo schema + ràng buộc DB khi chèn. */
export const backupEnvelopeSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.number().int().min(1),
  exportedAt: z.iso.datetime({ offset: true }),
  appVersion: z.string().min(1).max(40),
  data: z.record(z.string(), z.array(backupRowSchema)),
});
export type BackupEnvelope = z.output<typeof backupEnvelopeSchema>;

/** Phân loại phiên bản tệp so với app. */
export function backupVersionSupport(
  fileVersion: number,
  appVersion: number = BACKUP_SCHEMA_VERSION,
): "same" | "needs_migration" | "too_new" {
  if (fileVersion === appVersion) return "same";
  return fileVersion < appVersion ? "needs_migration" : "too_new";
}

/** Xuất CSV theo bộ lọc đang áp dụng (toàn bộ kết quả, không chỉ trang đang xem). */
export const exportTransactionsCsvInputSchema = z.object({
  query: transactionListQuerySchema.omit({ page: true, pageSize: true }),
  encoding: z.enum(["utf-8", "utf-8-bom"]).default("utf-8-bom"),
});
export type ExportTransactionsCsvInput = z.input<typeof exportTransactionsCsvInputSchema>;

/**
 * D17: body của Vercel tối đa 4,5 MB nên payload trên đường truyền (chuỗi gửi lên) phải < 4 MB. Gửi `.json`
 * thường chỉ khi nhỏ; còn lại client nén gzip (`CompressionStream("gzip")`), mã hóa base64 rồi gửi ở
 * `contentGzipBase64` (≈ 3 MB gzip). Server giải nén với giới hạn 50 MB sau giải nén (chống bom nén).
 */
export const MAX_RESTORE_WIRE_BYTES = 4 * 1024 * 1024;
export const MAX_RESTORE_DECOMPRESSED_BYTES = 50 * 1024 * 1024;

const oneContent = (v: { content?: string | undefined; contentGzipBase64?: string | undefined }) =>
  (v.content !== undefined) !== (v.contentGzipBase64 !== undefined);
const oneContentMessage = {
  message: "Gửi đúng một trong content hoặc contentGzipBase64",
  path: ["content"],
};

/** Bước 1: tải tệp lên để kiểm + xem trước (không ghi). */
export const previewRestoreInputSchema = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    /** Nội dung JSON (UTF-8), chỉ khi nhỏ (< 4 MB). */
    content: z.string().min(2).optional(),
    /** Nội dung JSON nén gzip, mã hóa base64 (độ dài chuỗi < 4 MB). */
    contentGzipBase64: z.string().min(4).optional(),
  })
  .refine(oneContent, oneContentMessage);
export type PreviewRestoreInput = z.input<typeof previewRestoreInputSchema>;

/**
 * Bước 2: "Xác nhận khôi phục" (D16.1). Server KHÔNG lưu tệp giữa hai bước (serverless), nên client gửi lại đúng
 * `content` đã xem trước kèm `previewHash` (sha256 của tệp lúc xem trước, = `RestorePreviewVM.previewHash`).
 * Server băm lại `content` và so với `previewHash` trước khi ghi; lệch → `CONFLICT`. `previewToken` gắn với dữ liệu
 * hiện tại (đổi sau xem trước → `CONFLICT`). Idempotent theo `idempotencyKey` (`restore_runs`).
 */
export const confirmRestoreInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    previewHash: z.string().regex(/^[0-9a-f]{64}$/),
    previewToken: z.string().min(16).max(128),
    confirmReplaceAll: z.literal(true),
    /** Như bước 1: đúng một trong `content` / `contentGzipBase64`. `previewHash` tính trên nội dung ĐÃ giải nén. */
    content: z.string().min(2).optional(),
    contentGzipBase64: z.string().min(4).optional(),
  })
  .refine(oneContent, oneContentMessage);
export type ConfirmRestoreInput = z.input<typeof confirmRestoreInputSchema>;

export interface RestorePreviewVM {
  fileSha256: string;
  /** = `fileSha256`; gửi lại làm `previewHash` khi xác nhận (D16.1). */
  previewHash: string;
  fileSchemaVersion: number;
  appSchemaVersion: number;
  support: "same" | "needs_migration" | "too_new";
  /** Ghi chú chuyển đổi khi `needs_migration`. */
  migrationNotes: string[];
  tables: { table: BackupTable; current: number; incoming: number }[];
  dateRange: { min: string; max: string } | null;
  /** Lỗi dữ liệu/tham chiếu, theo bảng + chỉ số hàng. */
  errors: { table: string; index: number | null; message: string }[];
  canRestore: boolean;
  previewToken: string;
}

export interface RestoreResultVM {
  restoredAt: number;
  counts: Record<string, number>;
  /** Tổng số dư sau khôi phục để đối chiếu nhanh. */
  totalLiquidBalance: Yen;
}
