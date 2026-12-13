import type { Metadata } from "next";
import { SettingsWave3Links } from "@/components/rules/settings-links";
import { SettingsView } from "@/components/settings/settings-view";
import { archiveCategory, createCategory, updateCategory } from "@/server/actions/categories";
import { changeCurrency, updateSettings } from "@/server/actions/settings";
import { requireOwner } from "@/server/auth/require-owner";
import { getSettings } from "@/server/queries/settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cài đặt" };

export default async function SettingsPage() {
  await requireOwner();
  const vm = await getSettings();
  return (
    <div className="flex flex-col gap-5">
      <SettingsView
        vm={vm}
        actions={{
          updateSettings,
          createCategory,
          updateCategory,
          archiveCategory,
          changeCurrency,
        }}
      />
      <SettingsWave3Links />
    </div>
  );
}
