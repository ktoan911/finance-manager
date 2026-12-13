"use server";
/**
 * STUB frontend Đợt 2. `simulatePurchase` không ghi gì: chạy domain thuần trên fixture.
 * `savePlannedPurchase` kiểm Zod rồi trả `NOT_IMPLEMENTED` (backend thay khi tích hợp).
 */
import {
  err,
  ok,
  type PlannedItemResult,
  type Result,
} from "@/contracts";
import {
  savePlannedPurchaseInputSchema,
  simulatePurchaseInputSchema,
  type PurchaseSimulationVM,
  type SavePlannedPurchaseInput,
  type SimulatePurchaseInput,
} from "@/contracts/wave2";
import { buildFixture } from "@/fixtures";
import { fixturePurchaseSimulation } from "@/fixtures/ui-wave2";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";

export async function simulatePurchase(
  input: SimulatePurchaseInput,
): Promise<Result<PurchaseSimulationVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(simulatePurchaseInputSchema, input);
  if (!parsed.ok) return parsed;
  const today = getToday();
  if (parsed.data.date < today) {
    return err("VALIDATION", "Dữ liệu chưa hợp lệ", {
      date: ["Chọn ngày mua từ hôm nay trở đi."],
    });
  }
  try {
    return ok(fixturePurchaseSimulation(buildFixture(today), parsed.data));
  } catch (error) {
    return toErr(error);
  }
}

export async function savePlannedPurchase(
  input: SavePlannedPurchaseInput,
): Promise<Result<PlannedItemResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(savePlannedPurchaseInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", "Máy chủ chưa hỗ trợ thao tác này. Dữ liệu đang nhập vẫn còn.");
}
