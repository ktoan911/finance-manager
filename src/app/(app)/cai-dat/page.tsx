import type { Metadata } from "next";
import { SettingsWave3Links } from "@/components/rules/settings-links";
import { AdvisorSettingsSection } from "@/components/settings/advisor-settings-section";
import { PasswordSection } from "@/components/settings/password-section";
import { SettingsView } from "@/components/settings/settings-view";
import { archiveCategory, createCategory, updateCategory } from "@/server/actions/categories";
import { setOwnerPassword } from "@/server/actions/password";
import { changeCurrency, updateSettings } from "@/server/actions/settings";
import { updateAdvisorSettings } from "@/server/actions/advisor-d25b-bridge";
import { getAdvisorSettings } from "@/server/advisor-d25b-bridge";
import { requireOwner } from "@/server/auth/require-owner";
import { getPasswordStatus } from "@/server/queries/password";
import { getSettings } from "@/server/queries/settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cài đặt" };

export default async function SettingsPage() {
  await requireOwner();
  const [vm, passwordStatus, advisorSettings] = await Promise.all([
    getSettings(),
    getPasswordStatus(),
    getAdvisorSettings(),
  ]);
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
      {advisorSettings ? (
        <AdvisorSettingsSection
          settings={advisorSettings}
          categories={vm.categories}
          update={updateAdvisorSettings}
        />
      ) : null}
      <PasswordSection status={passwordStatus} setPassword={setOwnerPassword} />
      <SettingsWave3Links />
    </div>
  );
}
