import "server-only";
/** STUB (frontend Đợt 3): chi hộ, chia tiền, hoàn tiền từ fixture. Backend thay bằng repo thật. */
import type { CostShareVM, PeopleBalancesVM, RefundStatusVM } from "@/contracts/wave3";
import { buildCostShare, buildPeopleBalances, buildRefundStatus } from "@/fixtures/ui-wave3";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";

export async function getPeopleBalances(): Promise<PeopleBalancesVM> {
  await requireOwner();
  return buildPeopleBalances(getToday());
}

/** Chia tiền/chi hộ của giao dịch; `null` khi giao dịch chưa có. */
export async function getCostShare(params: { transactionId: string }): Promise<CostShareVM | null> {
  await requireOwner();
  return buildCostShare(params.transactionId, getToday());
}

export async function getRefundStatus(params: { transactionId: string }): Promise<RefundStatusVM> {
  await requireOwner();
  return buildRefundStatus(params.transactionId, getToday());
}
