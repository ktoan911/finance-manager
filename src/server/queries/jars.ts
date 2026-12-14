import "server-only";
import { listJarsInputSchema, type JarListVM, type ListJarsInput } from "@/contracts/jars";
import { getDb } from "@/db/client";
import { DomainError } from "@/domain/errors";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import * as jarsRepo from "@/server/repo/jars";

/** D29: các "hũ" của kỳ chứa `periodStart` (mặc định hôm nay) kèm số chuyển đi được. */
export async function getJarList(params: ListJarsInput = {}): Promise<JarListVM> {
  await requireOwner();
  const parsed = listJarsInputSchema.safeParse(params);
  if (!parsed.success) throw new DomainError("VALIDATION", "Kỳ không hợp lệ");
  return jarsRepo.getJarList(await getDb(), parsed.data.periodStart ?? getToday());
}
