import "server-only";
/** D34: tùy chọn giao diện của chủ sổ (thay localStorage). */
import type { PreferencesVM } from "@/contracts/preferences";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { readPreferences } from "@/server/repo/preferences";

export async function getPreferences(): Promise<PreferencesVM> {
  await requireOwner();
  return readPreferences(await getDb());
}
