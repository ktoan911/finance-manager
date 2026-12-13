import { and, eq, inArray, ne } from "drizzle-orm";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import type { Executor } from "./executor";

export const remainderKeyOf = (plannedItemId: string) => `remainder:${plannedItemId}`;
export type MatchRemainderChoice = NonNullable<s.PlannedItemRow["matchRemainderChoice"]>;

export async function findRemainder(ex: Executor, plannedItemId: string) {
  return ex
    .select()
    .from(s.plannedItems)
    .where(eq(s.plannedItems.idempotencyKey, remainderKeyOf(plannedItemId)))
    .get();
}

/** Ngày mới đi cùng một lần khớp mới. Khi sửa giao dịch, giữ các chi tiết đã lưu của phần còn lại. */
export async function keepRemainder(
  ex: Executor,
  plan: s.PlannedItemRow,
  amount: number,
  newMatchDate?: LocalDate,
): Promise<string> {
  const details = {
    date: newMatchDate ?? plan.date,
    direction: plan.direction,
    accountId: plan.accountId,
    categoryId: plan.categoryId,
    label: `${plan.label} · còn lại`,
    note: `Phần còn lại của kế hoạch ${plan.label}`,
    confirmed: plan.confirmed,
  };
  const [row] = await ex
    .insert(s.plannedItems)
    .values({ ...details, amount, idempotencyKey: remainderKeyOf(plan.id) })
    .onConflictDoUpdate({
      target: s.plannedItems.idempotencyKey,
      set: { ...(newMatchDate ? details : {}), amount, status: "planned" },
      // Một phần dư có thể đã được thanh toán bằng giao dịch riêng.
      setWhere: ne(s.plannedItems.status, "matched"),
    })
    .returning({ id: s.plannedItems.id });
  return row?.id ?? (await findRemainder(ex, plan.id))!.id;
}

/** Hủy phần còn lại đang ở trong dự báo, giữ khóa để dùng lại khi khớp lần sau. */
export async function cancelRemainderOf(ex: Executor, plannedItemId: string): Promise<void> {
  await ex
    .update(s.plannedItems)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(s.plannedItems.idempotencyKey, remainderKeyOf(plannedItemId)),
        eq(s.plannedItems.status, "planned"),
      ),
    );
}

/** Bỏ liên kết với giao dịch bị xóa và trả khoản gốc về dự báo trong cùng transaction. */
export async function unlinkPlansForTransactions(ex: Executor, transactionIds: string[]) {
  const plans = await ex
    .update(s.plannedItems)
    .set({ status: "planned", matchedTransactionId: null, matchRemainderChoice: null })
    .where(inArray(s.plannedItems.matchedTransactionId, transactionIds))
    .returning({ id: s.plannedItems.id });
  for (const plan of plans) await cancelRemainderOf(ex, plan.id);
}

/** D20a: tính lại chênh lệch sau khi sửa số tiền của giao dịch đã khớp. */
export async function recalculateRemainder(
  ex: Executor,
  transactionId: string,
  previousAmount: number,
  amount: number,
): Promise<void> {
  const plan = await ex
    .select()
    .from(s.plannedItems)
    .where(eq(s.plannedItems.matchedTransactionId, transactionId))
    .get();
  if (!plan) return;

  const shortfall = plan.amount - Math.abs(amount);
  let choice = plan.matchRemainderChoice;
  if (choice === null) {
    // Khớp trước D20a: phần dư còn hiệu lực thể hiện keep. Khớp thiếu tiền không có
    // phần dư thể hiện close. Với lần khớp đủ tiền, chỉ chọn keep khi phát sinh chênh lệch.
    const remainder = await findRemainder(ex, plan.id);
    if (remainder && remainder.status !== "cancelled") choice = "keep";
    else if (plan.amount > Math.abs(previousAmount)) choice = "close";
    else if (shortfall > 0) choice = "keep";
    if (choice !== null) {
      await ex
        .update(s.plannedItems)
        .set({ matchRemainderChoice: choice })
        .where(eq(s.plannedItems.id, plan.id));
    }
  }
  if (shortfall > 0 && choice === "keep") {
    await keepRemainder(ex, plan, shortfall);
  } else {
    await cancelRemainderOf(ex, plan.id);
  }
}
