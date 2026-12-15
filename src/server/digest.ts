import "server-only";

/**
 * D38: tin tóm tắt hằng tối (cron 21:00) gửi về điện thoại: câu tóm tắt nhận xét hôm nay, khoản
 * phải chi hôm nay/ngày mai, サブスク sắp gia hạn (3 ngày), tỷ giá chạm ngưỡng, thử thách đang chạy.
 */
import { sql } from "drizzle-orm";
import { challengeProgress } from "@/domain/challenges";
import { addDays, parseLocalDate, type LocalDate } from "@/domain/dates";
import { formatMoney, type Currency } from "@/domain/money";
import { renewingSoon } from "@/domain/subscriptions";
import type { PushMessage } from "@/server/push/web-push";
import type { Executor } from "@/server/repo/executor";
import { findReport, reportVM } from "@/server/repo/insights";
import { readSettings } from "@/server/repo/settings";
import {
  buildSubscriptionsVM,
  loadChallengeSpends,
  readChallenges,
  readFxStore,
  readRemittanceSettings,
  writeRemittanceSettings,
} from "@/server/repo/tools";

const MAX_LINES = 6;
const clip = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const dm = (d: LocalDate) => {
  const p = parseLocalDate(d);
  return `${p.day}/${p.month}`;
};

export async function buildDailyDigest(
  ex: Executor,
  today: LocalDate,
): Promise<PushMessage | null> {
  const settings = await readSettings(ex);
  const currency: Currency = settings?.currency ?? "JPY";
  const m = (n: number) => formatMoney(n, currency);
  const lines: string[] = [];

  const report = await findReport(ex, "day", today);
  if (report) lines.push(clip(reportVM(report).analysis.headline));

  const tomorrow = addDays(today, 1);
  const due = await ex.all<{ date: string; label: string; amount: number }>(sql`
    SELECT date, label, amount FROM planned_items
    WHERE status = 'planned' AND direction = 'out' AND date >= ${today} AND date <= ${tomorrow}
    ORDER BY date, amount DESC LIMIT 3
  `);
  for (const d of due) {
    lines.push(
      clip(`${d.date === today ? "Hôm nay" : "Mai"} phải chi: ${d.label} ${m(Number(d.amount))}`),
    );
  }

  const subs = renewingSoon((await buildSubscriptionsVM(ex, today)).items, today, 3);
  if (subs.length > 0) {
    lines.push(
      clip(
        `Sắp gia hạn: ${subs.map((s) => `${s.name} ${m(s.amount)} (${dm(s.nextDate)})`).join(", ")}`,
      ),
    );
  }

  const remit = await readRemittanceSettings(ex);
  if (remit.alertRate !== null && remit.lastAlertDate !== today) {
    const fx = await readFxStore(ex);
    const latest = fx.points[fx.points.length - 1];
    if (latest && latest.rate >= remit.alertRate) {
      lines.push(
        `Tỷ giá 1 ¥ = ${latest.rate.toFixed(2).replace(".", ",")} ₫, đạt mức bạn đặt (${String(remit.alertRate).replace(".", ",")} ₫).`,
      );
      await writeRemittanceSettings(ex, { lastAlertDate: today });
    }
  }

  const challenges = await readChallenges(ex);
  if (challenges.length > 0) {
    const earliest = challenges.reduce<LocalDate>((a, c) => (c.start < a ? c.start : a), today);
    const spends = await loadChallengeSpends(ex, earliest, today);
    for (const c of challenges) {
      const p = challengeProgress(c, spends, today);
      if (p.state !== "active") continue;
      const todayDay = p.days.find((d) => d.date === today);
      lines.push(
        clip(
          todayDay?.status === "broken"
            ? `${c.name}: hôm nay đã chi ${m(todayDay.spent)}, chuỗi đứt. Mai làm lại nhé.`
            : `${c.name}: ngày ${p.dayNumber}/${c.days}, chuỗi ${p.currentStreak} ngày, đã tiết kiệm ~${m(p.savedEstimate)}.`,
        ),
      );
    }
  }

  if (lines.length === 0) return null;
  return {
    title: `Sổ Tiền · tối ${dm(today)}`,
    body: lines.slice(0, MAX_LINES).join("\n"),
    url: "/thong-bao",
    tag: `digest-${today}`,
  };
}
