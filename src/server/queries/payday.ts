import "server-only";
/** D39: dữ liệu trang Nhận lương và thẻ nhắc ở Trang chủ. */
import type { PaydayVM } from "@/contracts/payday";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildPaydayVM, paydayStatus } from "@/server/repo/payday";
import { buildSavingsPoolVM } from "@/server/repo/savings-pool";

export async function getPayday(): Promise<PaydayVM> {
  await requireOwner();
  const db = await getDb();
  const today = getToday();
  const pool = await buildSavingsPoolVM(db, today);
  return buildPaydayVM(db, today, pool.available);
}

export async function getPaydayStatus() {
  await requireOwner();
  return paydayStatus(await getDb(), getToday());
}
