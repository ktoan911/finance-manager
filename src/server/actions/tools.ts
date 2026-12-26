"use server";
/** D38: サブスク, gửi tiền về nhà + tỷ giá, thử thách không chi tiêu. */
import type { RemitPlan } from "@/domain/remittance/advisor";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { err, ok, type Result } from "@/contracts";
import {
  challengeIdInputSchema,
  createChallengeInputSchema,
  dismissSubscriptionInputSchema,
  addSubscriptionToRecurringInputSchema,
  saveReturnPlanInputSchema,
  toggleReturnChecklistInputSchema,
  type SaveReturnPlanInput,
  type ToggleReturnChecklistInput,
  recordRemitDetailsInputSchema,
  recordRemittanceInputSchema,
  readPayslipInputSchema,
  savePayslipInputSchema,
  deletePayslipInputSchema,
  payslipBaselineSchema,
  type ReadPayslipInput,
  type SavePayslipInput,
  type DeletePayslipInput,
  type PayslipBaselineInput,
  type RecordRemitDetailsInput,
  type RecordRemittanceInput,
  type AddSubscriptionToRecurringInput,
  remitSendChoiceSchema,
  sendRemittanceInputSchema,
  updateRemittanceSettingsInputSchema,
  type ChallengeIdInput,
  type CreateChallengeInput,
  type DismissSubscriptionInput,
  type RemitSendChoiceInput,
  type RemitSendEvaluation,
  type SendRemittanceInput,
  type UpdateRemittanceSettingsInput,
} from "@/contracts/tools";
import { getDb } from "@/db/client";
import type { Challenge } from "@/domain/challenges";
import { addDays } from "@/domain/dates";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { backfillFx, refreshFx } from "@/server/fx";
import { buildRemitAdvice } from "@/server/repo/remit-advice";
import { executeRemitSend, recordRemitManual, summarizeRemitSend } from "@/server/repo/remit-send";
import { DomainError } from "@/domain/errors";
import type { PayslipData } from "@/domain/payslip";
import { readPayslipImage } from "@/server/ai/payslip";
import {
  deletePayslipRecord,
  savePayslipRecord,
  writePayslipBaseline,
} from "@/server/repo/payslip";
import { addSubscriptionToRecurring as addSubToRecurring } from "@/server/repo/subscription-recurring";
import { explainRemitSend, explainRemitStrategy } from "@/server/ai/remittance";
import { formatMoney } from "@/domain/money";
import { readSettings } from "@/server/repo/settings";
import { toggleReturnChecklist, writeReturnPlan } from "@/server/repo/return-plan";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import type { PaydayExplanation } from "@/contracts/payday";
import {
  buildRemittanceVM,
  computeBaseline,
  readChallenges,
  readRemittanceSettings,
  setSubscriptionDismissed,
  writeChallenges,
  writeRemitRecord,
  writeRemittanceSettings,
} from "@/server/repo/tools";

export async function dismissSubscription(
  input: DismissSubscriptionInput,
): Promise<Result<{ saved: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(dismissSubscriptionInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    await setSubscriptionDismissed(await getDb(), parsed.data.key, parsed.data.dismissed);
    revalidatePath("/goi-dinh-ky");
    return ok({ saved: true as const });
  } catch (error) {
    return toErr(error);
  }
}

export async function updateRemittanceSettings(
  input: UpdateRemittanceSettingsInput,
): Promise<Result<{ saved: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateRemittanceSettingsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const patch: {
      categoryIds?: string[] | null;
      alertRate?: number | null;
      lastAlertDate?: null;
      plan?: RemitPlan;
    } = {};
    if (parsed.data.plan !== undefined) patch.plan = parsed.data.plan as RemitPlan;
    if (parsed.data.categoryIds !== undefined) patch.categoryIds = parsed.data.categoryIds;
    if (parsed.data.alertRate !== undefined) {
      patch.alertRate = parsed.data.alertRate;
      patch.lastAlertDate = null;
    }
    await writeRemittanceSettings(await getDb(), patch);
    revalidatePath("/gui-ve-nha");
    // D52: Trang chủ và bản tin dùng kế hoạch gửi để đưa ra gợi ý.
    if (patch.plan) revalidatePath("/");
    return ok({ saved: true as const });
  } catch (error) {
    return toErr(error);
  }
}

