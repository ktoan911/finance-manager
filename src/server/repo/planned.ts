/** Kế hoạch tiền vào/ra (D7): tạo idempotent, sửa, hủy, khớp với giao dịch thật. */
import { and, asc, eq, gte, inArray, isNull, lt, type SQL } from "drizzle-orm";
import * as s from "@/db/schema";
import type { PlannedDirection, PlannedStatus } from "@/contracts/enums";
import { isLocalDate, type DateRange, type LocalDate } from "@/domain/dates";
import { DomainError, FieldErrorCollector } from "@/domain/errors";
import { isYen } from "@/domain/money";
import type { Executor } from "./executor";
import { isUniqueViolation } from "./executor";
import { cancelRemainderOf, type MatchRemainderChoice } from "./matching-remainder";

export interface PlannedInput {
  date: LocalDate;
  direction: PlannedDirection;
  amount: number;
  accountId: string;
  categoryId?: string | null;
  label: string;
  note?: string | null;
  confirmed?: boolean;
  idempotencyKey?: string | null;
}

async function validate(
  ex: Executor,
  input: Omit<PlannedInput, "idempotencyKey">,
  /** Tham chiếu đã có từ trước (khi sửa) vẫn được dùng dù đã lưu trữ. */
  allowArchivedIds: ReadonlySet<string> = new Set(),
) {
  const errors = new FieldErrorCollector();
  if (!isLocalDate(input.date)) errors.add("date", "Ngày không hợp lệ");
  if (!isYen(input.amount) || input.amount <= 0) errors.add("amount", "Số tiền phải lớn hơn 0");
  if (input.label.trim().length === 0) errors.add("label", "Không được để trống");
  if (input.direction === "out" && input.confirmed)
    errors.add("confirmed", "Chỉ khoản thu mới cần xác nhận");
  const acc = await ex.select().from(s.accounts).where(eq(s.accounts.id, input.accountId)).get();
  if (!acc) errors.add("accountId", "Tài khoản không tồn tại");
  else if (acc.archivedAt !== null && !allowArchivedIds.has(acc.id))
    errors.addArchived("accountId", "Tài khoản đã lưu trữ");
  if (input.categoryId) {
    const cat = await ex
      .select()
      .from(s.categories)
      .where(eq(s.categories.id, input.categoryId))
      .get();
    if (!cat) errors.add("categoryId", "Danh mục không tồn tại");
    else if (cat.archivedAt !== null && !allowArchivedIds.has(cat.id))
      errors.addArchived("categoryId", "Danh mục đã lưu trữ");
  }
  errors.throwIfAny("Khoản kế hoạch chưa hợp lệ");
}

