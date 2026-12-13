/**
 * Nạp bộ dữ liệu HƯ CẤU (`buildFixture(hôm nay Tokyo)`) vào DB dev. Dùng: `pnpm db:seed [--reset]`.
 * - Từ chối chạy khi NODE_ENV=production hoặc URL không phải file local (trừ khi SEED_ALLOW_REMOTE=1).
 * - DB đã có dữ liệu → dừng, trừ khi có `--reset` (xóa dữ liệu nghiệp vụ, giữ bảng auth).
 * Chạy `pnpm db:migrate` trước. Backend có thể thay bằng seed qua repo thật.
 */
import { sql } from "drizzle-orm";
import { createDb } from "../src/db/create-client";
import * as schema from "../src/db/schema";
import { fixedClock, todayInTokyo } from "../src/domain/dates";
import { buildFixture } from "../src/fixtures/build-fixture";
import { insertFixture } from "../src/fixtures/insert-fixture";
import { parseDatabaseEnv } from "../src/server/env-schema";
import { loadProjectEnv } from "./lib/load-env";

loadProjectEnv();

async function main() {
  const env = parseDatabaseEnv(process.env);
  if (env.NODE_ENV === "production") throw new Error("Không seed ở production");
  if (!env.TURSO_DATABASE_URL.startsWith("file:") && process.env.SEED_ALLOW_REMOTE !== "1") {
    throw new Error("Chỉ seed DB file local (đặt SEED_ALLOW_REMOTE=1 cho Turso dev riêng)");
  }
  const reset = process.argv.includes("--reset");
  const now = process.env.APP_FIXED_NOW;
  const today = todayInTokyo(now ? fixedClock(now) : undefined);
  const fx = buildFixture(today);

  const db = await createDb({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
  try {
    const existing = await db.select({ n: sql<number>`count(*)` }).from(schema.accounts);
    if ((existing[0]?.n ?? 0) > 0 && !reset) {
      console.log("[seed] DB đã có dữ liệu; chạy lại với --reset để nạp lại fixture.");
      return;
    }
    await insertFixture(db, fx, { reset });
    console.log(
      `[seed] today=${today}: ${fx.accounts.length} tài khoản, ${fx.categories.length} danh mục, ` +
        `${fx.transactions.length} giao dịch, ${fx.plannedItems.length} kế hoạch, ` +
        `${fx.budgetPeriods.length} kỳ, ${fx.budgetMovements.length} movement.`,
    );
  } finally {
    db.$client.close();
  }
}

main().catch((error: unknown) => {
  console.error("[seed] failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
