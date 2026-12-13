/**
 * Dữ liệu mẫu HƯ CẤU cho Đợt 2 (A): lịch định kỳ, lịch thẻ + kỳ sao kê. Chạy sau `insertFixture`
 * (seed dev, test). Ghi qua repo trong một transaction như code thật; idempotent theo khóa cố định.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as p from "@/db/planning-schema";
import * as s from "@/db/schema";
import { addDays, isoWeekday, makeLocalDate, type LocalDate } from "@/domain/dates";
import { yen } from "@/domain/money";
import { withWriteTransaction } from "@/server/repo/executor";
import {
  computeCard,
  linkPlannedItem,
  loadCardContext,
  setSchedule,
  syncCardStatements,
} from "@/server/repo/cards";
import { upsertExceptionRow } from "@/server/repo/recurring";
import { createRule } from "@/server/repo/recurring-ops";
import { FX, type Fixture } from "./build-fixture";

export const WAVE2_KEYS = {
  internet: "00000000-0000-4000-8000-00000000b001",
  salary: "00000000-0000-4000-8000-00000000b002",
  gym: "00000000-0000-4000-8000-00000000b003",
} as const;

export interface Wave2SeedSummary {
  rules: number;
  statements: number;
}

export async function seedWave2(db: Db, fx: Fixture): Promise<Wave2SeedSummary> {
  const today = fx.today;
  return withWriteTransaction(db, async (tx) => {
    // Lịch định kỳ: hóa đơn internet ngày 27, phòng tập hằng tuần thứ Bảy, lương thực nhận theo
    // ngày lương (bắt đầu sau kỳ kế để không trùng khoản lương nhập tay của fixture).
    await createRule(
      tx,
      {
        moneyEpoch: 0,
        idempotencyKey: WAVE2_KEYS.internet,
        kind: "bill",
        name: "Internet gia đình",
        amount: yen(4_400),
        accountId: FX.accounts.bank,
        categoryId: FX.categories.utilities,
        frequency: { kind: "monthly", dayOfMonth: 27 },
        startDate: fx.periods.previous.start,
        endDate: null,
        autoConfirm: false,
        note: null,
      },
      today,
      { materialize: false },
    );
    await createRule(
      tx,
      {
        moneyEpoch: 0,
        idempotencyKey: WAVE2_KEYS.gym,
        kind: "bill",
        name: "Phòng tập",
        amount: yen(1_100),
        accountId: FX.accounts.cash,
        categoryId: FX.categories.shopping,
        frequency: { kind: "weekly", weekday: 6 },
        startDate: fx.periods.current.start,
        endDate: null,
        autoConfirm: false,
        note: null,
      },
      today,
      { materialize: false },
    );
    await createRule(
      tx,
      {
        moneyEpoch: 0,
        idempotencyKey: WAVE2_KEYS.salary,
        kind: "salary",
        name: "Lương thực nhận",
        amount: yen(280_000),
        accountId: FX.accounts.bank,
        categoryId: FX.categories.income,
        frequency: { kind: "payday" },
        startDate: fx.periods.next.endExclusive,
        endDate: null,
        autoConfirm: true,
        note: null,
      },
      today,
      { materialize: false },
    );

    // D19: các lần định kỳ để ảo; chỉ ghi những lần người dùng đã thao tác.
    // - Internet tháng này: hóa đơn tăng nhẹ ("Sửa lần này" → ghi thành kế hoạch).
    // - Phòng tập thứ Bảy đầu tiên sau hôm nay: nghỉ ("Bỏ qua lần này", chỉ ghi ngoại lệ).
    const rules = new Map(
      (await tx.select().from(p.recurringRules)).map((r) => [r.idempotencyKey, r.id] as const),
    );
    const internetId = rules.get(WAVE2_KEYS.internet);
    const internetDate = makeLocalDate(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 27);
    if (internetId && internetDate > today) {
      // Ghi ngoại lệ + đúng một khoản kế hoạch cho lần này (không đồng bộ cả luật, D19).
      await upsertExceptionRow(tx, internetId, internetDate, {
        action: "modify",
        amount: yen(4_620),
        note: "Tăng giá gói cước",
      });
      const key = `${internetId}:${internetDate}`;
      const linked = await tx
        .select()
        .from(p.recurringOccurrences)
        .where(eq(p.recurringOccurrences.occurrenceKey, key))
        .get();
      if (!linked) {
        const [planned] = await tx
          .insert(s.plannedItems)
          .values({
            date: internetDate,
            direction: "out",
            amount: yen(4_620),
            accountId: FX.accounts.bank,
            categoryId: FX.categories.utilities,
            label: "Internet gia đình",
            note: "Tăng giá gói cước",
            confirmed: false,
            status: "planned",
          })
          .returning();
        await tx.insert(p.recurringOccurrences).values({
          ruleId: internetId,
          occurrenceDate: internetDate,
          occurrenceKey: key,
          plannedItemId: planned!.id,
        });
      }
    }
    const gymId = rules.get(WAVE2_KEYS.gym);
    if (gymId) {
      let sat = addDays(today, 1);
      while (isoWeekday(sat) !== 6) sat = addDays(sat, 1);
      await upsertExceptionRow(tx, gymId, sat, { action: "skip" });
    }

    // Lịch thẻ: chốt ngày 24 (trùng ranh giới kỳ lương mẫu), trích ngày 5 tháng sau từ ngân hàng.
    await setSchedule(
      tx,
      {
        cardAccountId: FX.accounts.card,
        closingDay: 24,
        paymentDay: 5,
        paymentMonth: "next_month",
        paymentAccountId: FX.accounts.bank,
        effectiveFrom: fx.accounts.find((a) => a.id === FX.accounts.card)!.openingDate as LocalDate,
      },
      today,
    );
    // Kỳ đã qua ngày trích mà còn nợ (fixture chỉ trả phần chính): ghi khoản trả phần còn lại.
    const comp = computeCard(await loadCardContext(tx, FX.accounts.card), today, {
      includePlannedPurchases: false,
    });
    for (const o of comp?.obligations.obligations ?? []) {
      if (!o.statement || o.outstanding <= 0 || o.statement.paymentDate > today) continue;
      await tx
        .insert(s.transactions)
        .values({
          id: `tx_card_rest_${o.key}`,
          type: "transfer",
          date: o.statement.paymentDate,
          amount: o.outstanding,
          accountId: FX.accounts.bank,
          toAccountId: FX.accounts.card,
          note: "Thanh toán thẻ (phần còn lại)",
        })
        .onConflictDoNothing();
    }
    await syncCardStatements(tx, FX.accounts.card, today);
    // Khoản trả thẻ nhập tay của fixture cho kỳ hiện tại trở thành nguồn nghĩa vụ của kỳ đó.
    const closeOfCurrent = addDays(fx.periods.current.endExclusive, -1);
    const statement = await tx
      .select()
      .from(p.cardStatements)
      .where(eq(p.cardStatements.statementCloseDate, closeOfCurrent))
      .get();
    const manual = fx.plannedItems.find((x) => x.id === "plan_card_B");
    if (statement && manual && statement.plannedItemId !== manual.id) {
      await linkPlannedItem(tx, statement.id, manual.id, today);
    }
    const statements = await tx.select().from(p.cardStatements);
    const allRules = await tx.select().from(p.recurringRules);
    return { rules: allRules.length, statements: statements.length };
  });
}
