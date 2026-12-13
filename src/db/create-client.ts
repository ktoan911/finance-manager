/**
 * Tạo kết nối libSQL + Drizzle. Thuần (không `server-only`) để dùng được trong script và test;
 * code ứng dụng dùng `getDb()` ở `src/db/client.ts`.
 */
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";

export type DbSchema = typeof schema;
export type Db = LibSQLDatabase<DbSchema> & { $client: Client };

export interface DbConfig {
  /** `file:./.data/dev.db`, `:memory:`, `file::memory:` hoặc `libsql://…` (Turso). */
  url: string;
  authToken?: string | undefined;
}

/** Tạo thư mục cha cho URL `file:` tương đối/tuyệt đối (ví dụ `.data/`). */
export function ensureLocalDbDirectory(url: string): void {
  if (!url.startsWith("file:") || url.includes(":memory:")) return;
  const path = url.slice("file:".length).split("?")[0] ?? "";
  // Chỉ có ý nghĩa với DB file local (dev/test); bỏ qua khi Turbopack trace file của bản build.
  if (path) mkdirSync(dirname(resolve(/*turbopackIgnore: true*/ path)), { recursive: true });
}

export async function createDb(config: DbConfig): Promise<Db> {
  ensureLocalDbDirectory(config.url);
  const client = createClient({ url: config.url, authToken: config.authToken });
  // SQLite chỉ kiểm khóa ngoại khi bật pragma (mỗi kết nối).
  await client.execute("PRAGMA foreign_keys = ON");
  return drizzle(client, { schema }) as Db;
}
