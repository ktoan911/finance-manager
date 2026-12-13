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
  type Warning,
} from "@/contracts";
import { getDb } from "@/db/client";
import type { LocalDate } from "@/domain/dates";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages } from "@/server/action-support";
import { getToday } from "@/server/clock";
import { plannedRepo, withWriteTransaction } from "@/server/repo";
import { loadDataSet, plannedItemResult } from "@/server/repo/views";

async function result(id: string): Promise<PlannedItemResult> {
  const ds = await loadDataSet(await getDb());
  return { plannedItem: plannedItemResult(ds, id, getToday()) };
}

const overdueWarning = (date: LocalDate, today: LocalDate): Warning[] =>
  date < today
    ? [
        {
          code: "PLANNED_ITEM_OVERDUE",
          message: "Khoản kế hoạch có ngày đã qua (sẽ tính là quá hạn)",
        },
      ]
    : [];

export async function createPlannedItem(
  input: CreatePlannedItemInput,
): Promise<Result<PlannedItemResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createPlannedItemInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const res = await withWriteTransaction(await getDb(), (tx) =>
      plannedRepo.createPlannedItem(tx, {
        date: d.date,
        direction: d.direction,
        amount: d.amount,
        accountId: d.accountId,
        categoryId: d.categoryId ?? null,
        label: d.label,
        note: d.note ?? null,
        confirmed: d.confirmed,
        idempotencyKey: d.idempotencyKey,
      }),
    );
    revalidateFinancialPages();
    return ok(await result(res.data.id), {
      replayed: res.replayed,
      warnings: res.replayed ? [] : overdueWarning(d.date, getToday()),
    });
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
    const d = parsed.data;
    const row = await withWriteTransaction(await getDb(), async (tx) => {
      const current = await plannedRepo.getPlannedItem(tx, d.id);
      if (d.expectedUpdatedAt !== undefined && current.updatedAt !== d.expectedUpdatedAt) {
        throw new AppError("CONFLICT", "Khoản kế hoạch đã được sửa ở nơi khác. Hãy tải lại.");
      }
      const direction = d.direction ?? current.direction;
      // FND-4: gộp với bản ghi hiện tại rồi kiểm lại; khoản chi không có "đã xác nhận".
      if (direction === "out" && d.confirmed === true) {
        throw new AppError("VALIDATION", "Dữ liệu chưa hợp lệ", {
          confirmed: ["Chỉ khoản thu mới cần xác nhận"],
        });
      }
      return plannedRepo.updatePlannedItem(tx, d.id, {
        date: d.date ?? (current.date as LocalDate),
        direction,
        amount: d.amount ?? current.amount,
        accountId: d.accountId ?? current.accountId,
        categoryId: d.categoryId === undefined ? current.categoryId : d.categoryId,
        label: d.label ?? current.label,
        note: d.note === undefined ? current.note : d.note,
        confirmed: direction === "in" ? (d.confirmed ?? current.confirmed) : false,
      });
    });
    revalidateFinancialPages();
    return ok(await result(row.id), {
      warnings: overdueWarning(row.date as LocalDate, getToday()),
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
    await withWriteTransaction(await getDb(), (tx) =>
      plannedRepo.setPlannedStatus(tx, parsed.data.id, "cancelled"),
    );
    revalidateFinancialPages();
    return ok(await result(parsed.data.id));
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
    const d = parsed.data;
    await withWriteTransaction(await getDb(), (tx) =>
      plannedRepo.matchPlannedItem(tx, d.plannedItemId, d.transactionId),
    );
    revalidateFinancialPages();
    return ok(await result(d.plannedItemId));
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
    await withWriteTransaction(await getDb(), async (tx) => {
      const current = await plannedRepo.getPlannedItem(tx, parsed.data.plannedItemId);
      if (current.status !== "matched") {
        throw new AppError("CONFLICT", "Khoản kế hoạch chưa được khớp");
      }
      return plannedRepo.setPlannedStatus(tx, current.id, "planned");
    });
    revalidateFinancialPages();
    return ok(await result(parsed.data.plannedItemId));
  } catch (error) {
    return toErr(error);
  }
}
