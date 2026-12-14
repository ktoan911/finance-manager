"use server";

import { ok, type Result } from "@/contracts";
import {
  listJarsInputSchema,
  transferBetweenJarsInputSchema,
  undoJarTransferInputSchema,
  type JarListVM,
  type JarTransferResult,
  type ListJarsInput,
  type TransferBetweenJarsInput,
  type UndoJarTransferInput,
} from "@/contracts/jars";
import { getDb } from "@/db/client";
import {
  DryRunRollback,
  revalidateFinancialPages,
  runDry,
  withMoneyWriteTransaction,
} from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo";
import * as jarsRepo from "@/server/repo/jars";

/** D29: danh sách hũ + số chuyển đi được (chỉ đọc; hộp thoại và trợ lý AI dùng). */
export async function listJars(input: ListJarsInput = {}): Promise<Result<JarListVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(listJarsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    return ok(await jarsRepo.getJarList(await getDb(), parsed.data.periodStart ?? getToday()));
  } catch (error) {
    return toErr(error);
  }
}

/**
 * D29 "Chuyển giữa các hũ": danh mục / Chưa phân bổ / quỹ ↔ nhau, nguyên tử, không vượt số khả
 * dụng của hũ nguồn. Idempotent theo `idempotencyKey`; `dryRun` để xem trước.
 */
export async function transferBetweenJars(
  input: TransferBetweenJarsInput,
): Promise<Result<JarTransferResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(transferBetweenJarsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const write = {
      transferId: d.idempotencyKey,
      anchor: d.periodStart ?? getToday(),
      from: d.from,
      to: d.to,
      amount: d.amount,
      note: d.reason,
    };
    const db = await getDb();
    type Out = Awaited<ReturnType<typeof jarsRepo.transferBetweenJars>>;
    const out = d.dryRun
      ? await runDry<Out>(() =>
          withMoneyWriteTransaction(db, d, async (tx) => {
            const r = await jarsRepo.transferBetweenJars(tx, write);
            throw new DryRunRollback<Out>({
              result: { ...r.result, movementIds: [] },
              replayed: false,
            });
          }),
        )
      : await withMoneyWriteTransaction(db, d, (tx) => jarsRepo.transferBetweenJars(tx, write));
    if (!d.dryRun && !out.replayed) revalidateFinancialPages();
    return ok(out.result, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}

/** Hoàn tác một lần chuyển hũ (đảo mọi chân). Hoàn tác lại → `replayed: true`. */
export async function undoJarTransfer(
  input: UndoJarTransferInput,
): Promise<Result<JarTransferResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(undoJarTransferInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const out = await withWriteTransaction(await getDb(), (tx) =>
      jarsRepo.undoJarTransfer(tx, {
        transferId: parsed.data.transferId,
        note: parsed.data.reason,
      }),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}
