"use server";

import { revalidatePath } from "next/cache";
import { ok, type Result } from "@/contracts";
import {
  createReminderInputSchema,
  deleteByIdInputSchema,
  SAVINGS_MODEL_VERSION,
  saveScenarioInputSchema,
  savingsCalcInputSchema,
  savingsSolveInputSchema,
  upsertRateTableInputSchema,
  type CreateReminderInput,
  type SaveScenarioInput,
  type SavingsCalcInput,
  type SavingsCalcVM,
  type SavingsRateTableVM,
  type SavingsSolveInput,
  type SavingsSolveVM,
  type UpsertRateTableInput,
} from "@/contracts/savings";
import { getDb } from "@/db/client";
import { DomainError } from "@/domain/errors";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { settingsRepo, withWriteTransaction, type Executor } from "@/server/repo";
import * as savingsRepo from "@/server/repo/savings";
import {
  buildCalcVM,
  buildSolveVM,
  rateTableVM,
  reminderDate,
  taxLabelOf,
} from "@/server/repo/savings-views";

/**
 * Máy tính lãi tiết kiệm (D15, D15a). Chỉ mô phỏng: không action nào ở đây tạo giao dịch, đổi số dư
 * hay ngân sách. Ghi duy nhất vào bảng `savings_*` (bảng lãi, kịch bản, nhắc).
 */
/** D18: đơn vị tiền hiện tại của ứng dụng. */
async function currencyOf(ex: Executor) {
  const row = await settingsRepo.readSettings(ex);
  return row?.currency ?? settingsRepo.DEFAULT_SETTINGS.currency;
}

function revalidateSavings(): void {
  revalidatePath("/tiet-kiem", "layout");
}

/** "Tính và so sánh": bốn chiến lược + luật gợi ý G01–G10, G12–G14. Không ghi gì. */
export async function calculateSavings(input: SavingsCalcInput): Promise<Result<SavingsCalcVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(savingsCalcInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    return ok(buildCalcVM(parsed.data, getToday(), await currencyOf(db)));
  } catch (error) {
    return toErr(error);
  }
}

/** "Tính ngược": mức góp tối thiểu hoặc số tháng cần, theo từng chiến lược. Không ghi gì. */
export async function solveSavings(input: SavingsSolveInput): Promise<Result<SavingsSolveVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(savingsSolveInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    return ok(buildSolveVM(parsed.data, getToday(), await currencyOf(db)));
  } catch (error) {
    return toErr(error);
  }
}

/** Thêm hoặc sửa bảng lãi suất. Kịch bản đã lưu giữ bản sao cũ, không bị sửa theo. */
export async function upsertSavingsRateTable(
  input: UpsertRateTableInput,
): Promise<Result<SavingsRateTableVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(upsertRateTableInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const vm = await withWriteTransaction(db, async (tx) => {
      const id = await savingsRepo.upsertRateTable(tx, parsed.data);
      const saved = await savingsRepo.getRateTable(tx, id);
      return rateTableVM(saved!);
    });
    revalidateSavings();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

export async function deleteSavingsRateTable(input: {
  id: string;
}): Promise<Result<{ id: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deleteByIdInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    await withWriteTransaction(db, (tx) => savingsRepo.deleteRateTable(tx, parsed.data.id));
    revalidateSavings();
    return ok({ id: parsed.data.id });
  } catch (error) {
    return toErr(error);
  }
}

/**
 * "Lưu kịch bản": tính lại ở server từ đầu vào (không tin kết quả từ client), lưu đầu vào, bản sao
 * bảng lãi, kết quả, hồ sơ thuế và phiên bản mô hình. Idempotent theo `idempotencyKey`.
 */
