"use server";
/** STUB (frontend Đợt 3): validate rồi trả NOT_IMPLEMENTED. Backend thay cả file. */
import type { Result } from "@/contracts";
import {
  archivePersonInputSchema,
  createPersonInputSchema,
  deleteCostShareInputSchema,
  linkRefundInputSchema,
  linkReimbursementInputSchema,
  unlinkRefundInputSchema,
  unlinkReimbursementInputSchema,
  upsertCostShareInputSchema,
  type ArchivePersonInput,
  type CostShareVM,
  type CreatePersonInput,
  type LinkRefundInput,
  type LinkReimbursementInput,
  type PersonRef,
  type RefundStatusVM,
  type UnlinkRefundInput,
  type UnlinkReimbursementInput,
  type UpsertCostShareInput,
} from "@/contracts/wave3";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput } from "@/server/action-utils";
import { notImplemented } from "@/server/wave3-stub-support";

export async function createPerson(input: CreatePersonInput): Promise<Result<PersonRef>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createPersonInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Thêm người");
}

export async function archivePerson(input: ArchivePersonInput): Promise<Result<PersonRef>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(archivePersonInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Lưu trữ người");
}

export async function upsertCostShare(input: UpsertCostShareInput): Promise<Result<CostShareVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(upsertCostShareInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Lưu cách chia");
}

export async function deleteCostShare(input: {
  splitId: string;
}): Promise<Result<{ splitId: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deleteCostShareInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Xóa cách chia");
}

export async function linkReimbursement(
  input: LinkReimbursementInput,
): Promise<Result<CostShareVM[]>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(linkReimbursementInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Liên kết khoản nhận lại");
}

export async function unlinkReimbursement(
  input: UnlinkReimbursementInput,
): Promise<Result<CostShareVM[]>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(unlinkReimbursementInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Hủy liên kết");
}

export async function linkRefund(input: LinkRefundInput): Promise<Result<RefundStatusVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(linkRefundInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Ghi khoản hoàn");
}

export async function unlinkRefund(input: UnlinkRefundInput): Promise<Result<RefundStatusVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(unlinkRefundInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Hủy liên kết");
}
