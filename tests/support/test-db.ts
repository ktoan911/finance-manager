/**
 * DB libSQL mới cho mỗi bộ test (D10): file tạm đã chạy toàn bộ migration trong `drizzle/`.
 * Dùng file tạm thay vì `:memory:` vì transaction của libsql có thể mở kết nối mới.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDb, type Db } from "@/db/create-client";

export interface TestDb {
  db: Db;
  url: string;
  cleanup: () => void;
}

export async function createTestDb(): Promise<TestDb> {
  const dir = mkdtempSync(join(tmpdir(), "so-tien-test-"));
  const url = `file:${join(dir, "test.db")}`;
  const db = await createDb({ url });
  await migrate(db, { migrationsFolder: join(process.cwd(), "drizzle") });
  return {
    db,
    url,
    cleanup: () => {
      db.$client.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