export async function saveSavingsScenario(
  input: SaveScenarioInput,
): Promise<Result<{ id: string; replayed: boolean }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(saveScenarioInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const today = getToday();
    const db = await getDb();
    const res = await withWriteTransaction(db, async (tx) => {
      const currency = await currencyOf(tx);
      if (d.computedCurrency !== currency) {
        throw new DomainError(
          "CONFLICT",
          `Đơn vị tiền của sổ vừa thay đổi. Tải lại trang để nhập theo ${currency}.`,
          undefined,
          { reason: "currency_changed" },
        );
      }
      const vm = buildCalcVM(d.calc, today, currency);
      if (vm.noDeposits) {
        throw new DomainError(
          "VALIDATION",
          "Nhập số tiền ban đầu hoặc số góp mỗi tháng để bắt đầu.",
        );
      }
      const table = d.calc.rateTableId
        ? await savingsRepo.getRateTable(tx, d.calc.rateTableId)
        : null;
      const best = vm.strategies.find((s) => s.key === vm.best);
      return savingsRepo.insertScenario(tx, {
        idempotencyKey: d.idempotencyKey,
        name: d.name,
        note: d.note ?? null,
        goalId: d.goalId ?? null,
        targetAmount: d.calc.target ?? null,
        rateTableId: table?.table.id ?? null,
        rateTableLabel: table ? `${table.table.institution} · ${table.table.productName}` : null,
        rateTableRecordedOn: table?.table.recordedOn ?? null,
        rateSnapshotJson: table ? JSON.stringify(rateTableVM(table)) : null,
        inputJson: JSON.stringify(input.calc),
        resultJson: JSON.stringify(vm),
        valuation: d.calc.valuation,
        currency,
        modelVersion: SAVINGS_MODEL_VERSION,
        taxLabel: taxLabelOf(d.calc.tax),
        calculatedOn: today,
        startDate: vm.startDate,
        endDate: vm.endDate,
        bestStrategy: vm.best,
        bestFinalTotal: best?.valuation?.finalTotal ?? null,
      });
    });
    revalidateSavings();
    return ok(res);
  } catch (error) {
    return toErr(error);
  }
}

/** Xóa kịch bản cùng các lời nhắc đi kèm. */
export async function deleteSavingsScenario(input: {
  id: string;
}): Promise<Result<{ id: string; deletedReminders: number }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deleteByIdInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const deletedReminders = await withWriteTransaction(db, (tx) =>
      savingsRepo.deleteScenario(tx, parsed.data.id),
    );
    revalidateSavings();
    return ok({ id: parsed.data.id, deletedReminders });
  } catch (error) {
    return toErr(error);
  }
}

/** Đặt nhắc trước đáo hạn cho một sổ của kịch bản đã lưu (nhắc trong ứng dụng). */
export async function createSavingsReminder(
  input: CreateReminderInput,
): Promise<Result<{ id: string; remindOn: string; replayed: boolean }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createReminderInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const today = getToday();
    const db = await getDb();
    const res = await withWriteTransaction(db, async (tx) => {
      const scenario = await savingsRepo.getScenario(tx, d.scenarioId);
      const result = JSON.parse(scenario.resultJson) as SavingsCalcVM;
      const book = result.strategies
        .find((s) => s.key === d.strategy)
        ?.books.find((b) => b.id === d.bookId);
      if (!book) throw new DomainError("NOT_FOUND", "Không tìm thấy khoản trong kịch bản");
      const remindOn = reminderDate(book.maturityDate, d.daysBefore);
      if (remindOn < today) {
        const message = "Ngày dự kiến nhắc đã qua. Chọn ngày mới hoặc xem khoản đáo hạn ngay.";
        throw new DomainError("VALIDATION", message, { daysBefore: [message] });
      }
      const r = await savingsRepo.insertReminder(tx, {
        idempotencyKey: d.idempotencyKey,
        scenarioId: d.scenarioId,
        strategy: d.strategy,
        bookId: d.bookId,
        bookLabel: book.label,
        maturityDate: book.maturityDate,
        remindOn,
        daysBefore: d.daysBefore,
      });
      return { ...r, remindOn };
    });
    revalidateSavings();
    return ok(res);
  } catch (error) {
    return toErr(error);
  }
}

export async function deleteSavingsReminder(input: {
  id: string;
}): Promise<Result<{ id: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deleteByIdInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    await withWriteTransaction(db, (tx) => savingsRepo.deleteReminder(tx, parsed.data.id));
    revalidateSavings();
    return ok({ id: parsed.data.id });
  } catch (error) {
    return toErr(error);
  }
}
