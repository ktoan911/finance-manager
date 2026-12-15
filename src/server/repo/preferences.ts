/** D34: đọc/ghi tùy chọn giao diện (`app_preferences`). */
import { eq } from "drizzle-orm";
import { PREFERENCE_KEYS, type PreferenceKey, type PreferencesVM } from "@/contracts/preferences";
import { appPreferences } from "@/db/preferences-schema";
import type { Executor } from "./executor";

const isKey = (k: string): k is PreferenceKey => (PREFERENCE_KEYS as readonly string[]).includes(k);

export async function readPreferences(ex: Executor): Promise<PreferencesVM> {
  const rows = await ex.select().from(appPreferences);
  const out: PreferencesVM = {};
  for (const r of rows) {
    if (!isKey(r.key)) continue;
    try {
      out[r.key] = JSON.parse(r.value) as unknown;
    } catch {
      // Dòng hỏng: coi như chưa đặt.
    }
  }
  return out;
}

export async function writePreference(
  ex: Executor,
  key: PreferenceKey,
  value: unknown,
): Promise<void> {
  if (value === null) {
    await ex.delete(appPreferences).where(eq(appPreferences.key, key));
    return;
  }
  const json = JSON.stringify(value);
  await ex
    .insert(appPreferences)
    .values({ key, value: json, updatedAt: Date.now() })
    .onConflictDoUpdate({
      target: appPreferences.key,
      set: { value: json, updatedAt: Date.now() },
    });
}
