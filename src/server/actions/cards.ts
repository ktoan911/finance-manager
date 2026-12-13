"use server";

import { ok, type Result } from "@/contracts";
import {
  linkStatementPlannedItemInputSchema,
  overrideStatementDueDateInputSchema,
  setCardScheduleInputSchema,
  setManualPaymentAllocationsInputSchema,
  type CardOverviewVM,
  type LinkStatementPlannedItemInput,
  type OverrideStatementDueDateInput,
  type SetCardScheduleInput,
  type SetManualPaymentAllocationsInput,
} from "@/contracts/wave2";
import { getDb } from "@/db/client";
import type { LocalDate } from "@/domain/dates";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { getToday } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo";
import {
  linkPlannedItem,
  overrideDueDate,
  setManualAllocations,
  setSchedule,
} from "@/server/repo/cards";
import { buildCardOverviewVM } from "@/server/repo/cards-views";

async function overview(cardId: string): Promise<Result<CardOverviewVM>> {
  revalidateFinancialPages();
  return ok(await buildCardOverviewVM(await getDb(), cardId, getToday()));
}

/**
 * "Cài lịch thẻ": thêm/thay phiên bản lịch có hiệu lực từ `effectiveFrom` (UNIQUE(card,
 * effectiveFrom)), rồi đồng bộ kỳ sao kê + kế hoạch trả (D13.3).
 */
export async function setCardSchedule(
  input: SetCardScheduleInput,
): Promise<Result<CardOverviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(setCardScheduleInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    await withWriteTransaction(await getDb(), (tx) => setSchedule(tx, parsed.data, today));
    return overview(parsed.data.cardAccountId);
  } catch (error) {
    return toErr(error);
  }
}

/** Sửa ngày trích của riêng một kỳ (`null` = về ngày theo lịch). */
export async function overrideStatementDueDate(
  input: OverrideStatementDueDateInput,
): Promise<Result<CardOverviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(overrideStatementDueDateInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const d = parsed.data;
    const cardId = await withWriteTransaction(await getDb(), (tx) =>
      overrideDueDate(tx, d.statementId, d.paymentDueDate as LocalDate | null, today),
    );
    return overview(cardId);
  } catch (error) {
    return toErr(error);
  }
}

/** Thay toàn bộ phân bổ tay của một khoản trả thẻ; phần còn lại đi theo FIFO (D13.1). */
export async function setManualPaymentAllocations(
  input: SetManualPaymentAllocationsInput,
): Promise<Result<CardOverviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(setManualPaymentAllocationsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const cardId = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      setManualAllocations(tx, parsed.data, today),
    );
    return overview(cardId);
  } catch (error) {
    return toErr(error);
  }
}

/** Dùng một kế hoạch nhập tay có sẵn làm nguồn nghĩa vụ của kỳ (tránh hai dòng dự báo). */
export async function linkStatementPlannedItem(
  input: LinkStatementPlannedItemInput,
): Promise<Result<CardOverviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(linkStatementPlannedItemInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const d = parsed.data;
    const cardId = await withWriteTransaction(await getDb(), (tx) =>
      linkPlannedItem(tx, d.statementId, d.plannedItemId, today),
    );
    return overview(cardId);
  } catch (error) {
    return toErr(error);
  }
}
