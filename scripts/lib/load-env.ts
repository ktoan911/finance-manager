/**
 * Nạp `.env*` theo đúng thứ tự của Next.js (.env.local, .env.development…) cho script CLI.
 * `@next/env` là CJS: import namespace rồi lấy `default` nếu có để chạy được cả ESM (tsx) lẫn CJS (drizzle-kit).
 */
import * as nextEnvModule from "@next/env";

type NextEnv = typeof nextEnvModule;
const nextEnv: NextEnv =
  (nextEnvModule as unknown as { default?: NextEnv }).default ?? (nextEnvModule as NextEnv);

export function loadProjectEnv(dir: string = process.cwd()): void {
  nextEnv.loadEnvConfig(dir, process.env.NODE_ENV !== "production", {
    info: () => {},
    error: console.error,
  });
}
