/**
 * Chạy migration trong `drizzle/` lên DB cấu hình bởi TURSO_DATABASE_URL
 * (mặc định `file:./.data/dev.db`). Dùng: `pnpm db:migrate`.
 */
import { loadProjectEnv } from "./lib/load-env";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDb } from "../src/db/create-client";
import { parseDatabaseEnv } from "../src/server/env-schema";

loadProjectEnv();

async function main() {
  const env = parseDatabaseEnv(process.env);
  const target = env.TURSO_DATABASE_URL.startsWith("file:")
    ? env.TURSO_DATABASE_URL
    : env.TURSO_DATABASE_URL.replace(/\/\/.*@/, "//***@");
  console.log(`[migrate] target: ${target}`);
  const db = await createDb({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
  try {
    await migrate(db, { migrationsFolder: "./drizzle" });
    const rows = await db.$client.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    );
    console.log(`[migrate] done. tables: ${rows.rows.map((r) => String(r.name)).join(", ")}`);
  } finally {
    db.$client.close();
  }
}

main().catch((error: unknown) => {
  console.error("[migrate] failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
