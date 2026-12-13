import "server-only";
import type { FormOptionsVM } from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { formOptions, loadCore } from "@/server/repo/views";

/** Lựa chọn cho form thêm nhanh/bộ lọc: tài khoản, danh mục, quỹ (kèm cờ archived). */
export async function getFormOptions(): Promise<FormOptionsVM> {
  await requireOwner();
  return formOptions(await loadCore(await getDb(), getToday()));
}
