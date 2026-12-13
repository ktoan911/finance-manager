import "server-only";
/**
 * STUB Đợt 3 (frontend): ngữ cảnh cho các query/action tạm dựng VM từ `src/fixtures/ui-wave3.ts`.
 * Không export điểm vào nào. Khi tích hợp, backend thay các file stub và file này bị xóa.
 */
import { err, type Err } from "@/contracts";
import { getDb } from "@/db/client";
import { settingsRepo } from "@/server/repo";
import { getToday } from "@/server/clock";
import type { Wave3FixtureContext } from "@/fixtures/ui-wave3";

export async function wave3FixtureContext(): Promise<Wave3FixtureContext> {
  const row = await settingsRepo.readSettings(await getDb());
  return {
    today: getToday(),
    payDay: row?.payDay ?? 25,
    budgetMode: row?.budgetMode ?? "pay_period",
  };
}

export function notImplemented(what: string): Err {
  return err("NOT_IMPLEMENTED", `${what} chưa sẵn sàng ở bản này. Dữ liệu hiện tại chưa thay đổi.`);
}
