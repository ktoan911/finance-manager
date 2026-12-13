import "server-only";
import type { FormOptionsVM } from "@/contracts";
import { requireOwner } from "@/server/auth/require-owner";
import { fixtureFormOptions } from "@/fixtures";
import { getStubFixture } from "@/server/stubs";

/** Lựa chọn cho form thêm nhanh/bộ lọc: tài khoản, danh mục, quỹ (kèm cờ archived). */
export async function getFormOptions(): Promise<FormOptionsVM> {
  await requireOwner();
  // TODO(backend): đọc DB.
  return fixtureFormOptions(getStubFixture());
}
