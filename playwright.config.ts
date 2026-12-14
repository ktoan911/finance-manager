import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";
import { E2E_DB_URL, E2E_FIXED_NOW } from "./e2e/helpers/db";

/**
 * E2E Sổ Tiền (D10). Chạy `pnpm test:e2e`.
 * - Dự án desktop (1440×900) và mobile (390×844) chạy trên `next dev` với đăng nhập dev (D8),
 *   DB riêng `.data/e2e.db` (migrate + seed fixture khi khởi động, mỗi spec nạp lại bằng `reseed()`)
 *   và "bây giờ" cố định (`APP_FIXED_NOW`) để dữ liệu xác định.
 * - Dự án `prod-csp` chạy trên bản build (`next start`, NODE_ENV=production) để kiểm CSP nonce;
 *   chỉ bật khi đã có `.next/BUILD_ID` (chạy `pnpm build` trước).
 * - Ảnh chụp tài liệu: `SCREENSHOTS=1 pnpm test:e2e --grep @screenshots` → docs/screenshots/.
 */
/**
 * Cổng: `E2E_PORT` / `E2E_PROD_PORT`, mặc định suy từ đường dẫn worktree (4300–5298) để các
 * worktree chạy song song không đụng nhau. Chỉ dùng lại server đang chạy khi `E2E_REUSE=1`.
 */
function defaultPort(offset: number): number {
  let h = 0;
  for (const ch of process.cwd()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return 4300 + (h % 500) * 2 + offset;
}
const DEV_PORT = Number(process.env.E2E_PORT) || defaultPort(0);
const PROD_PORT = Number(process.env.E2E_PROD_PORT) || defaultPort(1);
const REUSE = process.env.E2E_REUSE === "1";
const FIXED_NOW = E2E_FIXED_NOW;
const hasBuild = existsSync(".next/BUILD_ID");

const commonEnv = {
  TURSO_DATABASE_URL: E2E_DB_URL,
  TURSO_AUTH_TOKEN: "",
  BETTER_AUTH_SECRET: "e2e-only-secret-not-for-production-0123456789",
  GOOGLE_CLIENT_ID: "e2e-placeholder.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "e2e-placeholder",
  OWNER_EMAIL: "owner@example.test",
  // E2E không bao giờ gọi AI thật (tốn quota, kết quả không ổn định): chuỗi rỗng ghi đè key
  // trong .env.local của máy dev; app hiện nhận xét theo luật như khi chưa bật AI.
  AI_PROVIDER: "",
  GROQ_API_KEY: "",
  CLOUDFLARE_ACCOUNT_ID: "",
  CLOUDFLARE_AI_API_TOKEN: "",
};

const shared = {
  locale: "vi-VN",
  timezoneId: "Asia/Tokyo",
};

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop",
      testIgnore: /csp\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        ...shared,
        baseURL: `http://127.0.0.1:${DEV_PORT}`,
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
      },
    },
    {
      name: "mobile",
      testIgnore: /csp\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        ...shared,
        baseURL: `http://127.0.0.1:${DEV_PORT}`,
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
      },
    },
    ...(hasBuild
      ? [
          {
            name: "prod-csp",
            testMatch: /csp\.spec\.ts/,
            use: {
              ...devices["Desktop Chrome"],
              ...shared,
              baseURL: `http://127.0.0.1:${PROD_PORT}`,
            },
          },
        ]
      : []),
  ],
  webServer: [
    {
      command: `node -e "require('fs').rmSync('.data/e2e.db',{force:true})" && pnpm db:migrate && pnpm db:seed --reset && pnpm exec next dev -H 127.0.0.1 -p ${DEV_PORT}`,
      url: `http://127.0.0.1:${DEV_PORT}/login`,
      timeout: 180_000,
      reuseExistingServer: REUSE,
      env: {
        ...commonEnv,
        NODE_ENV: "development",
        BETTER_AUTH_URL: `http://127.0.0.1:${DEV_PORT}`,
        AUTH_DEV_LOGIN: "1",
        APP_FIXED_NOW: FIXED_NOW,
      },
    },
    ...(hasBuild
      ? [
          {
            command: `pnpm exec next start -H 127.0.0.1 -p ${PROD_PORT}`,
            url: `http://127.0.0.1:${PROD_PORT}/login`,
            timeout: 120_000,
            reuseExistingServer: REUSE,
            env: {
              ...commonEnv,
              NODE_ENV: "production",
              BETTER_AUTH_URL: `http://127.0.0.1:${PROD_PORT}`,
              AUTH_DEV_LOGIN: "0",
              // Chuỗi rỗng = chưa đặt với kiểm tra env lúc boot (emptyToUndefined), nhưng vẫn
              // ghi đè giá trị trong .env.local nếu máy dev có.
              APP_FIXED_NOW: "",
            },
          },
        ]
      : []),
  ],
});
