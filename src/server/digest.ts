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
import { todayAllowance } from "@/lib/ui/daily-allowance";
import { buildAutomationVM } from "@/server/repo/automation";
import { readReturnPlan } from "@/server/repo/return-plan";
import { buildVnPotVM } from "@/server/repo/vn-pot";
import { RETURN_CHECKLIST, checklistDueDate } from "@/domain/return-plan";
import { buildOverviewVM } from "@/server/repo/views";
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

  // D51 · C1: tài khoản sắp thiếu tiền khi bị trừ tự động (việc gấp, đứng đầu).
  try {
    const auto = await buildAutomationVM(ex, today);
    for (const w of auto.debitWarnings.slice(0, 2)) {
      lines.push(
        clip(
          `Cảnh báo: ${w.accountName} thiếu ${m(w.shortBy)} ngày ${dm(w.date)} (${w.dueLabel})${w.suggestFrom ? `, chuyển từ ${w.suggestFrom.accountName}` : ""}.`,
        ),
      );
    }
    // E3: cuối tháng tổng kết phí.
    if (auto.fees && addDays(today, 1).slice(0, 7) !== today.slice(0, 7)) {
      lines.push(
        `Phí ATM, chuyển khoản tháng này: ${m(auto.fees.total)} (${auto.fees.count} lần).`,
      );
    }
  } catch {
    // Thiếu dòng tự động không chặn bản tin.
  }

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

/**
 * D51 · E1: bản tin sáng (cron 8:00 giờ Tokyo): còn tiêu được hôm nay, khoản trừ hôm nay/mai,
 * cảnh báo thiếu tiền, tỷ giá tốt, tiền chi hộ chưa đòi, đối soát nhanh tới hạn. Tắt ở Cài đặt →
 * Tự động thì không gửi.
 */