/** Lấy tỷ giá mới (khi mở trang và số cũ đã quá 6 giờ, hoặc bấm "Cập nhật"). */
export async function refreshFxRate(
  input: { force?: boolean } = {},
): Promise<Result<{ updated: boolean }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  try {
    const out = await refreshFx(await getDb(), { force: input.force === true });
    if (out.updated) revalidatePath("/gui-ve-nha");
    else if (input.force === true && !out.latest) {
      return err("CONFLICT", "Chưa lấy được tỷ giá. Thử lại sau ít phút.");
    }
    return ok({ updated: out.updated });
  } catch (error) {
    return toErr(error);
  }
}

/** D52: tải bù tỷ giá các ngày còn thiếu trong 6 tháng (để đánh giá thời điểm gửi). */
export async function backfillFxHistory(): Promise<Result<{ added: number; missing: number }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  try {
    const out = await backfillFx(await getDb(), getToday());
    if (out.added > 0) revalidatePath("/gui-ve-nha");
    return ok(out);
  } catch (error) {
    return toErr(error);
  }
}

/** D52: AI giải thích gợi ý gửi về nhà (số do bộ tính đưa; lỗi → theo luật). */
export async function explainRemittance(): Promise<Result<PaydayExplanation>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  try {
    // D57: xem lại theo chiến thuật (lịch tháng, một lệnh, khoảng cách tỷ giá), không theo tỷ giá.
    const db = await getDb();
    const today = getToday();
    const [vm, advice] = await Promise.all([
      buildRemittanceVM(db, today),
      buildRemitAdvice(db, today).catch(() => null),
    ]);
    const m = (n: number) => formatMoney(n, "JPY");
    const sch = vm.schedule;
    if (!sch) return err("CONFLICT", "Chọn danh mục gửi tiền về nhà trước.");
    const facts = [
      `Hôm nay ${today}. Lịch tháng này: ${sch.headline}`,
      `Số mỗi tháng ${m(sch.target)}, đã gửi ${m(sch.sentJpy)}, khung ${sch.windowStart}–${sch.windowEnd}.`,
      vm.fx
        ? `Giá giữa thị trường hôm nay: 1 ¥ = ${vm.fx.latest.rate} ₫.`
        : "Chưa có tỷ giá hôm nay.",
      advice
        ? `Có thể gửi an toàn lúc này (đã chừa ngân sách, khoản phải trả, quỹ khẩn cấp 20%): ${m(advice.maxSendJpy)}. Dư trung bình 6 tháng: ${m(advice.capacity.avgSurplus)}/tháng.`
        : "",
      `Ngưỡng khoảng cách tỷ giá: ${vm.plan.maxSpreadPct}%. Dịch vụ: ${vm.plan.service}.`,
    ]
      .filter(Boolean)
      .join("\n");
    const tips = [
      sch.status === "sent"
        ? "Tháng này đã xong; lần tới gửi vào khung tháng sau."
        : `Nhập tỷ giá ${vm.plan.service} đang báo để kiểm khoảng cách trước khi bấm.`,
      advice && advice.maxSendJpy < sch.target - sch.sentJpy
        ? `Lúc này chỉ gửi an toàn được ${m(advice.maxSendJpy)}; chờ lương về hoặc cân nhắc nguồn tiền.`
        : "Gửi cả số trong một lệnh, không chia nhỏ.",
      "Yên lên hay xuống vẫn gửi đúng lịch: chờ chỉ mất thêm lãi ở quê.",
    ];
    return ok(await explainRemitStrategy(facts, { summary: sch.headline, tips, source: "rules" }));
  } catch (error) {
    return toErr(error);
  }
}

/** D54: thêm khoản サブスク vào Dòng tiền → Định kỳ (điền sẵn), tùy chọn bật tự ghi. */
export async function addSubscriptionToRecurring(
  input: AddSubscriptionToRecurringInput,
): Promise<Result<{ ruleId: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(addSubscriptionToRecurringInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const res = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      addSubToRecurring(tx, parsed.data, today),
    );
    if (!res.replayed) revalidateFinancialPages();
    return ok({ ruleId: res.ruleId }, { replayed: res.replayed });
  } catch (error) {
    return toErr(error);
  }
}

