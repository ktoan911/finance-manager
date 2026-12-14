"use server";

import { and, eq, sql } from "drizzle-orm";
import {
  AppError,
  changeCurrencyInputSchema,
  completeOnboardingInputSchema,
  ok,
  updateSettingsInputSchema,
  type ChangeCurrencyInput,
  type ChangeCurrencyResult,
  type CompleteOnboardingInput,
  type OnboardingResult,
  type Result,
  type UpdateSettingsInput,
  type UpdateSettingsResult,
} from "@/contracts";
import { getDb } from "@/db/client";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import { ZERO_YEN } from "@/domain/money";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { getToday } from "@/server/clock";
import {
  accountsRepo,
  categoriesRepo,
  periodsRepo,
  settingsRepo,
  withWriteTransaction,
} from "@/server/repo";
import type { Executor } from "@/server/repo";
import * as currencyRepo from "@/server/repo/currency";
import { settingsBlock } from "@/server/repo/views";

/** Cài đặt sau khi ghi, đọc TRONG transaction (BE-7). */
async function currentSettings(ex: Executor) {
  const row = await settingsRepo.readSettings(ex);
  return row
    ? settingsBlock({ settings: row })
    : { ...settingsRepo.DEFAULT_SETTINGS, reserveAmount: ZERO_YEN };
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
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      // Giành quyền thiết lập một cách nguyên tử (không "kiểm rồi mới ghi", FND-3): chỉ một lần
      // gửi chuyển được onboarding_completed 0 → 1; lần gửi lại/song song nhận CONFLICT.
      await settingsRepo.getSettings(tx);
      const claimed = await tx
        .update(s.settings)
        .set({
          payDay: d.payDay,
          budgetMode: d.budgetMode,
          currency: d.currency,
          moneyEpoch: sql`case when ${s.settings.currency} <> ${d.currency} then ${s.settings.moneyEpoch} + 1 else ${s.settings.moneyEpoch} end`,
          onboardingCompleted: true,
          onboardingCompletedAt: Date.now(),
        })
        .where(and(eq(s.settings.id, 1), eq(s.settings.onboardingCompleted, false)))
        .returning({ id: s.settings.id });
      if (claimed.length === 0) {
        throw new AppError("CONFLICT", "Đã thiết lập ban đầu trước đó");
      }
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
      return {
        accountIds,
        categoryIds,
        firstPeriodStart: period.start as LocalDate,
        settings: await currentSettings(tx),
      };
    });
    revalidateFinancialPages();
    return ok(out);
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
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      const current = await settingsRepo.getSettings(tx);
      await settingsRepo.updateSettings(tx, {
        reserveAmount: d.reserveAmount,
        forecastExtraDays: d.forecastExtraDays,
        paydayEarly: d.paydayEarly,
      });
      if (d.payDay === undefined && d.budgetMode === undefined)
        return { effectiveFrom: null, settings: await currentSettings(tx) };
      const change = await settingsRepo.changePaySchedule(
        tx,
        { payDay: d.payDay ?? current.payDay, budgetMode: d.budgetMode ?? current.budgetMode },
        today,
      );
      return {
        effectiveFrom: change.changed ? change.effectiveFrom : null,
        settings: await currentSettings(tx),
      };
    });
    revalidateFinancialPages();
    return ok({ settings: out.settings, scheduleEffectiveFrom: out.effectiveFrom });
  } catch (error) {
    return toErr(error);
  }
}

/**
 * D18 "Đổi đơn vị tiền" (JPY ↔ VND). `relabel` giữ nguyên số; `convert` quy đổi mọi số tiền theo
 * `rateNum/rateDen` (half-even, dồn phần dư để tổng dòng tách/phân bổ không lệch). Một
 * transaction, idempotent theo `idempotencyKey`. `dryRun` trả số bản ghi và ví dụ, không ghi.
 * Kỳ đã chốt nhận cờ xem lại. Nên tải bản sao lưu trước khi quy đổi.
 */
export async function changeCurrency(
  input: ChangeCurrencyInput,
): Promise<Result<ChangeCurrencyResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(changeCurrencyInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const out = await withWriteTransaction(await getDb(), async (tx) => {
      const res = await currencyRepo.changeCurrency(tx, d, { dryRun: d.dryRun });
      return { res, settings: await currentSettings(tx) };
    });
    if (!d.dryRun && !out.res.replayed) revalidateFinancialPages();
    const r = out.res;
    return ok(
      {
        dryRun: d.dryRun,
        from: r.from,
        to: r.to,
        mode: r.mode,
        rateNum: r.rateNum,
        rateDen: r.rateDen,
        affected: r.affected,
        affectedTotal: r.affectedTotal,
        examples: r.examples,
        displayAffected: r.displayAffected,
        isEmpty: r.isEmpty,
        previewFingerprint: r.previewFingerprint,
        flaggedPeriods: r.flaggedPeriodStarts.length,
        flaggedPeriodStarts: r.flaggedPeriodStarts,
        changeId: r.changeId,
        settings: out.settings,
      },
      { replayed: r.replayed },
    );
  } catch (error) {
    return toErr(error);
  }
}