export async function buildMorningDigest(
  ex: Executor,
  today: LocalDate,
  /** D54: các khoản định kỳ cron vừa tự ghi sáng nay. */
  opts: { autoRecorded?: readonly { name: string; amount: number }[] } = {},
): Promise<PushMessage | null> {
  const auto = await buildAutomationVM(ex, today);
  const settings = await readSettings(ex);
  const currency: Currency = settings?.currency ?? "JPY";
  const m = (n: number) => formatMoney(n, currency);
  const recordedLine =
    opts.autoRecorded && opts.autoRecorded.length > 0
      ? clip(
          `Đã tự ghi: ${opts.autoRecorded.map((r) => `${r.name} ${m(r.amount)}`).join(", ")}. Sai thì mở Giao dịch để sửa/xóa.`,
          160,
        )
      : null;
  if (!auto.enabled.morningBrief) {
    // Tắt bản tin sáng vẫn báo khoản vừa tự ghi (tiền đã vào sổ, cần biết để kiểm).
    return recordedLine
      ? {
          title: `Sổ Tiền · ${dm(today)}`,
          body: recordedLine,
          url: "/giao-dich",
          tag: `auto-${today}`,
        }
      : null;
  }
  const lines: string[] = [];

  const ov = await buildOverviewVM(ex, today);
  const t = todayAllowance({
    lines: ov.budget.isPreview ? null : ov.budget.lines,
    spentToday: new Map(ov.spentToday.map((x) => [x.categoryId, x.amount])),
    available: ov.headline.availableUntilPayday,
    today,
    endExclusive: ov.budget.isPreview ? ov.nextPayday : ov.budget.period.endExclusive,
    currency,
  });
  lines.push(
    t.todayBudget > 0
      ? `Hôm nay tiêu được ${m(t.leftToday)}${t.fromTomorrow !== null ? `, còn ${t.days - 1} ngày tới hết kỳ` : ""}.`
      : "Ngân sách chi hằng ngày kỳ này đã hết, cân nhắc trước khi tiêu.",
  );
  if (recordedLine) lines.push(recordedLine);

  const todayDue = auto.dueSoon.filter((d) => d.date === today);
  if (todayDue.length > 0) {
    lines.push(
      clip(
        `Hôm nay trừ: ${todayDue
          .slice(0, 3)
          .map((d) => `${d.label} ${m(d.amount)}${d.overdue ? " (quá hạn)" : ""}`)
          .join(", ")}`,
      ),
    );
  }
  for (const w of auto.debitWarnings.slice(0, 2)) {
    lines.push(
      clip(
        `Cảnh báo: ${w.accountName} thiếu ${m(w.shortBy)} ngày ${dm(w.date)} (${w.dueLabel})${w.suggestFrom ? `, chuyển từ ${w.suggestFrom.accountName}` : ""}.`,
      ),
    );
  }
  // D55: nhắc sổ đáo hạn trước 7, 3, 1 ngày, đúng ngày, rồi mỗi tuần nếu chưa rút.
  for (const b of auto.maturing) {
    const d = b.daysLeft;
    const name = /^sổ/i.test(b.name) ? b.name : `Sổ ${b.name}`;
    if (![7, 3, 1, 0].includes(d) && !(d < 0 && d % 7 === 0)) continue;
    lines.push(
      clip(
        d > 0
          ? `${name} đáo hạn ${dm(b.maturityDate)} (còn ${d} ngày): nhận ${m(b.payoutAtMaturity)}, lãi ${m(b.interest)}.`
          : d === 0
            ? `${name} đáo hạn hôm nay: nhận ${m(b.payoutAtMaturity)}. Mở Tiết kiệm để tái tục hoặc rút.`
            : `${name} đã đáo hạn ${dm(b.maturityDate)} mà chưa rút/tái tục.`,
        160,
      ),
    );
  }
  // D56: việc trước khi về nước tới hạn hôm nay.
  try {
    const plan = await readReturnPlan(ex);
    if (plan.returnDate && plan.returnDate >= today) {
      const dueToday = RETURN_CHECKLIST.filter(
        (c) => !plan.done.includes(c.id) && checklistDueDate(plan.returnDate!, c) === today,
      );
      if (dueToday.length > 0)
        lines.push(
          clip(`Về nước: hôm nay nên làm ${dueToday.map((c) => c.title).join("; ")}.`, 160),
        );
    }
  } catch {
    // Không chặn bản tin.
  }
  if (auto.remittance?.good) {
    const r = auto.remittance;
    lines.push(clip(`Gửi về nhà: ${r.headline}`, 160));
    if (!r.payLate && r.plannedRecipient)
      lines.push(clip(`Lệnh tháng này gửi cho ${r.plannedRecipient} (lịch 扶養控除).`, 160));
    // D58: ngưỡng tỷ giá dịch vụ để chỉ cần so một con số trên app dịch vụ.
    const rateFmt = (n: number) => n.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
    if (!r.payLate && r.threshold && r.rate)
      lines.push(
        clip(
          `${r.service} báo từ ${rateFmt(r.threshold)} ₫ trở lên thì chuyển luôn (giá giữa ${rateFmt(r.rate)}).`,
          160,
        ),
      );
    if (r.funds && r.funds.short > 0)
      lines.push(
        clip(
          `${r.funds.accountName} chỉ còn ${m(r.funds.lowest)} sau các khoản sắp trừ, thiếu ${m(r.funds.short)} cho lệnh ${m(r.funds.need)} (gồm phí).`,
          160,
        ),
      );
  }
  if (today.endsWith("-01"))
    for (const note of (auto.remittance?.dependentNotes ?? []).slice(0, 3))
      lines.push(clip(note, 160));
  // D57: tiền ở quê — báo cuối tháng (ngày 1) và nhắc các lần gửi tới kỳ đáo hạn.
  if (currency === "JPY") {
    try {
      const pot = await buildVnPotVM(ex, today);
      const vnd = (n: number) => `${new Intl.NumberFormat("vi-VN").format(Math.round(n))} ₫`;
      const prev = pot.ledger.months.at(-2);
      if (today.endsWith("-01") && prev)
        lines.push(
          clip(
            `Tiền ở quê cuối tháng ${prev.month.slice(5)}/${prev.month.slice(0, 4)}: ${vnd(prev.closing)} (lãi tháng ${vnd(prev.interest)}).`,
            160,
          ),
        );
      const due = pot.ledger.tranches.filter((t) => t.daysLeft === 7 || t.daysLeft === 0);
      for (const t of due.slice(0, 2))
        lines.push(
          clip(
            `Khoản gửi ngày ${dm(t.startDate)} ${t.daysLeft === 0 ? "đáo hạn hôm nay" : `đáo hạn ${dm(t.nextMaturity)}`} (≈ ${vnd(t.valueAtMaturity)}): ${t.advice.text}`,
            160,
          ),
        );
    } catch {
      // Không chặn bản tin.
    }
  }
  if (auto.debts.length > 0) {
    const total = auto.debts.reduce((s, d) => s + d.total, 0);
    lines.push(
      clip(
        `Chưa đòi tiền chi hộ: ${auto.debts.map((d) => d.personName).join(", ")} (tổng ${m(total)}).`,
      ),
    );
  }
  if (auto.quickCheck?.due)
    lines.push("Đối soát nhanh tuần này: mở app, nhập số dư thật (1 phút).");

  return {
    title: `Sổ Tiền · sáng ${dm(today)}`,
    body: lines.slice(0, MAX_LINES).join("\n"),
    url: "/",
    tag: `morning-${today}`,
  };
}
