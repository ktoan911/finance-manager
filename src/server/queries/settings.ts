import "server-only";
import type { AppStatusVM, SettingsVM } from "@/contracts";
import { requireOwner } from "@/server/auth/require-owner";
import { fixtureSettingsVM } from "@/fixtures";
import { getStubFixture } from "@/server/stubs";

/** Trang Cài đặt: ngày lương, chế độ, dự phòng, tầm nhìn dự báo, lịch sử lịch lương, danh mục. */
export async function getSettings(): Promise<SettingsVM> {
  const owner = await requireOwner();
  // TODO(backend): đọc DB.
  return fixtureSettingsVM(getStubFixture(), { email: owner.email, name: owner.name });
}

/** Trạng thái tối thiểu cho layout: đã thiết lập ban đầu chưa (chưa → chuyển tới màn thiết lập). */
export async function getAppStatus(): Promise<AppStatusVM> {
  await requireOwner();
  const fx = getStubFixture();
  // TODO(backend): đọc settings.onboarding_completed (chưa có dòng settings → false).
  return { onboardingCompleted: fx.settings.onboardingCompleted, today: fx.today };
}
