import { defineConfig, devices } from "@playwright/test";
import { E2E_FIXED_NOW } from "./e2e/helpers/db";

/**
 * E2E Đợt 3 (frontend): chỉ chạy `e2e/wave3-*.spec.ts` trên cổng riêng (mặc định 3700, đổi bằng
 * `E2E_PORT`) để không đụng server e2e Đợt 1 (3200/3201). DB `.data/e2e.db` của worktree này.
 * Chạy: `pnpm exec playwright test -c playwright.w3.config.ts`.
 * Ảnh chụp: `SCREENSHOTS=1 pnpm exec playwright test -c playwright.w3.config.ts --grep @screenshots`.
 */
const PORT = Number(process.env.E2E_PORT ?? 3700);
const shared = { locale: "vi-VN", timezoneId: "Asia/Tokyo" };

export default defineConfig({
  testDir: "e2e",
  testMatch: /wave3-.*\.spec\.ts/,
  outputDir: "test-results/w3",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: { trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        ...shared,
        baseURL: `http://127.0.0.1:${PORT}`,
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
      },
    },
    {
      name: "mobile",
      use: {
        ...devices["Desktop Chrome"],
        ...shared,
        baseURL: `http://127.0.0.1:${PORT}`,
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: `node -e "require('fs').rmSync('.data/e2e.db',{force:true})" && pnpm db:migrate && pnpm db:seed --reset && pnpm exec next dev -H 127.0.0.1 -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}/login`,
    timeout: 180_000,
    reuseExistingServer: !process.env.CI,
    env: {
      TURSO_DATABASE_URL: "file:./.data/e2e.db",
      TURSO_AUTH_TOKEN: "",
      BETTER_AUTH_SECRET: "e2e-only-secret-not-for-production-0123456789",
      GOOGLE_CLIENT_ID: "e2e-placeholder.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "e2e-placeholder",
      OWNER_EMAIL: "owner@example.test",
      NODE_ENV: "development",
      BETTER_AUTH_URL: `http://127.0.0.1:${PORT}`,
      AUTH_DEV_LOGIN: "1",
      APP_FIXED_NOW: E2E_FIXED_NOW,
    },
  },
});
