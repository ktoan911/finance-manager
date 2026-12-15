import "server-only";
/** D33: đọc Tổng tiết kiệm và sổ gửi. Query không ghi DB; mọi số tính khi đọc. */
import type { SavingsPoolVM } from "@/contracts/savings-pool";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildSavingsPoolVM } from "@/server/repo/savings-pool";

/** Trang Tiết kiệm → Tổng & sổ gửi: Tổng đang có, cách tính, sổ đang gửi/đã rút, điều chỉnh. */
export async function getSavingsPool(): Promise<SavingsPoolVM> {
  await requireOwner();
  return buildSavingsPoolVM(await getDb(), getToday());
}
