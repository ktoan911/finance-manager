import "server-only";
/** STUB (frontend Đợt 3): hồ sơ nhập từ fixture. Backend thay bằng bảng `import_profiles`. */
import type { ImportProfileVM } from "@/contracts/wave3";
import { buildImportProfiles } from "@/fixtures/ui-wave3";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";

export async function getImportProfiles(params: { accountId: string }): Promise<ImportProfileVM[]> {
  await requireOwner();
  return buildImportProfiles(params.accountId, getToday());
}
