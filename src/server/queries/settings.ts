import "server-only";
import type { AppStatusVM, SettingsVM } from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { settingsRepo } from "@/server/repo";
import { buildSettingsVM, loadDataSet } from "@/server/repo/views";

/** Trang Cài đặt: ngày lương, chế độ, dự phòng, tầm nhìn dự báo, lịch sử lịch lương, danh mục. */
export async function getSettings(): Promise<SettingsVM> {
  const owner = await requireOwner();
  const ds = await loadDataSet(await getDb());
  return buildSettingsVM(ds, getToday(), { email: owner.email, name: owner.name });
}

/** Trạng thái tối thiểu cho layout: đã thiết lập ban đầu chưa (chưa → chuyển tới màn thiết lập). */
export async function getAppStatus(): Promise<AppStatusVM> {
  await requireOwner();
  const row = await settingsRepo.readSettings(await getDb());
  return { onboardingCompleted: row?.onboardingCompleted ?? false, today: getToday() };
}
