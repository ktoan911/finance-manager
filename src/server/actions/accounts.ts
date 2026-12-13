"use server";

import {
  AppError,
  archiveAccountInputSchema,
  createAccountInputSchema,
  ok,
  updateAccountInputSchema,
  type AccountResult,
  type ArchiveAccountInput,
  type CreateAccountInput,
  type Result,
  type UpdateAccountInput,
} from "@/contracts";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { fixtureAccountsVM } from "@/fixtures";
import { parseInput, toErr } from "@/server/action-utils";
import { getStubFixture, stubAccount, stubId } from "@/server/stubs";

export async function createAccount(input: CreateAccountInput): Promise<Result<AccountResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createAccountInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    // TODO(backend): insert accounts.
    return ok({ account: stubAccount(parsed.data, stubId("acc")) });
  } catch (error) {
    return toErr(error);
  }
}

export async function updateAccount(input: UpdateAccountInput): Promise<Result<AccountResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateAccountInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    // TODO(backend): update accounts.
    const d = parsed.data;
    const current = fixtureAccountsVM(getStubFixture()).accounts.find((a) => a.id === d.id);
    if (!current) throw new AppError("NOT_FOUND", "Không tìm thấy tài khoản");
    return ok({
      account: {
        ...current,
        name: d.name ?? current.name,
        openingBalance: d.openingBalance ?? current.openingBalance,
        openingDate: d.openingDate ?? current.openingDate,
        includeInCashflow: d.includeInCashflow ?? current.includeInCashflow,
        sortOrder: d.sortOrder ?? current.sortOrder,
      },
    });
  } catch (error) {
    return toErr(error);
  }
}

/** Lưu trữ/khôi phục. Tài khoản có lịch sử không bị xóa (D5). */
export async function archiveAccount(input: ArchiveAccountInput): Promise<Result<AccountResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(archiveAccountInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    // TODO(backend): set/clear accounts.archived_at.
    const d = parsed.data;
    const current = fixtureAccountsVM(getStubFixture()).accounts.find((a) => a.id === d.id);
    if (!current) throw new AppError("NOT_FOUND", "Không tìm thấy tài khoản");
    const archivedAt = d.archived ? Date.now() : null;
    return ok({ account: { ...current, archived: d.archived, archivedAt } });
  } catch (error) {
    return toErr(error);
  }
}
