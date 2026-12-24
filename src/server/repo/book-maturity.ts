/**
 * D55: sổ gửi sắp đáo hạn (≤ 7 ngày) hoặc đã đáo hạn mà chưa rút, và "Tái tục" (rút đúng ngày
 * đáo hạn rồi mở sổ mới cùng kỳ hạn, gốc = số nhận được).
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { MaturingBook } from "@/contracts/automation";
import * as sv from "@/db/savings-schema";
import { addDays, addMonths, diffDays, parseLocalDate, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { quoteWithdrawal } from "@/domain/savings-pool";
import type { Executor } from "./executor";
import { bookInput, bookTerms, closeSavingsBook, openSavingsBook } from "./savings-pool";

export const MATURITY_NOTICE_DAYS = 7;

export async function maturingBooks(
  ex: Executor,
  today: LocalDate,
  withinDays = MATURITY_NOTICE_DAYS,
): Promise<MaturingBook[]> {
  const rows = await ex
    .select()
    .from(sv.savingsBooks)
    .where(
      and(
        isNull(sv.savingsBooks.deletedAt),
        isNull(sv.savingsBooks.closedDate),
        isNotNull(sv.savingsBooks.maturityDate),
      ),
    );
  const limit = addDays(today, withinDays);
  return rows
    .filter((r) => (r.maturityDate as LocalDate) <= limit)
    .map((r) => {
      const maturityDate = r.maturityDate as LocalDate;
      const q = quoteWithdrawal(bookInput(r), bookTerms(r), maturityDate);
      return {
        id: r.id,
        name: r.name,
        maturityDate,
        daysLeft: diffDays(today, maturityDate),
        principal: r.principal,
        payoutAtMaturity: q.payout,
        interest: q.payout - r.principal,
      };
    })
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

/** Kỳ hạn của sổ: tròn tháng thì theo tháng (ngày 31 → cuối tháng), không thì theo số ngày. */
export function nextMaturity(openDate: LocalDate, maturityDate: LocalDate): LocalDate {
  const o = parseLocalDate(openDate);
  const m = parseLocalDate(maturityDate);
  const months = (m.year - o.year) * 12 + (m.month - o.month);
  if (months > 0 && addMonths(openDate, months) === maturityDate)
    return addMonths(maturityDate, months);
  return addDays(maturityDate, diffDays(openDate, maturityDate));
}

export async function renewSavingsBook(
  ex: Executor,
  d: { id: string; idempotencyKey: string },
  today: LocalDate,
): Promise<{
  closedId: string;
  newId: string;
  principal: number;
  maturityDate: LocalDate;
  replayed: boolean;
}> {
  const replay = await ex
    .select()
    .from(sv.savingsBooks)
    .where(eq(sv.savingsBooks.idempotencyKey, d.idempotencyKey))
    .get();
  if (replay)
    return {
      closedId: d.id,
      newId: replay.id,
      principal: replay.principal,
      maturityDate: replay.maturityDate as LocalDate,
      replayed: true,
    };
  const row = await ex
    .select()
    .from(sv.savingsBooks)
    .where(and(eq(sv.savingsBooks.id, d.id), isNull(sv.savingsBooks.deletedAt)))
    .get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy sổ tiết kiệm");
  if (row.closedDate !== null) throw new DomainError("CONFLICT", "Sổ đã rút");
  if (!row.maturityDate)
    throw new DomainError("VALIDATION", "Sổ chưa có ngày đáo hạn; nhập kỳ hạn trước");
  const maturity = row.maturityDate as LocalDate;
  if (maturity > today)
    throw new DomainError("VALIDATION", "Chưa tới ngày đáo hạn; tới ngày đó mới tái tục được");
  const closed = await closeSavingsBook(ex, row.id, maturity);
  const principal = closed.row.payout ?? row.principal;
  const newMaturity = nextMaturity(row.openDate as LocalDate, maturity);
  const opened = await openSavingsBook(ex, {
    idempotencyKey: d.idempotencyKey,
    name: row.name,
    amount: principal,
    ratePercent: row.ratePpm,
    maturityDate: newMaturity,
    earlyRatePercent: row.earlyRatePpm ?? null,
    compounding: row.compounding,
    taxProfile: row.taxProfile,
    openDate: maturity,
    note: `Tái tục từ sổ mở ${row.openDate}`,
  });
  return {
    closedId: row.id,
    newId: opened.row.id,
    principal,
    maturityDate: newMaturity,
    replayed: false,
  };
}
