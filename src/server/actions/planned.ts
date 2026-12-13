"use server";

import {
  AppError,
  cancelPlannedItemInputSchema,
  createPlannedItemInputSchema,
  matchPlannedItemInputSchema,
  ok,
  unmatchPlannedItemInputSchema,
  updatePlannedItemInputSchema,
  type CancelPlannedItemInput,
  type CreatePlannedItemInput,
  type MatchPlannedItemInput,
  type PlannedItemResult,
  type Result,
  type UnmatchPlannedItemInput,
  type UpdatePlannedItemInput,
} from "@/contracts";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { fixturePlannedRef, type Fixture } from "@/fixtures";
import { parseInput, toErr } from "@/server/action-utils";
import { getStubFixture, stubId, stubPlannedItem } from "@/server/stubs";

function stubExisting(fx: Fixture, id: string): PlannedItemResult["plannedItem"] {
  const row = fx.plannedItems.find((p) => p.id === id);
  if (!row) throw new AppError("NOT_FOUND", "Không tìm thấy khoản kế hoạch");
  return {
    ...fixturePlannedRef(fx, row),
    status: row.status,
    matchedTransactionId: row.matchedTransactionId,
  };
}

export async function createPlannedItem(
  input: CreatePlannedItemInput,
): Promise<Result<PlannedItemResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createPlannedItemInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    // TODO(backend): insert planned_items; ON CONFLICT(idempotency_key) → kết quả gốc.
    return ok({ plannedItem: stubPlannedItem(getStubFixture(), parsed.data, stubId("plan")) });
  } catch (error) {
    return toErr(error);
  }
}

/** Chỉ sửa được khoản đang `planned` (matched/cancelled → CONFLICT). */
export async function updatePlannedItem(
  input: UpdatePlannedItemInput,
): Promise<Result<PlannedItemResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updatePlannedItemInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    // TODO(backend): update planned_items.
    const d = parsed.data;
    const current = stubExisting(getStubFixture(), d.id);
    return ok({
      plannedItem: {
        ...current,
        date: d.date ?? current.date,
        direction: d.direction ?? current.direction,
        amount: d.amount ?? current.amount,
        label: d.label ?? current.label,
        confirmed: d.confirmed ?? current.confirmed,
      },
    });
  } catch (error) {
    return toErr(error);
  }
}

export async function cancelPlannedItem(
  input: CancelPlannedItemInput,
): Promise<Result<PlannedItemResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(cancelPlannedItemInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    // TODO(backend): status → cancelled.
    const current = stubExisting(getStubFixture(), parsed.data.id);
    return ok({ plannedItem: { ...current, status: "cancelled", overdue: false } });
  } catch (error) {
    return toErr(error);
  }
}

/** Khớp với giao dịch thật: loại phần dự kiến khỏi dự báo (D7). Giao dịch đã khớp khoản khác → CONFLICT. */
export async function matchPlannedItem(
  input: MatchPlannedItemInput,
): Promise<Result<PlannedItemResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(matchPlannedItemInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    // TODO(backend): status → matched, matched_transaction_id (UNIQUE).
    const fx = getStubFixture();
    const current = stubExisting(fx, parsed.data.plannedItemId);
    if (!fx.transactions.some((t) => t.id === parsed.data.transactionId)) {
      throw new AppError("NOT_FOUND", "Không tìm thấy giao dịch");
    }
    return ok({
      plannedItem: {
        ...current,
        status: "matched",
        matchedTransactionId: parsed.data.transactionId,
        overdue: false,
      },
    });
  } catch (error) {
    return toErr(error);
  }
}

export async function unmatchPlannedItem(
  input: UnmatchPlannedItemInput,
): Promise<Result<PlannedItemResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(unmatchPlannedItemInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    // TODO(backend): status → planned, matched_transaction_id → NULL.
    const current = stubExisting(getStubFixture(), parsed.data.plannedItemId);
    return ok({ plannedItem: { ...current, status: "planned", matchedTransactionId: null } });
  } catch (error) {
    return toErr(error);
  }
}
