import "server-only";
/** D38: サブスク, gửi tiền về nhà + tỷ giá, thử thách không chi tiêu. */
import type { ChallengesVM, RemittanceVM, SubscriptionsVM } from "@/contracts/tools";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildChallengesVM, buildRemittanceVM, buildSubscriptionsVM } from "@/server/repo/tools";

export async function getSubscriptions(): Promise<SubscriptionsVM> {
  await requireOwner();
  return buildSubscriptionsVM(await getDb(), getToday());
}

export async function getRemittance(): Promise<RemittanceVM> {
  await requireOwner();
  return buildRemittanceVM(await getDb(), getToday());
}

export async function getChallenges(): Promise<ChallengesVM> {
  await requireOwner();
  return buildChallengesVM(await getDb(), getToday());
}
