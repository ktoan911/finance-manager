"use server";

import { eq } from "drizzle-orm";
import {
  AppError,
  completeOnboardingInputSchema,
  ok,
  updateSettingsInputSchema,
  type CompleteOnboardingInput,
  type OnboardingResult,
  type Result,
  type UpdateSettingsInput,
  type UpdateSettingsResult,
} from "@/contracts";
import { getDb } from "@/db/client";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages } from "@/server/action-support";
import { getToday } from "@/server/clock";
import {
  accountsRepo,
  categoriesRepo,
  periodsRepo,
  settingsRepo,
  withWriteTransaction,
} from "@/server/repo";
import { loadDataSet, settingsBlock } from "@/server/repo/views";

async function currentSettings() {
  return settingsBlock(await loadDataSet(await getDb()));
}

/**
 * Thiết lập ban đầu (nguyên tử): settings + pay_schedule_history + tài khoản + danh mục + kỳ đầu
 * tiên (allocations từ default_limit, D6a). Đã thiết lập → CONFLICT.
 */
export async function completeOnboarding(
  input: CompleteOnboardingInput,
): Promise<Result<OnboardingResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(completeOnboardingInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const today = getToday();
    const out = await withWriteTransaction(await getDb(), async (tx) => {
      const settings = await settingsRepo.getSettings(tx);
      if (settings.onboardingCompleted) {
        throw new AppError("CONFLICT", "Đã thiết lập ban đầu trước đó");
      }
      await tx
        .update(s.settings)
        .set({ payDay: d.payDay, budgetMode: d.budgetMode })
        .where(eq(s.settings.id, 1));
      await settingsRepo.updateSettings(tx, { reserveAmount: d.reserveAmount });
      // Lịch lương gốc áp dụng từ đầu (chưa có kỳ nào được tạo).
      await tx
        .insert(s.payScheduleHistory)
        .values({
          payDay: d.payDay,
          budgetMode: d.budgetMode,
          effectiveFrom: settingsRepo.BASELINE_EFFECTIVE_FROM,
        })
        .onConflictDoUpdate({
          target: s.payScheduleHistory.effectiveFrom,
          set: { payDay: d.payDay, budgetMode: d.budgetMode },
        });
      const accountIds: string[] = [];
      for (const [i, a] of d.accounts.entries()) {
        const row = await accountsRepo.createAccount(tx, {
          name: a.name,
          type: a.type,
          openingBalance: a.openingBalance,
          openingDate: a.openingDate,
          includeInCashflow: a.includeInCashflow ?? null,
          sortOrder: i,
        });
        accountIds.push(row.id);
      }
      const categoryIds: string[] = [];
      for (const [i, c] of d.categories.entries()) {
        const row = await categoriesRepo.createCategory(tx, {
          name: c.name,
          kind: c.kind,
          spendingGroup: c.spendingGroup ?? null,
          rolloverPolicy: c.rolloverPolicy,
          defaultLimit: c.kind === "expense" ? (c.defaultLimit ?? null) : null,
          sortOrder: i,
        });
        categoryIds.push(row.id);
      }
      // D6a: kỳ đầu tiên + hạn mức từ default_limit, cùng transaction.
      const { period } = await periodsRepo.ensurePeriodContaining(tx, today);
      await settingsRepo.updateSettings(tx, { onboardingCompleted: true });
      return { accountIds, categoryIds, firstPeriodStart: period.start as LocalDate };
    });
    revalidateFinancialPages();
    return ok({ settings: await currentSettings(), ...out });
  } catch (error) {
    return toErr(error);
  }
}

/** Sửa cài đặt; đổi payDay/budgetMode chỉ áp dụng từ hết kỳ cuối đã tạo (D4). */
export async function updateSettings(
  input: UpdateSettingsInput,
): Promise<Result<UpdateSettingsResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateSettingsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const today = getToday();
    const effectiveFrom = await withWriteTransaction(await getDb(), async (tx) => {
      const current = await settingsRepo.getSettings(tx);
      await settingsRepo.updateSettings(tx, {
        reserveAmount: d.reserveAmount,
        forecastExtraDays: d.forecastExtraDays,
      });
      if (d.payDay === undefined && d.budgetMode === undefined) return null;
      const change = await settingsRepo.changePaySchedule(
        tx,
        { payDay: d.payDay ?? current.payDay, budgetMode: d.budgetMode ?? current.budgetMode },
        today,
      );
      return change.changed ? change.effectiveFrom : null;
    });
    revalidateFinancialPages();
    return ok({ settings: await currentSettings(), scheduleEffectiveFrom: effectiveFrom });
  } catch (error) {
    return toErr(error);
  }
}