/** D55: ghi dịch vụ đã dùng và số ₫ nhà thực nhận cho một lần gửi (so sánh dịch vụ). */
export async function recordRemitDetails(
  input: RecordRemitDetailsInput,
): Promise<Result<{ saved: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(recordRemitDetailsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const db = await getDb();
    const plan = (await readRemittanceSettings(db)).plan;
    if (d.recipientId && !plan.recipients.some((r) => r.id === d.recipientId))
      return toErr(
        new DomainError("VALIDATION", "Người nhận không có trong kế hoạch", {
          recipientId: ["Chọn lại người nhận"],
        }),
      );
    await writeRemitRecord(db, d.transactionId, {
      service: d.service,
      receivedVnd: d.receivedVnd,
      ...(d.recipientId !== undefined ? { recipientId: d.recipientId } : {}),
      ...(d.receiptOk !== undefined ? { receiptOk: d.receiptOk } : {}),
    });
    revalidatePath("/gui-ve-nha");
    return ok({ saved: true as const });
  } catch (error) {
    return toErr(error);
  }
}

/** D56: lưu kế hoạch về nước (ngày về, hưu trí). */
export async function saveReturnPlan(input: SaveReturnPlanInput): Promise<Result<{ saved: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(saveReturnPlanInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    await writeReturnPlan(await getDb(), parsed.data);
    revalidatePath("/ve-nuoc");
    return ok({ saved: true as const });
  } catch (error) {
    return toErr(error);
  }
}

/** D56: đánh dấu một việc trước khi về đã làm / chưa làm. */
export async function toggleReturnChecklistItem(
  input: ToggleReturnChecklistInput,
): Promise<Result<{ saved: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(toggleReturnChecklistInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    await toggleReturnChecklist(await getDb(), parsed.data.id, parsed.data.done);
    revalidatePath("/ve-nuoc");
    return ok({ saved: true as const });
  } catch (error) {
    return toErr(error);
  }
}

/** D53: tóm tắt + AI đánh giá một lần gửi về nhà (chưa ghi gì). */
export async function evaluateRemitSend(
  input: RemitSendChoiceInput,
): Promise<Result<RemitSendEvaluation>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(remitSendChoiceSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const status = await readSettings(db);
    const currency = status?.currency ?? "JPY";
    const { summary, advice } = await summarizeRemitSend(db, getToday(), parsed.data, currency);
    const explanation = await explainRemitSend(summary, advice, (n) => formatMoney(n, currency));
    return ok({ summary, explanation });
  } catch (error) {
    return toErr(error);
  }
}

/** D58: "Đã gửi rồi, chỉ ghi lại": ghi lần gửi đã chuyển ngoài app (số ₫ thật, người nhận, phí). */
export async function recordRemittance(
  input: RecordRemittanceInput,
): Promise<Result<{ transactionId: string; receivedVnd: number | null }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(recordRemittanceInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx, currency) =>
      recordRemitManual(tx, parsed.data, today, currency),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(
      { transactionId: out.transactionId, receivedVnd: out.receivedVnd },
      { replayed: out.replayed },
    );
  } catch (error) {
    return toErr(error);
  }
}

/** D53: người dùng quyết định gửi: rút sổ/quỹ đã chọn và ghi khoản gửi về nhà. */
export async function sendRemittance(
  input: SendRemittanceInput,
): Promise<Result<{ transactionId: string; receiveVnd: number | null }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(sendRemittanceInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx, currency) =>
      executeRemitSend(tx, parsed.data, today, currency),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(
      { transactionId: out.transactionId, receiveVnd: out.summary?.receiveVnd ?? null },
      { replayed: out.replayed },
    );
  } catch (error) {
    return toErr(error);
  }
}

const KIND_NAME = { no_spend: "không chi tiêu", categories: "không chi" } as const;

