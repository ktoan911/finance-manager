import "server-only";
import { z } from "zod";
import { AppError, zodFieldErrors } from "@/contracts";
import type { ImportProfileVM } from "@/contracts/wave3/import";
import { idSchema } from "@/contracts/primitives";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { listProfiles } from "@/server/repo/import";

/** Hồ sơ nhập (mapping đã lưu) của một tài khoản, theo tên. */
export async function getImportProfiles(params: { accountId: string }): Promise<ImportProfileVM[]> {
  await requireOwner();
  const parsed = z.object({ accountId: idSchema }).safeParse(params);
  if (!parsed.success) {
    throw new AppError("VALIDATION", "Dữ liệu chưa hợp lệ", zodFieldErrors(parsed.error));
  }
  return listProfiles(await getDb(), parsed.data.accountId);
}
