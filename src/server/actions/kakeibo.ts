"use server";

import { ok, type Result } from "@/contracts";
import {
  saveReflectionInputSchema,
  type KakeiboReflectionVM,
  type SaveReflectionInput,
} from "@/contracts/wave2";
import { getDb } from "@/db/client";
import type { LocalDate } from "@/domain/dates";
import { revalidateFinancialPages } from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo";
import * as kakeiboRepo from "@/server/repo/kakeibo";

/**
 * "Lưu nháp" / "Lưu ghi chú" Kakeibo cho kỳ đã tạo (kể cả kỳ đã chốt). Không tạo phân bổ.
 * `expectedUpdatedAt` khác bản hiện có → CONFLICT.
 */
export async function saveReflection(
  input: SaveReflectionInput,
): Promise<Result<KakeiboReflectionVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(saveReflectionInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const vm = await withWriteTransaction(await getDb(), async (tx) => {
      const { period } = await kakeiboRepo.saveReflection(tx, parsed.data);
      return kakeiboRepo.reflectionVM(tx, period.start as LocalDate, today);
    });
    revalidateFinancialPages();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}
