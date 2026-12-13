/**
 * Kiểm định vòng 2 backend Đợt 1 (docs/reviews/w1-backend.md): nghiệp vụ và idempotency qua
 * server action/query thật, trên DB libSQL mới đã migrate.
 * `it.fails` = đang lỗi (thân test viết theo hành vi MONG ĐỢI); sửa xong → đổi thành `it`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  advanceBudget,
  closePeriod,
  setupBudgetPeriod,
  transferBudget,
} from "@/server/actions/budget";
import { archiveAccount } from "@/server/actions/accounts";
import { updateSettings } from "@/server/actions/settings";
import { createTransaction, createTransfer } from "@/server/actions/transactions";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getCashflow } from "@/server/queries/cashflow";
import { getOverview } from "@/server/queries/overview";
import { listTransactions } from "@/server/queries/transactions";
import {
  addExpense,
  CATEGORIES,
  expectOk,
  key,
  line,
  onboard,
  setToday,
} from "../acceptance/support/app";
import { createTestDb, type TestDb } from "../support/test-db";
import { state } from "./support/backend-mocks";

vi.mock("@/server/auth/require-owner", async () =>
  (await import("./support/backend-mocks")).ownerMock(),
);
vi.mock("@/db/client", async () => ({
  getDb: (await import("./support/backend-mocks")).state.getDb,
}));
vi.mock("next/cache", async () => (await import("./support/backend-mocks")).nextCacheMock());
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

Object.assign(process.env, { OWNER_EMAIL: "owner@example.com" });

let t: TestDb;
beforeEach(async () => {
  t = await createTestDb();
  state.dbs = [t.db];
  state.next = 0;
});
afterEach(() => {
  t.cleanup();
  delete process.env.APP_FIXED_NOW;
});

describe("BE-1: bộ lọc 'Kỳ lương' sau khi đổi ngày lương", () => {
  it("BE-1: đổi payDay 25→10 khi đang ở kỳ [25/11, 25/12): Tổng quan/Giao dịch vẫn lọc theo kỳ đã lưu", async () => {
    setToday("2026-12-13");
    await onboard({ payDay: 25 });
    expectOk(await updateSettings({ moneyEpoch: 0, payDay: 10 }));

    const ov = await getOverview();
    // Khối ngân sách đúng (kỳ đã lưu)…
    expect(ov.budget.period).toMatchObject({ start: "2026-11-25", endExclusive: "2026-12-25" });
    // …nhưng bộ lọc chi tiêu "Kỳ lương" mặc định phải là cùng kỳ đó, không phải [10/12, 10/01).
    expect(ov.filter.range).toMatchObject({ start: "2026-11-25", endExclusive: "2026-12-25" });

    const list = await listTransactions({});
    expect(list.range).toMatchObject({ start: "2026-11-25", endExclusive: "2026-12-25" });

    const cf = await getCashflow();
    expect(cf.historyRange.start).toBe("2026-11-25");
  });
});

describe("BE-2/D6b: kỳ chuyển tiếp nhận hạn mức theo tỷ lệ số ngày", () => {
  it("đổi 25→26: kỳ 1 ngày [25/12, 26/12) nhận floor(30.000 × 1/31) = 967, kèm nhãn kỳ chuyển tiếp", async () => {
    setToday("2026-12-13");
    await onboard({ payDay: 25 });
    const res = expectOk(await updateSettings({ moneyEpoch: 0, payDay: 26 }));
    expect(res.scheduleEffectiveFrom).toBe("2026-12-25");
    // Xem trước (chưa tạo) và sau khi tạo cùng theo tỷ lệ.
    const preview = await getBudgetPeriod({ anchor: "2026-12-25" });
    expect(preview.isPreview).toBe(true);
    expect(line(preview.lines, CATEGORIES.dining).base).toBe(967);
    expectOk(await setupBudgetPeriod({ idempotencyKey: key(), periodStart: "2026-12-25" }));
    const p = await getBudgetPeriod({ anchor: "2026-12-25" });
    expect(p.period).toMatchObject({
      start: "2026-12-25",
      endExclusive: "2026-12-26",
      isTransition: true,
      transition: {
        days: 1,
        fullPeriodDays: 31,
        prorated: true,
        label: "Kỳ chuyển tiếp 1 ngày · hạn mức theo tỷ lệ",
      },
    });
    // Kỳ đầy đủ đầu tiên theo lịch mới [26/12, 26/01) = 31 ngày.
    expect(line(p.lines, CATEGORIES.dining).base).toBe(967);
    // Kỳ thường không có nhãn chuyển tiếp.
    const a = await getBudgetPeriod({ anchor: "2026-12-01" });
    expect(a.period.transition).toBeNull();
    expect(line(a.lines, CATEGORIES.dining).base).toBe(30_000);
  });
});

describe("dryRun rollback thật (đạt)", () => {
  it("advanceBudget dryRun vào kỳ chưa tạo: không tạo kỳ, không ghi movement", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const res = expectOk(
      await advanceBudget({
        moneyEpoch: 0,
        idempotencyKey: key(),
        toPeriodStart: "2026-11-25",
        toCategoryId: ids.cat.dining,
        fromPeriodStart: "2026-12-25",
        fromCategoryId: ids.cat.dining,
        amount: 4_000,
        reason: "thử",
        dryRun: true,
      }),
    );
    expect(res.movement).toBeNull();
    expect(res.effects.find((e) => e.periodStart === "2026-12-25")).toMatchObject({
      remainingBefore: 30_000,
      remainingAfter: 26_000,
      projectedFromDefaults: true,
    });
    const b = await getBudgetPeriod({ anchor: "2026-12-25" });
    expect(b.period.status).toBe("not_created");
    expect(b.movements).toHaveLength(0);
  });

  it("closePeriod dryRun: kỳ vẫn mở, không có snapshot/rollover", async () => {
    setToday("2026-12-13");
    await onboard();
    setToday("2026-12-26");
    const dry = expectOk(await closePeriod({ periodStart: "2026-11-25", dryRun: true }));
    expect(dry.dryRun).toBe(true);
    const a = await getBudgetPeriod({ anchor: "2026-11-25" });
    expect(a.closing.status).toBe("open");
    const b = await getBudgetPeriod({ anchor: "2026-12-26" });
    expect(b.period.status).toBe("not_created");
  });
});

describe("BE-5: idempotencyKey dùng lại cho thao tác KHÁC trả 'replayed' của thao tác cũ", () => {
  it("BE-5: cùng key cho transferBudget rồi advanceBudget → CONFLICT, không giả 'replayed'", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const k = key();
    expectOk(
      await transferBudget({
        moneyEpoch: 0,
        idempotencyKey: k,
        periodStart: "2026-11-25",
        fromCategoryId: ids.cat.shopping,
        toCategoryId: ids.cat.dining,
        amount: 1_000,
        reason: "",
      }),
    );
    const adv = await advanceBudget({
      moneyEpoch: 0,
      idempotencyKey: k,
      toPeriodStart: "2026-11-25",
      toCategoryId: ids.cat.dining,
      fromPeriodStart: "2026-12-25",
      fromCategoryId: ids.cat.dining,
      amount: 4_000,
      reason: "",
    });
    // Hiện tại: ok + replayed + movement.kind = "transfer" (UI tưởng đã ứng 4.000).
    expect(adv.ok ? `ok:${adv.data.movement?.kind}` : adv.error.code).toBe("CONFLICT");
  });

  it("BE-5: cùng key cho createTransaction rồi createTransfer → CONFLICT", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const k = key();
    expectOk(
      await createTransaction({
        moneyEpoch: 0,
        type: "expense",
        idempotencyKey: k,
        date: "2026-12-01",
        accountId: ids.acc.bank,
        amount: 1_000,
        splits: [{ categoryId: ids.cat.dining, amount: 1_000 }],
      }),
    );
    const tr = await createTransfer({
      moneyEpoch: 0,
      idempotencyKey: k,
      date: "2026-12-01",
      fromAccountId: ids.acc.bank,
      toAccountId: ids.acc.cash,
      amount: 50_000,
    });
    expect(tr.ok ? `ok:${tr.data.transaction.type}` : tr.error.code).toBe("CONFLICT");
  });
});

describe("BE-6: gửi lại sau khi trạng thái đổi không trả kết quả gốc", () => {
  it("BE-6: gửi lại createTransaction sau khi tài khoản bị lưu trữ → replayed (không lỗi)", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const input = {
      type: "expense" as const,
      idempotencyKey: key(),
      date: "2026-12-01",
      accountId: ids.acc.cash,
      amount: 1_000,
      splits: [{ categoryId: ids.cat.dining, amount: 1_000 }],
    };
    const first = expectOk(await createTransaction({ moneyEpoch: 0, ...input }));
    expectOk(await archiveAccount({ id: ids.acc.cash }));
    const again = await createTransaction({ moneyEpoch: 0, ...input });
    expect(again.ok && again.replayed).toBe(true);
    expect(again.ok && again.data.transaction.id).toBe(first.transaction.id);
  });

  it("BE-6: gửi lại transferBudget sau khi kỳ đã chốt → replayed (không PERIOD_CLOSED)", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const input = {
      idempotencyKey: key(),
      periodStart: "2026-11-25",
      fromCategoryId: ids.cat.shopping,
      toCategoryId: ids.cat.dining,
      amount: 1_000,
      reason: "",
    };
    expectOk(await transferBudget({ moneyEpoch: 0, ...input }));
    setToday("2026-12-26");
    expectOk(await closePeriod({ periodStart: "2026-11-25" }));
    const again = await transferBudget({ moneyEpoch: 0, ...input });
    expect(again.ok ? "replayed" : again.error.code).toBe("replayed");
  });
});

describe("đúng nghiệp vụ (đạt)", () => {
  it("D6: đảo advance trả lại kỳ nguồn; đảo lần hai → CONFLICT; reversal không đảo được", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const adv = expectOk(
      await advanceBudget({
        moneyEpoch: 0,
        idempotencyKey: key(),
        toPeriodStart: "2026-11-25",
        toCategoryId: ids.cat.dining,
        fromPeriodStart: "2026-12-25",
        fromCategoryId: ids.cat.dining,
        amount: 4_000,
        reason: "",
      }),
    );
    const { reverseMovement } = await import("@/server/actions/budget");
    const rev = expectOk(
      await reverseMovement({ idempotencyKey: key(), movementId: adv.movement!.id, reason: "" }),
    );
    const b = await getBudgetPeriod({ anchor: "2026-12-25" });
    expect(line(b.lines, CATEGORIES.dining)).toMatchObject({ advanceOut: 0, remaining: 30_000 });
    const again = await reverseMovement({
      idempotencyKey: key(),
      movementId: adv.movement!.id,
      reason: "",
    });
    expect(again.ok ? "ok" : again.error.code).toBe("CONFLICT");
    const revRev = await reverseMovement({
      idempotencyKey: key(),
      movementId: rev.movement!.id,
      reason: "",
    });
    expect(revRev.ok ? "ok" : revRev.error.code).toBe("CONFLICT");
  });

  it("D7: chuyển giữa hai tài khoản thanh khoản trong tương lai không đổi 'Còn tiêu được'", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const before = (await getCashflow()).availableUntilPayday;
    expectOk(
      await createTransfer({
        moneyEpoch: 0,
        idempotencyKey: key(),
        date: "2026-12-20",
        fromAccountId: ids.acc.bank,
        toAccountId: ids.acc.pasmo,
        amount: 5_000,
      }),
    );
    expect((await getCashflow()).availableUntilPayday).toBe(before);
    // Trả thẻ trong tương lai thì có giảm.
    await addExpense({
      date: "2026-12-05",
      accountId: ids.acc.card,
      categoryId: ids.cat.shopping,
      amount: 7_000,
    });
    expectOk(
      await createTransfer({
        moneyEpoch: 0,
        idempotencyKey: key(),
        date: "2026-12-20",
        fromAccountId: ids.acc.bank,
        toAccountId: ids.acc.card,
        amount: 7_000,
      }),
    );
    expect((await getCashflow()).availableUntilPayday).toBe(before - 7_000);
  });
});
