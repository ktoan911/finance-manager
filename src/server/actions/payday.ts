"use server";
/** D39: Nhận lương — dồn về Tiết kiệm tự do, lập phương án, AI giải thích, áp dụng. */
import { ok, type Result } from "@/contracts";
import {
  applyPaydayInputSchema,
  paydayAnswersSchema,
  paydaySweepInputSchema,
  type ApplyPaydayInput,
  type ApplyPaydayResult,
  type PaydayAnswers,
  type PaydayExplanation,
  type PaydayPlanVM,
  type PaydaySweepInput,
  type PaydaySweepResult,
} from "@/contracts/payday";
import { getDb } from "@/db/client";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { explainPayday } from "@/server/ai/payday";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { applyPaydayPlan, computePaydayPlan, sweepToSavings } from "@/server/repo/payday";
import { buildSavingsPoolVM } from "@/server/repo/savings-pool";

/** Bước 1: chốt kỳ trước (dư về tiết kiệm) và nhả hết tiền đang giữ trong quỹ mục tiêu. */
export async function paydaySweep(input: PaydaySweepInput): Promise<Result<PaydaySweepResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(paydaySweepInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const today = getToday();
    const before = (await buildSavingsPoolVM(db, today)).available;
    const out = await withMoneyWriteTransaction(db, parsed.data, (tx) =>
      sweepToSavings(tx, today, parsed.data),
    );
    const after = (await buildSavingsPoolVM(db, today)).available;
    revalidateFinancialPages();
    return ok({ ...out, poolBefore: before, poolAfter: after });
  } catch (error) {
    return toErr(error);
  }
}

/** Bước 2 → 3: tính phương án theo câu trả lời (chỉ đọc). */
export async function planPayday(answers: PaydayAnswers): Promise<Result<PaydayPlanVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(paydayAnswersSchema, answers);
  if (!parsed.ok) return parsed;
  try {
    const { vm } = await computePaydayPlan(await getDb(), getToday(), parsed.data);
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

/** AI giải thích phương án (tính lại trên server, không tin số từ trình duyệt). */
export async function explainPaydayPlan(
  answers: PaydayAnswers,
): Promise<Result<PaydayExplanation>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(paydayAnswersSchema, answers);
  if (!parsed.ok) return parsed;
  try {
    const { vm, data } = await computePaydayPlan(await getDb(), getToday(), parsed.data);
    return ok(await explainPayday(vm, data.currency));
  } catch (error) {
    return toErr(error);
  }
}

/** Áp dụng: hạn mức cơ bản + nạp quỹ; phần còn lại nằm ở Tiết kiệm tự do. */
export async function applyPayday(input: ApplyPaydayInput): Promise<Result<ApplyPaydayResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(applyPaydayInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const today = getToday();
    const d = parsed.data;
    const out = await withMoneyWriteTransaction(db, d, (tx) =>
      applyPaydayPlan(tx, today, d.answers, d.edits, d.idempotencyKey),
    );
    const poolAfter = (await buildSavingsPoolVM(db, today)).available;
    revalidateFinancialPages();
    return ok({ ...out, poolAfter });
  } catch (error) {
    return toErr(error);
  }
}
