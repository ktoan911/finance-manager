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
import { getDb } from "@/db/client";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages } from "@/server/action-support";
import { getToday } from "@/server/clock";
import { accountsRepo, withWriteTransaction } from "@/server/repo";
import { accountVMs, loadDataSet } from "@/server/repo/views";

async function accountResult(id: string): Promise<AccountResult> {
  const ds = await loadDataSet(await getDb());
  const account = accountVMs(ds, getToday()).find((a) => a.id === id);
  if (!account) throw new AppError("NOT_FOUND", "Không tìm thấy tài khoản");
  return { account };
}

export async function createAccount(input: CreateAccountInput): Promise<Result<AccountResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createAccountInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const row = await withWriteTransaction(await getDb(), async (tx) => {
      const existing = await accountsRepo.listAccounts(tx, { includeArchived: true });
      return accountsRepo.createAccount(tx, {
        name: d.name,
        type: d.type,
        openingBalance: d.openingBalance,
        openingDate: d.openingDate,
        includeInCashflow: d.includeInCashflow ?? null,
        sortOrder: existing.reduce((m, a) => Math.max(m, a.sortOrder + 1), 0),
        idempotencyKey: d.idempotencyKey,
      });
    });
    if (!row.replayed) revalidateFinancialPages();
    return ok(await accountResult(row.id), { replayed: row.replayed });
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
    const { id, ...patch } = parsed.data;
    await withWriteTransaction(await getDb(), (tx) => accountsRepo.updateAccount(tx, id, patch));
    revalidateFinancialPages();
    return ok(await accountResult(id));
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
    const d = parsed.data;
    await withWriteTransaction(await getDb(), (tx) =>
      accountsRepo.setAccountArchived(tx, d.id, d.archived),
    );
    revalidateFinancialPages();
    return ok(await accountResult(d.id));
  } catch (error) {
    return toErr(error);
  }
}
