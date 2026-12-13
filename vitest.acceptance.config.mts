import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Bộ test nghiệm thu Đợt 1 (docs/reviews/w1-acceptance-plan.md). Chạy riêng: `pnpm test:acceptance`.
 * File đuôi `.acc.ts` nên `pnpm test` mặc định (chỉ `*.test.ts`) không chạy chúng.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/support/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/acceptance/**/*.acc.ts"],
    setupFiles: ["tests/acceptance/support/setup.ts"],
    // Mỗi file một process (env APP_FIXED_NOW là toàn cục của process).
    pool: "forks",
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: { TZ: "America/Los_Angeles" },
  },
});
