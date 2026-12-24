/** D56: kế hoạch về nước — lưu cài đặt (KV trên Turso) và dựng view-model. */
import { and, eq, isNull } from "drizzle-orm";
import type { ReturnPlanSettings, ReturnPlanVM } from "@/contracts/tools";
import * as p from "@/db/planning-schema";
import * as sv from "@/db/savings-schema";
import { diffDays, type LocalDate } from "@/domain/dates";
import {
  RETURN_CHECKLIST,
  checklistDueDate,
  lumpSumEstimate,
  monthsUntil,
} from "@/domain/return-plan";
import { quoteWithdrawal } from "@/domain/savings-pool";
import type { Executor } from "./executor";
import { buildAutomationVM } from "./automation";
import { buildNetWorthVM } from "./net-worth";
import { buildRemitAdvice } from "./remit-advice";
import { bookInput, bookTerms } from "./savings-pool";
import { readServerValue, SERVER_KEYS, writeServerValue } from "./server-kv";
import { buildRemittanceVM, buildSubscriptionsVM } from "./tools";

const DEFAULTS: ReturnPlanSettings = {
  returnDate: null,
  pensionKind: "kosei",
  pensionMonths: null,
  monthlyKoseiDeduction: null,
  done: [],
};

export async function readReturnPlan(ex: Executor): Promise<ReturnPlanSettings> {
  const v = await readServerValue<Partial<ReturnPlanSettings>>(ex, SERVER_KEYS.returnPlan);
  return {
    ...DEFAULTS,
    ...(v ?? {}),
    done: Array.isArray(v?.done) ? v.done.filter((x) => typeof x === "string") : [],
  };
}

export async function writeReturnPlan(
  ex: Executor,
  patch: Partial<ReturnPlanSettings>,
): Promise<ReturnPlanSettings> {
  const next = { ...(await readReturnPlan(ex)), ...patch };
  await writeServerValue(ex, SERVER_KEYS.returnPlan, next);
  return next;
}

export async function toggleReturnChecklist(
  ex: Executor,
  id: string,
  done: boolean,
): Promise<ReturnPlanSettings> {
  const cur = await readReturnPlan(ex);
  const set = new Set(cur.done);
  if (done) set.add(id);
  else set.delete(id);
  return writeReturnPlan(ex, { done: [...set].slice(0, 100) });
}

export async function buildReturnPlanVM(ex: Executor, today: LocalDate): Promise<ReturnPlanVM> {
  const settings = await readReturnPlan(ex);
  const ret = settings.returnDate && settings.returnDate >= today ? settings.returnDate : null;
  const [netWorth, advice, remit, subs, auto, bookRows, ruleRows] = await Promise.all([
    buildNetWorthVM(ex, today),
    buildRemitAdvice(ex, today).catch(() => null),
    buildRemittanceVM(ex, today),
    buildSubscriptionsVM(ex, today),
    buildAutomationVM(ex, today).catch(() => null),
    ex
      .select()
      .from(sv.savingsBooks)
      .where(and(isNull(sv.savingsBooks.deletedAt), isNull(sv.savingsBooks.closedDate))),
    ex
      .select()
      .from(p.recurringRules)
      .where(and(isNull(p.recurringRules.archivedAt), eq(p.recurringRules.direction, "out"))),
  ]);
  const daysLeft = settings.returnDate ? diffDays(today, settings.returnDate) : null;
  const monthsLeft = ret ? monthsUntil(today, ret) : null;
  const avgSurplus =
    advice && advice.capacity.monthsWithData >= 1 ? advice.capacity.avgSurplus : null;
  const keep = avgSurplus === null ? null : Math.max(0, avgSurplus - remit.avgPerMonth);
  const l = netWorth.latest;
  const at = ret ?? today;
  const books = bookRows
    .filter((b) => b.maturityDate === null || (b.maturityDate as LocalDate) > at)
    .map((b) => {
      const q = quoteWithdrawal(bookInput(b), bookTerms(b), at);
      return {
        id: b.id,
        name: b.name,
        maturityDate: (b.maturityDate as LocalDate | null) ?? null,
        payoutAtReturn: q.payout,
        lostAtReturn: q.early ? Math.max(q.lostAccrued, q.lostVsMaturity ?? 0) : 0,
      };
    });
  // Tiến độ hoàn hưu: nếu đóng tiếp tới ngày về thì cộng thêm số tháng còn lại.
  const pension = lumpSumEstimate({
    kind: settings.pensionKind,
    months: settings.pensionMonths,
    monthlyKoseiDeduction: settings.monthlyKoseiDeduction,
    lastPaidDate: at,
  });
  const latestRate = remit.fx?.latest.rate ?? null;
  return {
    today,
    settings,
    daysLeft,
    monthsLeft,
    netWorth: { cash: l.cash, books: l.books, receivable: l.receivable, debt: l.debt, net: l.net },
    monthly: { avgSurplus, avgRemit: remit.avgPerMonth, keep },
    projectedAtReturn: monthsLeft !== null && keep !== null ? l.net + keep * monthsLeft : null,
    pension,
    fxRate: latestRate,
    books,
    subscriptions: subs.items
      .filter((x) => x.active)
      .map((x) => ({ name: x.name, amount: x.amount, cadence: x.cadence })),
    bills: ruleRows
      .filter((r) => r.endDate === null || (ret !== null && r.endDate > ret))
      .map((r) => ({ id: r.id, name: r.name, amount: r.amount })),
    owedToYou: (auto?.debts ?? []).map((d) => ({ name: d.personName, amount: d.total })),
    checklist: RETURN_CHECKLIST.map((c) => {
      const dueDate = settings.returnDate ? checklistDueDate(settings.returnDate, c) : null;
      const done = settings.done.includes(c.id);
      return {
        id: c.id,
        title: c.title,
        detail: c.detail,
        dueDate,
        done,
        overdue: !done && dueDate !== null && dueDate < today,
      };
    }),
  };
}
