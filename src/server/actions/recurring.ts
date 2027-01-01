"use server";

import { ok, type Result } from "@/contracts";
import {
  changeRecurringAmountInputSchema,
  createRecurringRuleInputSchema,
  recordOccurrenceInputSchema,
  setRecurringAutoRecordInputSchema,
  type ChangeRecurringAmountInput,
  type RecordOccurrenceInput,
  type SetRecurringAutoRecordInput,
  endRecurringRuleInputSchema,
  modifyOccurrenceInputSchema,
  occurrenceRefInputSchema,
  pauseRecurringRuleInputSchema,
  resumeRecurringRuleInputSchema,
  updateRecurringSeriesInputSchema,
  type CreateRecurringRuleInput,
  type EndRecurringRuleInput,
  type ModifyOccurrenceInput,
  type OccurrenceRefInput,
  type PauseRecurringRuleInput,
  type RecurringRuleResult,
  type ResumeRecurringRuleInput,
  type UpdateRecurringSeriesInput,
} from "@/contracts/wave2";
import { getDb } from "@/db/client";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { getToday } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo";
import { loadRule, type LoadedRule } from "@/server/repo/recurring";
import {
  createRule,
  endRuleOp,
  modifyOccurrenceOp,
  pauseRuleOp,
  restoreOccurrenceOp,
  resumeRuleOp,
  skipOccurrenceOp,
  splitSeriesOp,
} from "@/server/repo/recurring-ops";
import { buildRuleVM } from "@/server/repo/recurring-views";
import { recordOccurrence, runAutoRecord, setRuleAutoRecord } from "@/server/repo/recurring-auto";
import { changeRuleAmount } from "@/server/repo/recurring-ops";

async function ruleResult(ruleId: string, generatedCount: number): Promise<RecurringRuleResult> {
  const db = await getDb();
  return { rule: await buildRuleVM(db, await loadRule(db, ruleId), getToday()), generatedCount };
}

async function done(loaded: LoadedRule): Promise<Result<RecurringRuleResult>> {
  revalidateFinancialPages();
  return ok(await ruleResult(loaded.row.id, 0));
}

/** Tạo lịch (hóa đơn / lương thực nhận) và sinh kế hoạch trong tầm dự báo. Idempotent. */
export async function createRecurringRule(
  input: CreateRecurringRuleInput,
): Promise<Result<RecurringRuleResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createRecurringRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const res = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      createRule(tx, parsed.data, today),
    );
    // D67: lần đến hạn hôm nay ghi ngay, không đợi 8:00 sáng mai.
    await runAutoRecord(await getDb(), today, { ruleIds: [res.ruleId] });
    revalidateFinancialPages();
    return ok(await ruleResult(res.ruleId, res.generated), { replayed: res.replayed });
  } catch (error) {
    return toErr(error);
  }
}

/** "Sửa cả chuỗi": tách chuỗi tại mốc; cần `previewToken` của `previewSeriesChange`. */
export async function updateRecurringSeries(
  input: UpdateRecurringSeriesInput,
): Promise<Result<RecurringRuleResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateRecurringSeriesInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const res = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      splitSeriesOp(tx, parsed.data, today),
    );
    revalidateFinancialPages();
    return ok(await ruleResult(res.ruleId, res.generated), { replayed: res.replayed });
  } catch (error) {
    return toErr(error);
  }
}

/** "Sửa lần này". */
export async function modifyOccurrence(
  input: ModifyOccurrenceInput,
): Promise<Result<RecurringRuleResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(modifyOccurrenceInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    return done(
      await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
        modifyOccurrenceOp(tx, parsed.data, today),
      ),
    );
  } catch (error) {
    return toErr(error);
  }
}

/** "Bỏ qua lần này" (để lại dấu vết "Đã bỏ qua", khoản kế hoạch bị hủy). */
export async function skipOccurrence(
  input: OccurrenceRefInput,
): Promise<Result<RecurringRuleResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(occurrenceRefInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    return done(
      await withWriteTransaction(await getDb(), (tx) => skipOccurrenceOp(tx, parsed.data, today)),
    );
  } catch (error) {
    return toErr(error);
  }
}

