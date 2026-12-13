"use server";

import { AppError, ok, type PlannedItemResult, type Result } from "@/contracts";
import {
  savePlannedPurchaseInputSchema,
  simulatePurchaseInputSchema,
  type PurchaseSimulationVM,
  type SavePlannedPurchaseInput,
  type SimulatePurchaseData,
  type SimulatePurchaseInput,
} from "@/contracts/wave2";
import { getDb } from "@/db/client";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages } from "@/server/action-support";
import { getToday } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo";
import { syncCardStatements } from "@/server/repo/cards";
import {
  findPlannedByKey,
  insertPlannedPurchase,
  loadSimulationData,
  runSimulation,
} from "@/server/repo/simulation";
import { loadCore, plannedItemResult } from "@/server/repo/views";

/** "Nếu mua món này?": mô phỏng trên bản tạm, KHÔNG ghi gì. */
export async function simulatePurchase(
  input: SimulatePurchaseInput,
): Promise<Result<PurchaseSimulationVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(simulatePurchaseInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const today = getToday();
    const run = await runSimulation(
      db,
      await loadSimulationData(db, today, parsed.data.date),
      parsed.data,
      today,
    );
    return ok(run.vm);
  } catch (error) {
    return toErr(error);
  }
}

/**
 * "Lưu khoản mua dự kiến" sau khi người dùng xác nhận đúng bản mô phỏng (`simulationHash`; số liệu
 * đổi → CONFLICT). Tiền mặt: kế hoạch chi ở ngày mua. Thẻ: kế hoạch trên tài khoản thẻ, góp vào
 * nghĩa vụ kỳ sao kê (một dòng trả thẻ ở ngày trích). Ghi giao dịch thật dùng `createTransaction`.
 */
export async function savePlannedPurchase(
  input: SavePlannedPurchaseInput,
): Promise<Result<PlannedItemResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(savePlannedPurchaseInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const d = parsed.data;
    const draft: SimulatePurchaseData = {
      label: d.label,
      amount: d.amount,
      date: d.date,
      categoryId: d.categoryId,
      method: d.method,
    };
    const res = await withWriteTransaction(await getDb(), async (tx) => {
      // BE-7: kết quả dựng TRONG transaction ghi.
      const resultOf = async (id: string) =>
        plannedItemResult(await loadCore(tx, today), id, today);
      const replay = await findPlannedByKey(tx, d.idempotencyKey);
      if (replay) return { replayed: true, plannedItem: await resultOf(replay) };
      const run = await runSimulation(
        tx,
        await loadSimulationData(tx, today, draft.date),
        draft,
        today,
      );
      if (run.vm.simulationHash !== d.simulationHash) {
        throw new AppError("CONFLICT", "Số liệu đã thay đổi. Hãy xem lại mô phỏng trước khi lưu.");
      }
      const saved = await insertPlannedPurchase(tx, {
        ...draft,
        idempotencyKey: d.idempotencyKey,
        note: d.note,
      });
      if (saved.cardId) await syncCardStatements(tx, saved.cardId, today);
      return { replayed: saved.replayed, plannedItem: await resultOf(saved.id) };
    });
    revalidateFinancialPages();
    return ok({ plannedItem: res.plannedItem }, { replayed: res.replayed });
  } catch (error) {
    return toErr(error);
  }
}
