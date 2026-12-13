/** Phong bì sao lưu JSON (D13.6): `{ format, schemaVersion, exportedAt, appVersion, data }`. */
import { z } from "zod";

export const BACKUP_FORMAT = "so-tien-backup";

export const backupRecordSchema = z.record(z.string(), z.unknown());

/** `data`: tên bảng → mảng bản ghi. Domain không biết cột cụ thể; mỗi bản ghi cần `id` chuỗi (kiểm ở validate). */
export const backupDataSchema = z.record(z.string(), z.array(z.unknown()));

export const backupEnvelopeSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.number().int().min(1),
  exportedAt: z.iso.datetime(),
  appVersion: z.string().min(1),
  data: backupDataSchema,
});

export type BackupEnvelope = z.infer<typeof backupEnvelopeSchema>;
export type BackupData = BackupEnvelope["data"];

export interface CreateBackupInput {
  schemaVersion: number;
  exportedAt: Date | string;
  appVersion: string;
  data: BackupData;
}

/** Tạo và kiểm phong bì (ném `ZodError` nếu sai). `exportedAt` luôn là ISO UTC. */
export function createBackupEnvelope(input: CreateBackupInput): BackupEnvelope {
  const exportedAt =
    input.exportedAt instanceof Date ? input.exportedAt.toISOString() : input.exportedAt;
  return backupEnvelopeSchema.parse({
    format: BACKUP_FORMAT,
    schemaVersion: input.schemaVersion,
    exportedAt,
    appVersion: input.appVersion,
    data: input.data,
  });
}

/** JSON có định dạng (người dùng mở được); không sắp lại khóa trong `data`. */
export function serializeBackup(envelope: BackupEnvelope): string {
  return JSON.stringify(envelope, null, 2);
}
