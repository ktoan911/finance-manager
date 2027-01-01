import type { Metadata } from "next";
import { SettingsWave3Links } from "@/components/rules/settings-links";
import { AdvisorSettingsSection } from "@/components/settings/advisor-settings-section";
import { PasswordSection } from "@/components/settings/password-section";
import { AutomationSettingsSection } from "@/components/settings/automation-settings-section";
import { updateAutomationSettings } from "@/server/actions/automation";
import { getAutomationSettings } from "@/server/queries/automation";
import { WorkCalendarSection } from "@/components/settings/work-calendar-section";
import { readWorkCalendarSheet, updateWorkCalendar } from "@/server/actions/work-calendar";
import { getToday } from "@/server/clock";
import { getWorkCalendar } from "@/server/queries/work-calendar";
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
/** D69: đọc ảnh lịch nghỉ bằng AI chạy trong action của trang này. */
export const maxDuration = 60;
export const metadata: Metadata = { title: "Cài đặt" };

export default async function SettingsPage() {
  await requireOwner();
  const [vm, passwordStatus, advisorSettings, goals, automation, workCalendar] = await Promise.all([
    getSettings(),
    getPasswordStatus(),
    getAdvisorSettings(),
    getGoalsList({ filter: "active" }),
    getAutomationSettings(),
    getWorkCalendar(),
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
      <WorkCalendarSection
        calendar={workCalendar}
        today={getToday()}
        update={updateWorkCalendar}
        readSheet={readWorkCalendarSheet}
      />
      <AdvisorSettingsSection
        settings={advisorSettings}
        categories={vm.categories}
        update={updateAdvisorSettings}
      />
      <AutomationSettingsSection enabled={automation.enabled} update={updateAutomationSettings} />
      <PasswordSection status={passwordStatus} setPassword={setOwnerPassword} />
      <SettingsWave3Links />
      <ResetSection reset={resetAllData} />
    </div>
  );
}
