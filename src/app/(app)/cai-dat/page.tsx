import type { Metadata } from "next";
import { SettingsWave3Links } from "@/components/rules/settings-links";
import { AdvisorSettingsSection } from "@/components/settings/advisor-settings-section";
import { PasswordSection } from "@/components/settings/password-section";
import { ResetSection } from "@/components/settings/reset-section";
import { SettingsView } from "@/components/settings/settings-view";
import { archiveCategory, createCategory, updateCategory } from "@/server/actions/categories";
import { setOwnerPassword } from "@/server/actions/password";
import { resetAllData } from "@/server/actions/reset";
import { changeCurrency, updateSettings } from "@/server/actions/settings";
import { updateAdvisorSettings } from "@/server/actions/advisor";
import { getAdvisorSettings } from "@/server/queries/advisor";
import { requireOwner } from "@/server/auth/require-owner";
import { getGoalsList } from "@/server/queries/goals";
import { getPasswordStatus } from "@/server/queries/password";
import { getSettings } from "@/server/queries/settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cài đặt" };

export default async function SettingsPage() {
  await requireOwner();
  const [vm, passwordStatus, advisorSettings, goals] = await Promise.all([
    getSettings(),
    getPasswordStatus(),
    getAdvisorSettings(),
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
      <AdvisorSettingsSection
        settings={advisorSettings}
        categories={vm.categories}
        update={updateAdvisorSettings}
      />
      <PasswordSection status={passwordStatus} setPassword={setOwnerPassword} />
      <SettingsWave3Links />
      <ResetSection reset={resetAllData} />
    </div>
  );
}