export async function getPlannedItem(ex: Executor, id: string): Promise<s.PlannedItemRow> {
  const row = await ex.select().from(s.plannedItems).where(eq(s.plannedItems.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy khoản kế hoạch");
  return row;
}

export async function createPlannedItem(
  ex: Executor,
  input: PlannedInput,
): Promise<{ data: s.PlannedItemRow; replayed: boolean }> {
  // Tra khóa trước (BE-6); khóa dùng cho khoản khác → CONFLICT (BE-5).
  if (input.idempotencyKey) {
    const original = await ex
      .select()
      .from(s.plannedItems)
      .where(eq(s.plannedItems.idempotencyKey, input.idempotencyKey))
      .get();
    if (original) {
      if (
        original.direction !== input.direction ||
        original.amount !== input.amount ||
        original.accountId !== input.accountId
      )
        throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
      return { data: original, replayed: true };
    }
  }
  await validate(ex, input);
  const inserted = await ex
    .insert(s.plannedItems)
    .values({
      date: input.date,
      direction: input.direction,
      amount: input.amount,
      accountId: input.accountId,
      categoryId: input.categoryId ?? null,
      label: input.label.trim(),
      note: input.note ?? null,
      confirmed: input.direction === "in" ? (input.confirmed ?? false) : false,
      idempotencyKey: input.idempotencyKey ?? null,
    })
    .onConflictDoNothing({ target: s.plannedItems.idempotencyKey })
    .returning();
  if (inserted[0]) return { data: inserted[0], replayed: false };
  const original = await ex
    .select()
    .from(s.plannedItems)
    .where(eq(s.plannedItems.idempotencyKey, input.idempotencyKey!))
    .get();
  if (!original) throw new Error("Xung đột idempotency nhưng không tìm thấy bản gốc");
  return { data: original, replayed: true };
}

export async function updatePlannedItem(
  ex: Executor,
  id: string,
  input: Omit<PlannedInput, "idempotencyKey">,
): Promise<s.PlannedItemRow> {
  const current = await getPlannedItem(ex, id);
  if (current.status !== "planned")
    throw new DomainError("CONFLICT", "Chỉ sửa được khoản kế hoạch chưa khớp và chưa hủy");
  await validate(
    ex,
    input,
    new Set([current.accountId, ...(current.categoryId ? [current.categoryId] : [])]),
  );
  const [row] = await ex
    .update(s.plannedItems)
    .set({
      date: input.date,
      direction: input.direction,
      amount: input.amount,
      accountId: input.accountId,
      categoryId: input.categoryId ?? null,
      label: input.label.trim(),
      note: input.note ?? null,
      confirmed: input.direction === "in" ? (input.confirmed ?? false) : false,
    })
    .where(eq(s.plannedItems.id, id))
    .returning();
  return row!;
}

export async function setPlannedStatus(
  ex: Executor,
  id: string,
  status: Exclude<PlannedStatus, "matched">,
): Promise<s.PlannedItemRow> {
  const current = await getPlannedItem(ex, id);
  const [row] = await ex
    .update(s.plannedItems)
    .set({ status, matchedTransactionId: null, matchRemainderChoice: null })
    .where(eq(s.plannedItems.id, id))
    .returning();
  if (status === "cancelled" && current.status === "matched") await cancelRemainderOf(ex, id);
  return row!;
}

/** Khớp kế hoạch với giao dịch thật: khoản kế hoạch bị loại khỏi dự báo (D7). */
export async function matchPlannedItem(
  ex: Executor,
  id: string,
  transactionId: string,
  choice?: MatchRemainderChoice,
): Promise<s.PlannedItemRow> {
  const item = await getPlannedItem(ex, id);
  if (item.status === "matched" && item.matchedTransactionId === transactionId) return item;
  if (item.status === "cancelled") throw new DomainError("CONFLICT", "Khoản kế hoạch đã hủy");
  const tx = await ex
    .select()
    .from(s.transactions)
    .where(and(eq(s.transactions.id, transactionId), isNull(s.transactions.deletedAt)))
    .get();
  if (!tx) throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch");
  try {
    const [row] = await ex
      .update(s.plannedItems)
      .set({
        status: "matched",
        matchedTransactionId: transactionId,
        matchRemainderChoice: choice ?? null,
      })
      .where(eq(s.plannedItems.id, id))
      .returning();
    return row!;
  } catch (error) {
    if (isUniqueViolation(error))
      throw new DomainError("CONFLICT", "Giao dịch này đã được khớp với một khoản kế hoạch khác");
    throw error;
  }
}

export async function listPlannedItems(
  ex: Executor,
  filter: { range?: Partial<DateRange>; statuses?: readonly PlannedStatus[] } = {},
): Promise<s.PlannedItemRow[]> {
  const conds: SQL[] = [];
  if (filter.range?.start) conds.push(gte(s.plannedItems.date, filter.range.start));
  if (filter.range?.endExclusive) conds.push(lt(s.plannedItems.date, filter.range.endExclusive));
  if (filter.statuses?.length) conds.push(inArray(s.plannedItems.status, [...filter.statuses]));
  return ex
    .select()
    .from(s.plannedItems)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(s.plannedItems.date), asc(s.plannedItems.createdAt));
}
