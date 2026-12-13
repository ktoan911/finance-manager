import "server-only";
import { z } from "zod";
import { AppError } from "@/contracts";
import type { CostShareVM, PeopleBalancesVM, RefundStatusVM } from "@/contracts/wave3/sharing";
import { idSchema } from "@/contracts/primitives";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import {
  computeAllShares,
  costShareVM,
  loadSharingState,
  peopleBalancesVM,
  refundStatusVM,
} from "@/server/repo/sharing";

/** Số còn nợ / đã nhận của từng người trên mọi bộ chia (Σ khớp bất biến hai thước đo). */
export async function getPeopleBalances(): Promise<PeopleBalancesVM> {
  await requireOwner();
  return peopleBalancesVM(await loadSharingState(await getDb()));
}

const costShareQuery = z.object({ transactionId: idSchema, splitId: idSchema.optional() });

/**
 * Bộ chia của một giao dịch chi. Giao dịch có nhiều dòng được chia thì truyền thêm `splitId`; bỏ trống lấy dòng
 * đầu tiên. Chưa chia → `NOT_FOUND`.
 */
export async function getCostShare(params: {
  transactionId: string;
  splitId?: string;
}): Promise<CostShareVM> {
  await requireOwner();
  const query = costShareQuery.safeParse(params);
  if (!query.success) throw new AppError("VALIDATION", "Mã giao dịch không hợp lệ");
  const state = await loadSharingState(await getDb());
  const comps = computeAllShares(state)
    .filter((c) => c.share.transactionId === query.data.transactionId)
    .filter((c) => !query.data.splitId || c.share.splitId === query.data.splitId)
    .sort((a, b) => a.split.sortOrder - b.split.sortOrder);
  const first = comps[0];
  if (!first) throw new AppError("NOT_FOUND", "Giao dịch này chưa chia tiền");
  return costShareVM(state, first);
}

/** Hoàn tiền đã liên kết với một giao dịch chi (hoặc từ giao dịch hoàn tiền về giao dịch gốc của nó). */
export async function getRefundStatus(params: { transactionId: string }): Promise<RefundStatusVM> {
  await requireOwner();
  const query = z.object({ transactionId: idSchema }).safeParse(params);
  if (!query.success) throw new AppError("VALIDATION", "Mã giao dịch không hợp lệ");
  return refundStatusVM(
    await loadSharingState(await getDb(), [query.data.transactionId]),
    query.data.transactionId,
  );
}
