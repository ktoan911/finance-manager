"use server";

import {
  completeOnboardingInputSchema,
  ok,
  updateSettingsInputSchema,
  type CompleteOnboardingInput,
  type OnboardingResult,
  type Result,
  type UpdateSettingsInput,
  type UpdateSettingsResult,
} from "@/contracts";
import { payPeriodContaining } from "@/domain/dates";
import { yen } from "@/domain/money";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { getStubFixture, stubId } from "@/server/stubs";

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
    // TODO(backend): ghi trong một transaction DB.
    const fx = getStubFixture();
    const d = parsed.data;
    return ok({
      settings: {
        payDay: d.payDay,
        budgetMode: d.budgetMode,
        reserveAmount: d.reserveAmount,
        forecastExtraDays: 14,
        onboardingCompleted: true,
      },
      accountIds: d.accounts.map(() => stubId("acc")),
      categoryIds: d.categories.map(() => stubId("cat")),
      firstPeriodStart: payPeriodContaining(fx.today, d.payDay).start,
    });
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
    // TODO(backend): cập nhật settings + ghi pay_schedule_history khi đổi lịch.
    const fx = getStubFixture();
    const d = parsed.data;
    const scheduleChanged = d.payDay !== undefined || d.budgetMode !== undefined;
    const lastEnd = fx.budgetPeriods.reduce(
      (m, p) => (p.endExclusive > m ? p.endExclusive : m),
      fx.periods.current.endExclusive,
    );
    return ok({
      settings: {
        payDay: d.payDay ?? fx.settings.payDay,
        budgetMode: d.budgetMode ?? fx.settings.budgetMode,
        reserveAmount: d.reserveAmount ?? yen(fx.settings.reserveAmount),
        forecastExtraDays: d.forecastExtraDays ?? fx.settings.forecastExtraDays,
        onboardingCompleted: fx.settings.onboardingCompleted,
      },
      scheduleEffectiveFrom: scheduleChanged ? lastEnd : null,
    });
  } catch (error) {
    return toErr(error);
  }
}
