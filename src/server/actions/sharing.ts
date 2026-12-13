"use server";

import { ok, type Result } from "@/contracts";
import {
  archivePersonInputSchema,
  createPersonInputSchema,
  deleteCostShareInputSchema,
  linkReimbursementInputSchema,
  linkRefundInputSchema,
  unlinkReimbursementInputSchema,
  unlinkRefundInputSchema,
  upsertCostShareInputSchema,
  type ArchivePersonInput,
  type CostShareVM,
  type DeleteCostShareInput,
  type CreatePersonInput,
  type LinkReimbursementInput,
  type LinkRefundInput,
  type PeopleBalancesVM,
  type PersonRef,
  type RefundStatusVM,
  type UnlinkReimbursementInput,
  type UnlinkRefundInput,
  type UpsertCostShareInput,
} from "@/contracts/wave3/sharing";
import { getDb } from "@/db/client";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { withWriteTransaction } from "@/server/repo/executor";
import * as sharing from "@/server/repo/sharing";

export async function createPerson(input: CreatePersonInput): Promise<Result<PersonRef>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createPersonInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const out = await withWriteTransaction(await getDb(), (tx) =>
      sharing.createPerson(tx, parsed.data.name),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.person, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}

export async function archivePerson(input: ArchivePersonInput): Promise<Result<PersonRef>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(archivePersonInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const person = await withWriteTransaction(await getDb(), (tx) =>
      sharing.archivePerson(tx, parsed.data.id, parsed.data.archived),
    );
    revalidateFinancialPages();
    return ok(person);
  } catch (error) {
    return toErr(error);
  }
}

/** Tạo hoặc sửa bộ chia của một dòng chi. Gửi lại cùng nội dung cho cùng kết quả. */
export async function upsertCostShare(input: UpsertCostShareInput): Promise<Result<CostShareVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(upsertCostShareInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      sharing.upsertCostShare(tx, parsed.data),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.vm, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}

export async function deleteCostShare(
  input: DeleteCostShareInput,
): Promise<Result<{ splitId: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deleteCostShareInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const out = await withWriteTransaction(await getDb(), (tx) =>
      sharing.deleteCostShare(tx, parsed.data.splitId),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok({ splitId: out.splitId }, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}

export async function linkReimbursement(
  input: LinkReimbursementInput,
): Promise<Result<PeopleBalancesVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(linkReimbursementInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      sharing.linkReimbursement(tx, parsed.data),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.balances, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}

export async function unlinkReimbursement(
  input: UnlinkReimbursementInput,
): Promise<Result<PeopleBalancesVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(unlinkReimbursementInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const out = await withWriteTransaction(await getDb(), (tx) =>
      sharing.unlinkReimbursement(tx, parsed.data),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.balances, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}

/** Liên kết hoàn tiền với giao dịch gốc (D13.4). Hoàn từng phần nhiều lần được. */
export async function linkRefund(input: LinkRefundInput): Promise<Result<RefundStatusVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(linkRefundInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      sharing.linkRefund(tx, parsed.data),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.status, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}

export async function unlinkRefund(input: UnlinkRefundInput): Promise<Result<RefundStatusVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(unlinkRefundInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const out = await withWriteTransaction(await getDb(), (tx) =>
      sharing.unlinkRefund(tx, parsed.data),
    );
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.status, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}
