/**
 * Dòng tiền (D7) và kỳ lưu trữ (D4) trên DB thật.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import {
  budgetRepo,
  cashflowRepo,
  periodsRepo,
  plannedRepo,
  settingsRepo,
  transactionsRepo,
  withWriteTransaction,
} from "@/server/repo";
import { createTestDb, type TestDb } from "../support/test-db";
import { buildWorld, newKey, type World } from "../support/world";

const TODAY = "2026-12-13" as LocalDate;
const PAYDAY = "2026-12-25" as LocalDate;
let t: TestDb;
let w: World;

beforeEach(async () => {
  t = await createTestDb();
  w = await buildWorld(t.db);
});
afterEach(() => t?.cleanup());

const plan = (input: Omit<plannedRepo.PlannedInput, "accountId"> & { accountId?: string }) =>
  withWriteTransaction(t.db, (tx) =>
    plannedRepo.createPlannedItem(tx, { accountId: w.accounts.bank, ...input }),
  );

const cashflow = (reserve = 0) =>
  cashflowRepo.computeCashflow(t.db, { today: TODAY, nextPayday: PAYDAY, reserve, extraDays: 14 });

describe("availableUntilPayday", () => {
  it("kỳ rỗng: bằng số dư thanh khoản", async () => {
    const cf = await cashflow();
    expect(cf.current.total).toBe(320_000);
    expect(cf.available).toMatchObject({ amount: 320_000, shortfall: null, plannedExpense: 0 });
    expect(cf.forecast.points).toHaveLength(12 + 14);
    expect(cf.forecast.lowest).toEqual({ date: TODAY, balance: 320_000 });
  });

  it("âm: thiếu hụt kèm ngày và khoản; dự phòng bị trừ", async () => {
    await plan({
      date: "2026-12-20" as LocalDate,
      direction: "out",
      amount: 300_000,
      label: "Tiền nhà",
    });
    await plan({
      date: "2026-12-15" as LocalDate,
      direction: "out",
      amount: 15_000,
      label: "Tiền điện",
    });
    const cf = await cashflow(10_000);
    expect(cf.available.amount).toBe(320_000 - 315_000 - 10_000);
    expect(cf.available.shortfall).toMatchObject({ date: "2026-12-20", amount: -5_000 });
    expect(cf.available.shortfall?.items.map((i) => i.label)).toEqual(["Tiền nhà"]);
    expect(cf.available.lines.map((l) => l.kind)).toEqual([
      "current_balance",
      "expense",
      "expense",
      "reserve",
    ]);
  });

  it("khoản planned đã matched bị loại khỏi dự báo; trả thẻ dự báo theo ngày trả, không tính trùng khoản quẹt", async () => {
    // Quẹt thẻ 30.000 ngày 05/12: không ảnh hưởng thanh khoản.
    await withWriteTransaction(t.db, (tx) =>
      transactionsRepo.createTransaction(tx, {
        type: "expense",
        date: "2026-12-05" as LocalDate,
        amount: 30_000,
        accountId: w.accounts.card,
        splits: [{ categoryId: w.categories.shopping, amount: 30_000 }],
      }),
    );
    const pay = await plan({
      date: "2026-12-20" as LocalDate,
      direction: "out",
      amount: 30_000,
      label: "Trả thẻ",
      idempotencyKey: newKey(),
    });
    let cf = await cashflow();
    expect(cf.current.total).toBe(320_000);
    expect(cf.available.amount).toBe(290_000);
    expect(cf.forecast.points.find((p) => p.date === "2026-12-20")?.balance).toBe(290_000);

    // Ngày 13/12 đã trả thẻ thật (transfer) và khớp với kế hoạch ⇒ kế hoạch rời dự báo.
    const paid = await withWriteTransaction(t.db, (tx) =>
      transactionsRepo.createTransaction(tx, {
        type: "transfer",
        date: TODAY,
        amount: 30_000,
        accountId: w.accounts.bank,
        toAccountId: w.accounts.card,
      }),
    );
    await withWriteTransaction(t.db, (tx) =>
      plannedRepo.matchPlannedItem(tx, pay.data.id, paid.data.transaction.id),
    );
    cf = await cashflow();
    expect(cf.current.total).toBe(290_000);
    expect(cf.available.amount).toBe(290_000);
    expect(cf.available.lines.some((l) => l.label === "Trả thẻ")).toBe(false);
    expect(cf.forecast.lowest.balance).toBe(290_000);
  });

  it("thu chưa xác nhận không được cộng; thu đã xác nhận được cộng; quá hạn gắn cờ", async () => {
    await plan({
      date: "2026-12-18" as LocalDate,
      direction: "in",
      amount: 50_000,
      label: "Tiền thưởng",
      confirmed: false,
    });
    await plan({
      date: "2026-12-19" as LocalDate,
      direction: "in",
      amount: 7_000,
      label: "Bạn trả tiền",
      confirmed: true,
    });
    await plan({
      date: "2026-12-10" as LocalDate,
      direction: "out",
      amount: 4_000,
      label: "Phí internet",
    });
    const cf = await cashflow();
    expect(cf.available.amount).toBe(320_000 + 7_000 - 4_000);
    expect(cf.available.overdueCount).toBe(1);
    expect(cf.forecast.milestones.find((m) => m.label === "Phí internet")).toMatchObject({
      overdue: true,
      date: TODAY,
    });
  });

  it("planned idempotent theo key", async () => {
    const k = newKey();
    const input = {
      date: "2026-12-20" as LocalDate,
      direction: "out" as const,
      amount: 1_000,
      label: "Gym",
      idempotencyKey: k,
    };
    const [a, b] = await Promise.all([plan(input), plan(input)]);
    expect(a.data.id).toBe(b.data.id);
    expect(await t.db.select().from(s.plannedItems)).toHaveLength(1);
  });
});

describe("kỳ đã lưu (D4)", () => {
  it("đổi ngày lương rồi mở kỳ cũ thấy đúng mốc; kỳ chuyển tiếp", async () => {
    const a = await withWriteTransaction(
      t.db,
      async (tx) => (await periodsRepo.ensurePeriodContaining(tx, TODAY)).period,
    );
    expect([a.start, a.endExclusive]).toEqual(["2026-11-25", "2026-12-25"]);
    const change = await withWriteTransaction(t.db, (tx) =>
      settingsRepo.changePaySchedule(tx, { payDay: 10, budgetMode: "pay_period" }, TODAY),
    );
    expect(change).toMatchObject({ effectiveFrom: "2026-12-25", changed: true });
    const created = await withWriteTransaction(t.db, (tx) =>
      periodsRepo.ensurePeriodContaining(tx, "2027-01-20" as LocalDate),
    );
    expect(created.created.map((p) => [p.start, p.endExclusive, p.isTransition])).toEqual([
      ["2026-12-25", "2027-01-10", true],
      ["2027-01-10", "2027-02-10", false],
    ]);
    const reopened = await periodsRepo.findPeriodContainingDate(t.db, "2026-12-01" as LocalDate);
    expect(reopened).toMatchObject({
      id: a.id,
      start: "2026-11-25",
      endExclusive: "2026-12-25",
      isTransition: false,
    });
    // Kỳ trước kỳ đầu (sinh lùi) vẫn theo lịch cũ (25).
    const older = await withWriteTransaction(
      t.db,
      async (tx) =>
        (await periodsRepo.ensurePeriodContaining(tx, "2026-11-01" as LocalDate)).period,
    );
    expect([older.start, older.endExclusive]).toEqual(["2026-10-25", "2026-11-25"]);
    // Kỳ chuyển tiếp nhận hạn mức mặc định theo tỷ lệ (D6b): 16 ngày / kỳ đầy đủ đầu tiên
    // [10/01, 10/02) 31 ngày ⇒ floor(30.000 × 16 / 31) = 15.483.
    const transition = created.created[0]!;
    const comp = await budgetRepo.computePeriodBudget(t.db, transition);
    expect(comp.lines.find((l) => l.categoryId === w.categories.dining)?.base).toBe(15_483);
    const full = created.created[1]!;
    const fullComp = await budgetRepo.computePeriodBudget(t.db, full);
    expect(fullComp.lines.find((l) => l.categoryId === w.categories.dining)?.base).toBe(30_000);
  });

  it("ngày lương 31 qua tháng 2 năm nhuận", async () => {
    await withWriteTransaction(t.db, (tx) =>
      settingsRepo.changePaySchedule(
        tx,
        { payDay: 31, budgetMode: "pay_period" },
        "2028-02-10" as LocalDate,
      ),
    );
    const res = await withWriteTransaction(t.db, async (tx) => {
      const p1 = (await periodsRepo.ensurePeriodContaining(tx, "2028-02-10" as LocalDate)).period;
      const p2 = await periodsRepo.ensureNextPeriod(tx, p1);
      const p3 = await periodsRepo.ensureNextPeriod(tx, p2);
      return [p1, p2, p3].map((p) => [p.start, p.endExclusive]);
    });
    expect(res).toEqual([
      ["2028-01-31", "2028-02-29"],
      ["2028-02-29", "2028-03-31"],
      ["2028-03-31", "2028-04-30"],
    ]);
  });

  it("query đọc không tạo kỳ: xem trước theo hạn mức mặc định", async () => {
    const preview = await periodsRepo.previewPeriodFor(t.db, TODAY);
    expect(preview.stored).toBeNull();
    expect(preview.shape).toMatchObject({ start: "2026-11-25", endExclusive: "2026-12-25" });
    const projected = await budgetRepo.projectBudgetFromDefaults(t.db, preview.shape);
    expect(projected.lines.find((l) => l.categoryId === w.categories.dining)?.remaining).toBe(
      30_000,
    );
    expect(await t.db.select().from(s.budgetPeriods)).toHaveLength(0);
  });
});
