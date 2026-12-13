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
import { cancelRemainderOf, matchWithRemainder } from "@/server/repo/matching";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { getToday } from "@/server/clock";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { plannedRepo, withWriteTransaction, type Executor } from "@/server/repo";
import { plannedItemResult } from "@/server/repo/views";

/** Kết quả dựng TRONG transaction ghi (BE-7): khoản kế hoạch + tài khoản/danh mục. */
async function result(ex: Executor, id: string): Promise<PlannedItemResult> {
  const [plannedRows, accounts, categories] = await Promise.all([
    ex.select().from(s.plannedItems).where(eq(s.plannedItems.id, id)),
    ex.select().from(s.accounts),
    ex.select().from(s.categories),
  ]);
  return {
    plannedItem: plannedItemResult(
      {
        plannedRows,
        accountById: new Map(accounts.map((a) => [a.id, a])),
        categoryById: new Map(categories.map((c) => [c.id, c])),
      },
      id,
      getToday(),
    ),
  };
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
    const res = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      const r = await plannedRepo.createPlannedItem(tx, {
        date: d.date,
        direction: d.direction,
        amount: d.amount,
        accountId: d.accountId,
        categoryId: d.categoryId ?? null,
        label: d.label,
        note: d.note ?? null,
        confirmed: d.confirmed,
        idempotencyKey: d.idempotencyKey,
      });
      return { ...r, result: await result(tx, r.data.id) };
    });
    revalidateFinancialPages();
    return ok(res.result, {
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
    const row = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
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
      const updated = await plannedRepo.updatePlannedItem(tx, d.id, {
        date: d.date ?? (current.date as LocalDate),
        direction,
        amount: d.amount ?? current.amount,
        accountId: d.accountId ?? current.accountId,
        categoryId: d.categoryId === undefined ? current.categoryId : d.categoryId,
        label: d.label ?? current.label,
        note: d.note === undefined ? current.note : d.note,
        confirmed: direction === "in" ? (d.confirmed ?? current.confirmed) : false,
      });
      return { updated, result: await result(tx, updated.id) };
    });
    revalidateFinancialPages();
    return ok(row.result, {
      warnings: overdueWarning(row.updated.date as LocalDate, getToday()),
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
    const out = await withWriteTransaction(await getDb(), async (tx) => {
      await plannedRepo.setPlannedStatus(tx, parsed.data.id, "cancelled");
      return result(tx, parsed.data.id);
    });
    revalidateFinancialPages();
    return ok(out);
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
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      // D20: kiểm hướng/tài khoản, số tiền; thiếu tiền bắt buộc chọn giữ hoặc đóng phần còn lại.
      await matchWithRemainder(
        tx,
        d.plannedItemId,
        d.transactionId,
        { remainder: d.remainder, remainderDate: d.remainderDate },
        plannedRepo.matchPlannedItem,
      );
      return result(tx, d.plannedItemId);
    });
    revalidateFinancialPages();
    return ok(out);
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
    const out = await withWriteTransaction(await getDb(), async (tx) => {
      const current = await plannedRepo.getPlannedItem(tx, parsed.data.plannedItemId);
      if (current.status !== "matched") {
        throw new AppError("CONFLICT", "Khoản kế hoạch chưa được khớp");
      }
      await plannedRepo.setPlannedStatus(tx, current.id, "planned");
      await cancelRemainderOf(tx, current.id);
      return result(tx, current.id);
    });
    revalidateFinancialPages();
    return ok(out);
  } catch (error) {
    return toErr(error);
  }
}
