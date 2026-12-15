import type { Metadata } from "next";
import { ChallengesView } from "@/components/tools/challenges-view";
import { createChallenge, deleteChallenge, endChallenge } from "@/server/actions/tools";
import { requireOwner } from "@/server/auth/require-owner";
import { getChallenges } from "@/server/queries/tools";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Thử thách" };

/** D38: thử thách không chi tiêu. */
export default async function ChallengesPage() {
  await requireOwner();
  const vm = await getChallenges();
  return <ChallengesView vm={vm} actions={{ createChallenge, endChallenge, deleteChallenge }} />;
}
