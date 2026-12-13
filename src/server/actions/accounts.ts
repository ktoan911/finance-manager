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
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { getToday } from "@/server/clock";
import { accountsRepo, withWriteTransaction } from "@/server/repo";
import * as s from "@/db/schema";
import type { Executor } from "@/server/repo";
import { accountVMs } from "@/server/repo/views";

/** Kết quả dựng TRONG transaction ghi (BE-7), không nạp giao dịch (số dư bằng SUM ở SQL). */
async function accountResult(ex: Executor, id: string): Promise<AccountResult> {
  const [accounts, plannedRows] = await Promise.all([
    ex.select().from(s.accounts),
    ex.select().from(s.plannedItems),
  ]);
  const account = (await accountVMs(ex, { accounts, plannedRows }, getToday())).find(
    (a) => a.id === id,
  );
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
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      const existing = await accountsRepo.listAccounts(tx, { includeArchived: true });
      const row = await accountsRepo.createAccount(tx, {
        name: d.name,
        type: d.type,
        openingBalance: d.openingBalance,
        openingDate: d.openingDate,
        includeInCashflow: d.includeInCashflow ?? null,
        sortOrder: existing.reduce((m, a) => Math.max(m, a.sortOrder + 1), 0),
        idempotencyKey: d.idempotencyKey,
      });
      return { replayed: row.replayed, result: await accountResult(tx, row.id) };
    });
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, { replayed: out.replayed });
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
    const result = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      await accountsRepo.updateAccount(tx, id, patch);
      return accountResult(tx, id);
    });
    revalidateFinancialPages();
    return ok(result);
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
    const result = await withWriteTransaction(await getDb(), async (tx) => {
      await accountsRepo.setAccountArchived(tx, d.id, d.archived);
      return accountResult(tx, d.id);
    });
    revalidateFinancialPages();
    return ok(result);
  } catch (error) {
    return toErr(error);
  }
}
