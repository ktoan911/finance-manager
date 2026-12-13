import "server-only";
import { getDatabaseEnv } from "@/server/env";
import { createDb, type Db } from "./create-client";

export type { Db } from "./create-client";

let dbPromise: Promise<Db> | undefined;

/** Kết nối DB dùng chung cho toàn ứng dụng (Node.js runtime, D1). */
export function getDb(): Promise<Db> {
  dbPromise ??= (() => {
    const env = getDatabaseEnv();
    return createDb({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
  })();
  return dbPromise;
}
