import { loadProjectEnv } from "./scripts/lib/load-env";
import { defineConfig } from "drizzle-kit";
import { parseDatabaseEnv } from "./src/server/env-schema";

loadProjectEnv();
const env = parseDatabaseEnv(process.env);

export default defineConfig({
  dialect: "turso",
  // Gom mọi file schema: src/db/schema.ts (dữ liệu) + src/db/auth-schema.ts (worker auth thêm).
  schema: "./src/db/*schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: env.TURSO_DATABASE_URL,
    authToken: env.TURSO_AUTH_TOKEN,
  },
  strict: true,
  verbose: true,
});
