import "server-only";
/** D46: kiểm tra toàn vẹn dữ liệu (chỉ đọc) cho Cài đặt → Dữ liệu. */
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import type { DataIntegrityReport } from "@/contracts/integrity";
import { checkDataIntegrity } from "@/server/repo/references";

export async function getDataIntegrity(): Promise<DataIntegrityReport> {
  await requireOwner();
  return checkDataIntegrity(await getDb());
}
