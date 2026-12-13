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
] as const;
export type BackupTable = (typeof BACKUP_TABLES)[number];

/** Một hàng: object phẳng, khóa là tên cột snake_case như trong DB, giá trị JSON nguyên thủy. */
const backupRowSchema = z.record(
  z.string().regex(/^[a-z][a-z0-9_]*$/),
  z.union([z.string(), z.number(), z.boolean(), z.null()]),
);

export const backupDataSchema = z
  .object(
    Object.fromEntries(BACKUP_TABLES.map((t) => [t, z.array(backupRowSchema).max(2_000_000)])) as {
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

/** Bước 1: tải tệp lên để kiểm + xem trước (không ghi). */
export const previewRestoreInputSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  /** Nội dung JSON (UTF-8). Giới hạn kích thước kiểm ở server. */
  content: z.string().min(2),
});
export type PreviewRestoreInput = z.input<typeof previewRestoreInputSchema>;

/**
 * Bước 2: "Xác nhận khôi phục" (D16.1). Server KHÔNG lưu tệp giữa hai bước (serverless), nên client gửi lại đúng
 * `content` đã xem trước kèm `previewHash` (sha256 của tệp lúc xem trước, = `RestorePreviewVM.previewHash`).
 * Server băm lại `content` và so với `previewHash` trước khi ghi; lệch → `CONFLICT`. `previewToken` gắn với dữ liệu
 * hiện tại (đổi sau xem trước → `CONFLICT`). Idempotent theo `idempotencyKey` (`restore_runs`).
 */
export const confirmRestoreInputSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  previewHash: z.string().regex(/^[0-9a-f]{64}$/),
  previewToken: z.string().min(16).max(128),
  confirmReplaceAll: z.literal(true),
  content: z.string().min(2),
});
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
