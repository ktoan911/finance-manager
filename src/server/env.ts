import "server-only";
import { parseDatabaseEnv, parseServerEnv, type DatabaseEnv, type ServerEnv } from "./env-schema";

export type { DatabaseEnv, ServerEnv } from "./env-schema";

let cachedServerEnv: ServerEnv | undefined;
let cachedDatabaseEnv: DatabaseEnv | undefined;

/**
 * Env server đầy đủ (D9). Đọc lười để `next build` không cần secret thật;
 * lần gọi đầu tiên sẽ ném lỗi nếu cấu hình sai (gồm AUTH_DEV_LOGIN=1 ở production, D8).
 */
export function getServerEnv(): ServerEnv {
  cachedServerEnv ??= parseServerEnv(process.env);
  return cachedServerEnv;
}

/** Chỉ phần cấu hình DB (không đòi biến auth). */
export function getDatabaseEnv(): DatabaseEnv {
  cachedDatabaseEnv ??= parseDatabaseEnv(process.env);
  return cachedDatabaseEnv;
}
