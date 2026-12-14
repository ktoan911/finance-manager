/** Cài đặt (một dòng) và lịch sử lịch kỳ (D4). */
import { asc, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import type { BudgetMode } from "@/contracts/enums";
import { effectiveFromForChange, type PaySchedule } from "@/domain/budget";
import type { LocalDate } from "@/domain/dates";
import { yen, type Currency } from "@/domain/money";
import { FieldErrorCollector } from "@/domain/errors";
import type { Executor } from "./executor";
import { toLocalDate } from "./mappers";

/** Mốc "từ đầu" cho lịch gốc khi chưa có lịch sử (= đầu khoảng ngày nghiệp vụ D4b). */
export const BASELINE_EFFECTIVE_FROM = "2000-01-01" as LocalDate;

/** Đọc cài đặt; nếu chưa có dòng nào thì tạo dòng mặc định (idempotent nhờ PK = 1). */
export async function getSettings(ex: Executor): Promise<s.SettingsRow> {
  const row = await ex.select().from(s.settings).where(eq(s.settings.id, 1)).get();
  if (row) return row;
  await ex.insert(s.settings).values({ id: 1 }).onConflictDoNothing();
  return (await ex.select().from(s.settings).where(eq(s.settings.id, 1)).get())!;
}

/** Đọc cài đặt nhưng không ghi (dùng trong query đọc). */
export async function readSettings(ex: Executor): Promise<s.SettingsRow | null> {
  return (await ex.select().from(s.settings).where(eq(s.settings.id, 1)).get()) ?? null;
}

/** Đơn vị tiền của sổ (D18) để dựng câu hiển thị (#3/D28). Không ghi. */
export async function readCurrency(ex: Executor): Promise<Currency> {
  const row = await ex
    .select({ currency: s.settings.currency })
    .from(s.settings)
    .where(eq(s.settings.id, 1))
    .get();
  return row?.currency ?? DEFAULT_SETTINGS.currency;
}

export const DEFAULT_SETTINGS = {
  payDay: 25,
  budgetMode: "pay_period" as BudgetMode,
  reserveAmount: 0,
  forecastExtraDays: 14,
  currency: "JPY" as Currency,
  moneyEpoch: 0,
  /** #33/D28: mặc định theo thông lệ Nhật — lương rơi vào ngày nghỉ thì nhận ngày làm việc trước. */
  paydayEarly: true,
  onboardingCompleted: false,
} as const;

/** Lịch kỳ đã lưu; nếu chưa có lịch sử thì lấy cài đặt hiện tại làm lịch gốc. */
export async function getSchedules(ex: Executor): Promise<PaySchedule[]> {
  const rows = await ex
    .select()
    .from(s.payScheduleHistory)
    .orderBy(asc(s.payScheduleHistory.effectiveFrom));
  if (rows.length > 0) {
    return rows.map((r) => ({
      payDay: r.payDay,
      budgetMode: r.budgetMode,
      effectiveFrom: toLocalDate(r.effectiveFrom),
    }));
  }
  const settings = await readSettings(ex);
  return [
    {
      payDay: settings?.payDay ?? DEFAULT_SETTINGS.payDay,
      budgetMode: settings?.budgetMode ?? DEFAULT_SETTINGS.budgetMode,
      effectiveFrom: BASELINE_EFFECTIVE_FROM,
    },
  ];
}

export interface SettingsPatch {
  reserveAmount?: number;
  forecastExtraDays?: number;
  onboardingCompleted?: boolean;
  /** #33. */
  paydayEarly?: boolean;
}

export async function updateSettings(ex: Executor, patch: SettingsPatch): Promise<s.SettingsRow> {
  await getSettings(ex);
  const errors = new FieldErrorCollector();
  if (
    patch.reserveAmount !== undefined &&
    (patch.reserveAmount < 0 || !Number.isSafeInteger(patch.reserveAmount))
  )
    errors.add("reserveAmount", "Dự phòng phải là số nguyên ≥ 0");
  if (
    patch.forecastExtraDays !== undefined &&
    (!Number.isInteger(patch.forecastExtraDays) ||
      patch.forecastExtraDays < 0 ||
      patch.forecastExtraDays > 366)
  )
    errors.add("forecastExtraDays", "Số ngày dự báo thêm từ 0 đến 366");
  errors.throwIfAny();
  const set: Partial<s.NewSettingsRow> = {};
  if (patch.reserveAmount !== undefined) set.reserveAmount = yen(patch.reserveAmount);
  if (patch.forecastExtraDays !== undefined) set.forecastExtraDays = patch.forecastExtraDays;
  if (patch.paydayEarly !== undefined) set.paydayEarly = patch.paydayEarly;
  if (patch.onboardingCompleted !== undefined) {
    set.onboardingCompleted = patch.onboardingCompleted;
    set.onboardingCompletedAt = patch.onboardingCompleted ? Date.now() : null;
  }
  if (Object.keys(set).length > 0) await ex.update(s.settings).set(set).where(eq(s.settings.id, 1));
  return getSettings(ex);
}

export interface ScheduleChangeResult {
  payDay: number;
  budgetMode: BudgetMode;
  effectiveFrom: LocalDate;
  /** `false` khi lịch mới trùng lịch đang áp dụng cho kỳ kế (không ghi gì). */
  changed: boolean;
}

/**
 * Đổi ngày lương/chế độ (D4): ghi lịch sử với `effective_from` = hết kỳ cuối đã tạo;
 * kỳ đã tạo giữ nguyên mốc. Gọi trong transaction ghi.
 */
export async function changePaySchedule(
  ex: Executor,
  next: { payDay: number; budgetMode: BudgetMode },
  today: LocalDate,
): Promise<ScheduleChangeResult> {
  const errors = new FieldErrorCollector();
  if (!Number.isInteger(next.payDay) || next.payDay < 1 || next.payDay > 31)
    errors.add("payDay", "Ngày lương từ 1 đến 31");
  errors.throwIfAny();
  const settings = await getSettings(ex);
  const periods = await ex
    .select({ start: s.budgetPeriods.start, endExclusive: s.budgetPeriods.endExclusive })
    .from(s.budgetPeriods);
  const effectiveFrom = effectiveFromForChange(
    periods.map((p) => ({ endExclusive: toLocalDate(p.endExclusive) })),
    next,
    today,
  );

  const history = await ex.select().from(s.payScheduleHistory);
  if (history.length === 0) {
    // Ghi lịch gốc để các kỳ trước mốc đổi (kể cả kỳ sinh lùi về quá khứ) vẫn theo lịch cũ.
    await ex
      .insert(s.payScheduleHistory)
      .values({
        payDay: settings.payDay,
        budgetMode: settings.budgetMode,
        effectiveFrom: BASELINE_EFFECTIVE_FROM,
      })
      .onConflictDoNothing();
  }
  const current = [...history]
    .filter((h) => h.effectiveFrom <= effectiveFrom)
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0] ?? {
    payDay: settings.payDay,
    budgetMode: settings.budgetMode,
  };
  const changed = current.payDay !== next.payDay || current.budgetMode !== next.budgetMode;
  if (changed) {
    await ex
      .insert(s.payScheduleHistory)
      .values({ payDay: next.payDay, budgetMode: next.budgetMode, effectiveFrom })
      .onConflictDoUpdate({
        target: s.payScheduleHistory.effectiveFrom,
        set: { payDay: next.payDay, budgetMode: next.budgetMode },
      });
  }
  await ex
    .update(s.settings)
    .set({ payDay: next.payDay, budgetMode: next.budgetMode })
    .where(eq(s.settings.id, 1));
  return { ...next, effectiveFrom, changed };
}
