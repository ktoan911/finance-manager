import "server-only";
import type { AccountsVM } from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildAccountsVM } from "@/server/repo/views";

/** Trang Tài khoản: số dư tính đến hết hôm nay (D5). */
export async function getAccounts(): Promise<AccountsVM> {
  await requireOwner();
  return buildAccountsVM(await getDb(), getToday());
}
