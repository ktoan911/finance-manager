import type { Metadata } from "next";
import { SettingsWave3Links } from "@/components/rules/settings-links";
import { PasswordSection } from "@/components/settings/password-section";
import { SettingsView } from "@/components/settings/settings-view";
import { archiveCategory, createCategory, updateCategory } from "@/server/actions/categories";
import { setOwnerPassword } from "@/server/actions/password";
import { changeCurrency, updateSettings } from "@/server/actions/settings";
import { requireOwner } from "@/server/auth/require-owner";
import { getGoalsList } from "@/server/queries/goals";
import { getPasswordStatus } from "@/server/queries/password";
import { getSettings } from "@/server/queries/settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cài đặt" };

export default async function SettingsPage() {
  await requireOwner();
  const [vm, passwordStatus, goals] = await Promise.all([
    getSettings(),
    getPasswordStatus(),
    getGoalsList({ filter: "active" }),
  ]);
  return (
    <div className="flex flex-col gap-5">
      <SettingsView
        vm={vm}
        goals={goals.goals.map((g) => ({ id: g.id, name: g.name }))}
        actions={{
          updateSettings,
          createCategory,
          updateCategory,
          archiveCategory,
          changeCurrency,
        }}
      />
      <PasswordSection status={passwordStatus} setPassword={setOwnerPassword} />
      <SettingsWave3Links />
    </div>
  );
}
