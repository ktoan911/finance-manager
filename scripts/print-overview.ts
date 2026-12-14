/**
 * In `OverviewVM` THẬT dọc từ DB (cùng hàm dựng với query `getOverview`, bỏ qua cổng đăng nhập vì
 * chạy cục bộ). Dùng: `pnpm db:overview [--json]` sau `pnpm db:migrate && pnpm db:seed --reset`.
 * Chỉ đọc; từ chối URL không phải local giống seed.
 */
import { createDb } from "../src/db/create-client";
import { fixedClock, formatRangeVi, todayInTokyo } from "../src/domain/dates";
import { formatYen } from "../src/domain/money";
import { advanceSummaryText, buildOverviewVM } from "../src/server/repo/views";
import { parseDatabaseEnv } from "../src/server/env-schema";
import { loadProjectEnv } from "./lib/load-env";
import { isLocalDatabaseUrl, redactUrl } from "./lib/seed-guard";

loadProjectEnv();

async function main() {
  const env = parseDatabaseEnv(process.env);
  if (!isLocalDatabaseUrl(env.TURSO_DATABASE_URL) && !process.argv.includes("--allow-remote-dev")) {
    throw new Error("Chỉ đọc DB local (thêm --allow-remote-dev cho Turso dev riêng)");
  }
  const now = process.env.APP_FIXED_NOW;
  const today = todayInTokyo(now ? fixedClock(now) : undefined);
  const db = await createDb({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
  try {
    const vm = await buildOverviewVM(db, today);
    if (process.argv.includes("--json")) {
      console.log(JSON.stringify(vm, null, 2));
      return;
    }
    const b = vm.budget;
    console.log(`[overview] DB: ${redactUrl(env.TURSO_DATABASE_URL)} · hôm nay ${vm.today}`);
    console.log(
      `Kỳ: ${vm.period.label} · ngày lương kế ${vm.nextPayday} (còn ${vm.daysUntilPayday} ngày)`,
    );
    console.log(`Còn tiêu được đến kỳ lương: ${formatYen(vm.headline.availableUntilPayday)}`);
    console.log(`Số dư hiện tại:             ${formatYen(vm.headline.currentBalance)}`);
    console.log(
      `Số dư thấp nhất dự kiến:    ${formatYen(vm.headline.lowestProjected.balance)} (${vm.headline.lowestProjected.date})`,
    );
    console.log(
      `Đã chi ${vm.spending.range.label}: ${formatYen(vm.spending.thisPeriod.current)} ` +
        `(kỳ trước cùng mốc ${formatYen(vm.spending.thisPeriod.previous)})`,
    );
    console.log(
      `Ngân sách ${b.period.label} [${b.period.status}${b.isPreview ? ", xem trước" : ""}]: ` +
        `hạn mức ${formatYen(b.totals.adjustedLimit)}, đã chi ${formatYen(b.totals.spent)}, ` +
        `còn ${formatYen(b.totals.remaining)}, vượt ${b.overspentCount} danh mục`,
    );
    for (const l of b.lines) {
      console.log(
        `  - ${l.category.name.padEnd(14)} base ${formatYen(l.base).padStart(9)} · ` +
          `sau điều chỉnh ${formatYen(l.adjustedLimit).padStart(9)} · ` +
          `đã chi ${formatYen(l.spent).padStart(9)} · còn ${formatYen(l.remaining).padStart(9)} [${l.status}]`,
      );
    }
    const line = advanceSummaryText(vm.advanceSummary, "JPY"); // script nội bộ, log theo ¥
    console.log(
      line
        ? `${line}  (kỳ sau ${vm.advanceSummary ? formatRangeVi(vm.advanceSummary.nextPeriod) : ""})`
        : "Không có khoản ứng kỳ sau.",
    );
    if (vm.shortfall) {
      console.log(`Thiếu hụt ${formatYen(vm.shortfall.amount)} ngày ${vm.shortfall.date}`);
    }
  } finally {
    db.$client.close();
  }
}

main().catch((error: unknown) => {
  console.error("[overview] failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
