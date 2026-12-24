/** D55: dựng chuỗi tài sản ròng 12 tháng (cuối mỗi tháng + hôm nay). */
import { and, isNull, lte } from "drizzle-orm";
import type { NetWorthVM } from "@/contracts";
import * as sv from "@/db/savings-schema";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import { netWorthDates, netWorthSeries } from "@/domain/reports/net-worth";
import { yen } from "@/domain/money";
import type { Executor } from "./executor";
import { toLocalDate } from "./mappers";
import { bookInput } from "./savings-pool";

export async function buildNetWorthVM(ex: Executor, today: LocalDate): Promise<NetWorthVM> {
  const [accounts, txs, books] = await Promise.all([
    ex.select().from(s.accounts),
    ex
      .select({
        type: s.transactions.type,
        amount: s.transactions.amount,
        accountId: s.transactions.accountId,
        toAccountId: s.transactions.toAccountId,
        date: s.transactions.date,
      })
      .from(s.transactions)
      .where(and(isNull(s.transactions.deletedAt), lte(s.transactions.date, today))),
    ex.select().from(sv.savingsBooks).where(isNull(sv.savingsBooks.deletedAt)),
  ]);
  const firstOpen = accounts.reduce<LocalDate | null>((m, a) => {
    const d = toLocalDate(a.openingDate);
    return m === null || d < m ? d : m;
  }, null);
  const dates = netWorthDates(today, 12).filter(
    (d, i, all) => i === all.length - 1 || (firstOpen !== null && d >= firstOpen),
  );
  const points = netWorthSeries(
    accounts.map((a) => ({
      id: a.id,
      type: a.type,
      openingBalance: a.openingBalance,
      openingDate: toLocalDate(a.openingDate),
    })),
    txs.map((t) => ({
      type: t.type,
      amount: yen(t.amount),
      accountId: t.accountId,
      toAccountId: t.toAccountId,
      date: t.date as LocalDate,
    })),
    books.map((b) => ({
      book: bookInput(b),
      closedDate: (b.closedDate as LocalDate | null) ?? null,
    })),
    dates,
  );
  const last = points[points.length - 1]!;
  const prev = points.length >= 2 ? points[points.length - 2]! : null;
  const first = points[0]!;
  return {
    today,
    points,
    latest: last,
    changeSinceLastMonth: prev ? last.net - prev.net : null,
    changeOverRange: points.length >= 2 ? last.net - first.net : null,
    rangeStart: first.date,
  };
}
