"use server";

import {
  MAX_IMPORT_FILE_BYTES,
  abandonImportInputSchema,
  commitImportInputSchema,
  previewImportInputSchema,
  saveImportProfileInputSchema,
  type AbandonImportInput,
  type CommitImportInput,
  type ImportPreviewVM,
  type ImportProfileVM,
  type ImportResultVM,
  type PreviewImportInput,
  type SaveImportProfileInput,
} from "@/contracts/wave3/import";
import { err, ok, type Result, type Warning } from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { getClock } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo";
import * as importRepo from "@/server/repo/import";

const BASE64 = /^[A-Za-z0-9+/\s]*={0,2}\s*$/;

/**
 * Đọc + kiểm + xem trước. Ghi lô `draft` (không ghi giao dịch). Gửi lại cùng tệp/ánh xạ dùng lại lô cũ;
 * tệp đã nhập xong trả `alreadyImportedBatchId`.
 */
export async function previewImport(input: PreviewImportInput): Promise<Result<ImportPreviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(previewImportInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    if (!BASE64.test(d.fileBase64)) {
      return err("VALIDATION", "Không đọc được tệp CSV. Chọn tệp khác hoặc kiểm tra mã hóa.", {
        fileBase64: ["Tệp không đúng định dạng base64"],
      });
    }
    const bytes = new Uint8Array(Buffer.from(d.fileBase64, "base64"));
    if (bytes.byteLength === 0) {
      return err("VALIDATION", "Tệp không có dòng dữ liệu.", {
        file: ["Tệp không có dòng dữ liệu."],
      });
    }
    if (bytes.byteLength > MAX_IMPORT_FILE_BYTES) {
      return err("VALIDATION", `Tệp vượt giới hạn ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB.`, {
        file: [`Tệp vượt giới hạn ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB.`],
      });
    }
    const db = await getDb();
    // Phân tích + quy tắc gợi ý chạy NGOÀI hàng đợi ghi; chỉ bước lưu lô mới giữ transaction ghi (IMP-1).
    const plan = await importRepo.planPreview(db, { input: d, bytes });
    const vm = await withWriteTransaction(db, (tx) => importRepo.persistPreview(tx, plan));
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

/**
 * Xác nhận nhập: cả lô trong một transaction (lỗi giữa chừng ⇒ không ghi gì). Gửi lại cùng khóa trả kết
 * quả cũ (`replayed`), kể cả khi gửi song song.
 */
export async function commitImport(input: CommitImportInput): Promise<Result<ImportResultVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(commitImportInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const now = getClock().now().getTime();
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      importRepo.commitImportWrite(tx, parsed.data, now),
    );
    if (!out.replayed) revalidateFinancialPages();
    const warnings: Warning[] =
      out.flaggedPeriodIds.length > 0
        ? [
            {
              code: "CLOSED_PERIOD_FLAGGED",
              message: "Lần nhập chạm kỳ đã chốt: đã tạo cờ xem lại, số liệu đã chốt giữ nguyên.",
            },
          ]
        : [];
    return ok(out.result, { replayed: out.replayed, warnings });
  } catch (error) {
    return toErr(error);
  }
}

export async function saveImportProfile(
  input: SaveImportProfileInput,
): Promise<Result<ImportProfileVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(saveImportProfileInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const vm = await withWriteTransaction(await getDb(), (tx) =>
      importRepo.saveProfile(tx, parsed.data),
    );
    revalidateFinancialPages();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

/** Bỏ bản nháp. Lô đã xác nhận → CONFLICT. Bỏ lại lô đã bỏ là thành công (idempotent). */
export async function abandonImport(
  input: AbandonImportInput,
): Promise<Result<{ batchId: string; status: "abandoned" }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(abandonImportInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const res = await withWriteTransaction(await getDb(), (tx) =>
      importRepo.abandonImportWrite(tx, parsed.data.batchId),
    );
    return ok(res);
  } catch (error) {
    return toErr(error);
  }
}