export async function createChallenge(
  input: CreateChallengeInput,
): Promise<Result<{ id: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createChallengeInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const today = getToday();
    const start = parsed.data.start ?? today;
    if (start < addDays(today, -30) || start > addDays(today, 30)) {
      return err("VALIDATION", "Ngày bắt đầu phải trong khoảng 30 ngày quanh hôm nay.", {
        start: ["Chọn ngày gần hôm nay hơn."],
      });
    }
    const kind = parsed.data.kind;
    const categoryIds = kind === "categories" ? parsed.data.categoryIds : [];
    const list = await readChallenges(db);
    const challenge: Challenge = {
      id: randomUUID(),
      name: parsed.data.name || `${parsed.data.days} ngày ${KIND_NAME[kind]}`,
      kind,
      categoryIds,
      start,
      days: parsed.data.days,
      baselinePerDay: await computeBaseline(db, { kind, categoryIds }, start),
      endedOn: null,
      createdAt: Date.now(),
    };
    await writeChallenges(db, [...list, challenge]);
    revalidatePath("/thu-thach");
    return ok({ id: challenge.id });
  } catch (error) {
    return toErr(error);
  }
}

/** Dừng sớm (bỏ cuộc): giữ lại kết quả tới hôm nay. */
export async function endChallenge(input: ChallengeIdInput): Promise<Result<{ ended: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(challengeIdInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const list = await readChallenges(db);
    const c = list.find((x) => x.id === parsed.data.id);
    if (!c) return err("NOT_FOUND", "Không tìm thấy thử thách.");
    const today = getToday();
    await writeChallenges(
      db,
      list.map((x) => (x.id === c.id ? { ...x, endedOn: x.endedOn ?? today } : x)),
    );
    revalidatePath("/thu-thach");
    return ok({ ended: true as const });
  } catch (error) {
    return toErr(error);
  }
}

export async function deleteChallenge(input: ChallengeIdInput): Promise<Result<{ deleted: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(challengeIdInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const list = await readChallenges(db);
    if (!list.some((x) => x.id === parsed.data.id)) {
      return err("NOT_FOUND", "Không tìm thấy thử thách.");
    }
    await writeChallenges(
      db,
      list.filter((x) => x.id !== parsed.data.id),
    );
    revalidatePath("/thu-thach");
    return ok({ deleted: true as const });
  } catch (error) {
    return toErr(error);
  }
}

// ---------------------------------------------------------------------------
// D59: phiếu lương — chỉ tham khảo, không ghi giao dịch nào.
// ---------------------------------------------------------------------------

/** Đọc ảnh phiếu lương bằng AI; KHÔNG lưu (người dùng xem lại số rồi mới bấm lưu). */
export async function readPayslip(
  input: ReadPayslipInput,
): Promise<Result<{ month: string | null; data: PayslipData }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(readPayslipInputSchema, input);
  if (!parsed.ok) return parsed;
  const r = await readPayslipImage(parsed.data.image);
  if (!r.ok) return toErr(new DomainError("VALIDATION", r.message));
  return ok({ month: r.month, data: r.data });
}

export async function savePayslip(input: SavePayslipInput): Promise<Result<{ saved: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(savePayslipInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    await savePayslipRecord(await getDb(), parsed.data.month, parsed.data.data, parsed.data.source);
    revalidatePath("/phieu-luong");
    return ok({ saved: true as const });
  } catch (error) {
    return toErr(error);
  }
}

export async function deletePayslip(input: DeletePayslipInput): Promise<Result<{ saved: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deletePayslipInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    await deletePayslipRecord(await getDb(), parsed.data.month);
    revalidatePath("/phieu-luong");
    return ok({ saved: true as const });
  } catch (error) {
    return toErr(error);
  }
}

export async function updatePayslipBaseline(
  input: PayslipBaselineInput,
): Promise<Result<{ saved: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(payslipBaselineSchema, input);
  if (!parsed.ok) return parsed;
  try {
    await writePayslipBaseline(await getDb(), parsed.data);
    revalidatePath("/phieu-luong");
    return ok({ saved: true as const });
  } catch (error) {
    return toErr(error);
  }
}
