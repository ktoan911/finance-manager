/**
 * Nạp bộ dữ liệu HƯ CẤU `buildFixture(hôm nay Tokyo)` vào DB dev. Dùng: `pnpm db:seed [--reset]`.
 *
 * An toàn (xem `scripts/lib/seed-guard.ts`):
 * - Từ chối khi NODE_ENV=production hoặc URL chứa "prod".
 * - DB không phải local (file:/localhost) chỉ chạy khi có `--allow-remote-dev` VÀ `SEED_CONFIRM=dev`.
 * - DB đã có dữ liệu → dừng, trừ khi `--reset` (xóa dữ liệu nghiệp vụ, giữ bảng auth; mở khóa
 *   trigger "chỉ thêm" của sổ cái chỉ trong transaction reset).
 * Chạy `pnpm db:migrate` trước. `APP_FIXED_NOW` (dev) cố định "hôm nay".
 */
import { sql } from "drizzle-orm";
import { createDb } from "../src/db/create-client";
import * as schema from "../src/db/schema";
import { fixedClock, todayInTokyo } from "../src/domain/dates";
import { buildFixture } from "../src/fixtures/build-fixture";
import { insertFixture } from "../src/fixtures/insert-fixture";
import { deleteWave3Data, insertWave3Fixture } from "../src/fixtures/seed-wave3";
import { withWriteTransaction } from "../src/server/repo/executor";
import { parseDatabaseEnv } from "../src/server/env-schema";
import { loadProjectEnv } from "./lib/load-env";
import { checkSeedTarget, redactUrl } from "./lib/seed-guard";

loadProjectEnv();

async function main() {
  const env = parseDatabaseEnv(process.env);
  const guard = checkSeedTarget({
    nodeEnv: process.env.NODE_ENV,
    url: env.TURSO_DATABASE_URL,
    argv: process.argv.slice(2),
    seedConfirm: process.env.SEED_CONFIRM,
  });
  if (!guard.ok) throw new Error(guard.reason);

  const now = process.env.APP_FIXED_NOW;
  const today = todayInTokyo(now ? fixedClock(now) : undefined);
  const fx = buildFixture(today);
  console.log(
    `[seed] target: ${redactUrl(env.TURSO_DATABASE_URL)}${guard.remote ? " (remote dev)" : ""}`,
  );

  const db = await createDb({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
  try {
    const existing = await db.select({ n: sql<number>`count(*)` }).from(schema.accounts);
    if ((existing[0]?.n ?? 0) > 0 && !guard.reset) {
      console.log("[seed] DB đã có dữ liệu; chạy lại với --reset để nạp lại fixture.");
      return;
    }
    // Bảng Đợt 3 tham chiếu tài khoản/danh mục nên phải xóa trước khi reset dữ liệu Đợt 1.
    if (guard.reset) await withWriteTransaction(db, deleteWave3Data);
    await insertFixture(db, fx, { reset: guard.reset });
    await insertWave3Fixture(db, fx);
    console.log(
      `[seed] today=${today}${guard.reset ? " (reset)" : ""}: ${fx.accounts.length} tài khoản, ` +
        `${fx.categories.length} danh mục, ${fx.transactions.length} giao dịch, ` +
        `${fx.plannedItems.length} kế hoạch, ${fx.budgetPeriods.length} kỳ, ` +
        `${fx.budgetMovements.length} movement; Đợt 3: 1 hồ sơ nhập, 3 quy tắc, 2 ngưỡng, 1 đối soát.`,
    );
  } finally {
    db.$client.close();
  }
}

main().catch((error: unknown) => {
  console.error("[seed] failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
