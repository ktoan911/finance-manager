import { execFileSync } from "node:child_process";

/** Cấu hình dùng chung giữa playwright.config.ts và helper (DB e2e riêng, đồng hồ cố định). */
export const E2E_DB_URL = "file:./.data/e2e.db";
export const E2E_FIXED_NOW = "2026-12-13T03:00:00Z";

/**
 * Nạp lại fixture hư cấu vào DB e2e (`pnpm db:seed --reset`, giữ bảng auth). Gọi ở `beforeAll`
 * của mỗi spec có thao tác ghi để test không phụ thuộc thứ tự chạy.
 */
export function reseed(): void {
  execFileSync("pnpm", ["db:seed", "--reset"], {
    stdio: "pipe",
    env: {
      ...process.env,
      NODE_ENV: "development",
      TURSO_DATABASE_URL: E2E_DB_URL,
      TURSO_AUTH_TOKEN: "",
      APP_FIXED_NOW: E2E_FIXED_NOW,
    },
  });
}
