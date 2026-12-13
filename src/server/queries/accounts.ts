import "server-only";
import type { AccountsVM } from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildAccountsVM, loadDataSet } from "@/server/repo/views";

/** Trang Tài khoản: số dư tính đến hết hôm nay (D5). */
export async function getAccounts(): Promise<AccountsVM> {
  await requireOwner();
  const ds = await loadDataSet(await getDb());
  return buildAccountsVM(ds, getToday());
}
