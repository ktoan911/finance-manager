/**
 * D37: Vercel chạy script này trước `next build` (script `vercel-build`). Chỉ deploy Production
 * (`VERCEL_ENV=production`, nhánh main) mới migrate Turso production; Preview/local bỏ qua để
 * nhánh develop không đụng DB thật. Migration lỗi → build lỗi → bản đang chạy giữ nguyên.
 */
import { spawnSync } from "node:child_process";

if (process.env.VERCEL_ENV !== "production") {
  console.log(`[vercel-migrate] bỏ qua (VERCEL_ENV=${process.env.VERCEL_ENV ?? "không có"})`);
  process.exit(0);
}

const res = spawnSync("tsx", ["scripts/migrate.ts"], { stdio: "inherit", shell: false });
process.exit(res.status ?? 1);
