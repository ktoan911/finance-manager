import "server-only";
import type { AccountsVM } from "@/contracts";
import { requireOwner } from "@/server/auth/require-owner";
import { fixtureAccountsVM } from "@/fixtures";
import { getStubFixture } from "@/server/stubs";

/** Trang Tài khoản: số dư tính đến hết hôm nay (D5). */
export async function getAccounts(): Promise<AccountsVM> {
  await requireOwner();
  // TODO(backend): đọc DB.
  return fixtureAccountsVM(getStubFixture());
}
