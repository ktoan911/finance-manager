import "server-only";
import type { FormOptionsVM } from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { formOptions, loadDataSet } from "@/server/repo/views";

/** Lựa chọn cho form thêm nhanh/bộ lọc: tài khoản, danh mục, quỹ (kèm cờ archived). */
export async function getFormOptions(): Promise<FormOptionsVM> {
  await requireOwner();
  const ds = await loadDataSet(await getDb());
  return formOptions(ds);
}
