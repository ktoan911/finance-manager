/**
 * DB libSQL tạm có toàn bộ bảng Đợt 1 + auth + Đợt 2/3, dựng thẳng từ schema TypeScript bằng
 * `drizzle-kit/api` (KHÔNG dùng/sinh file trong `drizzle/`: điều phối sinh migration khi tích hợp).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from "drizzle-kit/api";
import { createDb, type Db } from "@/db/create-client";
import * as authSchema from "@/db/auth-schema";
import * as importSchema from "@/db/import-schema";
import * as planningSchema from "@/db/planning-schema";
import * as schema from "@/db/schema";

export interface Wave23TestDb {
  db: Db;
  /** Thực thi SQL thô (để thử giá trị sai kiểu mà Drizzle không cho viết). */
  exec: (sql: string, args?: (string | number | null)[]) => Promise<unknown>;
  cleanup: () => void;
}

export async function wave23CreateStatements(): Promise<string[]> {
  const empty = await generateSQLiteDrizzleJson({});
  const full = await generateSQLiteDrizzleJson({
    ...schema,
    ...authSchema,
    ...planningSchema,
    ...importSchema,
  });
  return generateSQLiteMigration(empty, full);
}

export async function createWave23TestDb(): Promise<Wave23TestDb> {
  const dir = mkdtempSync(join(tmpdir(), "so-tien-w23-"));
  const db = await createDb({ url: `file:${join(dir, "test.db")}` });
  for (const statement of await wave23CreateStatements()) {
    await db.$client.execute(statement);
  }
  return {
    db,
    exec: (sql, args = []) => db.$client.execute({ sql, args }),
    cleanup: () => {
      db.$client.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