/** "Dùng lại lịch gốc": xóa ngoại lệ của một lần. */
export async function restoreOccurrence(
  input: OccurrenceRefInput,
): Promise<Result<RecurringRuleResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(occurrenceRefInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    return done(
      await withWriteTransaction(await getDb(), (tx) =>
        restoreOccurrenceOp(tx, parsed.data, today),
      ),
    );
  } catch (error) {
    return toErr(error);
  }
}

export async function pauseRecurringRule(
  input: PauseRecurringRuleInput,
): Promise<Result<RecurringRuleResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(pauseRecurringRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const d = parsed.data;
    return done(
      await withWriteTransaction(await getDb(), (tx) => pauseRuleOp(tx, d.ruleId, d.from, today)),
    );
  } catch (error) {
    return toErr(error);
  }
}

export async function resumeRecurringRule(
  input: ResumeRecurringRuleInput,
): Promise<Result<RecurringRuleResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(resumeRecurringRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const d = parsed.data;
    return done(
      await withWriteTransaction(await getDb(), (tx) => resumeRuleOp(tx, d.ruleId, d.from, today)),
    );
  } catch (error) {
    return toErr(error);
  }
}

/** "Kết thúc lịch" ở `endDate` (bao gồm); khoản chưa khớp sau đó bị hủy. */
export async function endRecurringRule(
  input: EndRecurringRuleInput,
): Promise<Result<RecurringRuleResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(endRecurringRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    return done(
      await withWriteTransaction(await getDb(), (tx) => endRuleOp(tx, parsed.data, today)),
    );
  } catch (error) {
    return toErr(error);
  }
}

/** D54: bật/tắt tự ghi giao dịch khi khoản chi định kỳ đến hạn (cron 8:00 sáng). */
export async function setRecurringAutoRecord(
  input: SetRecurringAutoRecordInput,
): Promise<Result<RecurringRuleResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(setRecurringAutoRecordInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const d = parsed.data;
    await withWriteTransaction(await getDb(), (tx) => setRuleAutoRecord(tx, d.ruleId, d.on, today));
    if (d.on) await runAutoRecord(await getDb(), today, { ruleIds: [d.ruleId] });
    revalidateFinancialPages();
    return ok(await ruleResult(d.ruleId, 0));
  } catch (error) {
    return toErr(error);
  }
}

/**
 * D67: ghi các khoản định kỳ đã đến hạn lúc mở app, phòng khi cron sáng chưa chạy. Không có gì mới
 * thì chỉ đọc.
 */
export async function syncDueRecurring(): Promise<
  Result<{ recorded: { name: string; amount: number }[]; failed: { name: string }[] }>
> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  try {
    const res = await runAutoRecord(await getDb(), getToday());
    if (res.recorded.length + res.adopted.length > 0) revalidateFinancialPages();
    return ok({
      recorded: res.recorded.map((r) => ({ name: r.name, amount: r.amount })),
      failed: res.failed.map((f) => ({ name: f.name })),
    });
  } catch (error) {
    return toErr(error);
  }
}

/** D54: "Đã trả" một lần đến hạn: ghi giao dịch chi (số thực trả) và khớp kế hoạch. */
export async function recordRecurringOccurrence(
  input: RecordOccurrenceInput,
): Promise<Result<{ transactionId: string; amount: number }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(recordOccurrenceInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const res = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      recordOccurrence(tx, parsed.data, today),
    );
    if (!res.replayed) revalidateFinancialPages();
    return ok({ transactionId: res.transactionId, amount: res.amount }, { replayed: res.replayed });
  } catch (error) {
    return toErr(error);
  }
}

/** D54: đổi số tiền lịch từ lần đến hạn kế tiếp (ví dụ サブスク tăng giá); lần đã qua giữ nguyên. */
export async function changeRecurringAmount(
  input: ChangeRecurringAmountInput,
): Promise<Result<RecurringRuleResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(changeRecurringAmountInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const res = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      changeRuleAmount(tx, parsed.data, today),
    );
    revalidateFinancialPages();
    return ok(await ruleResult(res.ruleId, res.generated), { replayed: res.replayed });
  } catch (error) {
    return toErr(error);
  }
}
