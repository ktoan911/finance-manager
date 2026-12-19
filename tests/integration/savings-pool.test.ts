/**
 * D33/D44: Tiết kiệm tự do và sổ gửi trên DB thật đã migrate + fixture. Kiểm: cổng chủ sở hữu,
 * tổng số dư tài khoản = tự do + ngân sách kỳ này còn lại + quỹ mục tiêu, bổ sung qua tài khoản,
 * sổ gửi là khoản riêng (không đổi tự do, không ghi giao dịch), cho vay bị chặn khi vượt tự do và
 * được trả thì cộng lại, rút khẩn cấp, sao lưu.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db, authorized: true }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => {
      if (!state.authorized) throw new Error("NEXT_REDIRECT:/login");
      return session;
    }),
    requireOwnerForAction: vi.fn(async () =>
      state.authorized
        ? { ok: true, session }
        : { ok: false, error: { code: "UNAUTHORIZED", message: "Cần đăng nhập" } },
    ),
    requireOwnerForRoute: vi.fn(),
  };
});

import { createLoan, recordLoanPayment } from "@/server/actions/loans";
import {
  adjustSavings,
  closeSavingsBook,
  deleteSavingsBook,
  emergencyWithdraw,
  linkSavingsAdjustment,
  openSavingsBook,
} from "@/server/actions/savings-pool";
import * as sv from "@/db/savings-schema";
import { createTransaction } from "@/server/actions/transactions";
import { getAccounts } from "@/server/queries/accounts";
import { getSavingsPool } from "@/server/queries/savings-pool";
import { exportBackupData } from "@/server/repo/backup";

const TODAY = "2026-12-15";
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;
let n = 0;
const key = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

beforeAll(() => {
  process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
});
afterAll(() => {
  if (previousFixedNow === undefined) delete process.env.APP_FIXED_NOW;
  else process.env.APP_FIXED_NOW = previousFixedNow;
});
beforeEach(async () => {
  t = await createTestDb();
  state.db = t.db;
  state.authorized = true;
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

const available = async () => (await getSavingsPool()).available;

/** Đưa Tiết kiệm tự do về đúng `target` bằng một lần bổ sung/lấy ra qua tài khoản ngân hàng. */
async function setPool(target: number) {
  const now = await available();
  if (now === target) return;
  const res = await adjustSavings({
    moneyEpoch: 0,
    idempotencyKey: key(),
    amount: target - now,
    accountId: FX.accounts.bank,
    date: TODAY,
    note: "Đặt số test",
  });
  expect(res.ok).toBe(true);
  expect(await available()).toBe(target);
}

const open = (amount: number, over: Record<string, unknown> = {}) =>
  openSavingsBook({
    moneyEpoch: 0,
    idempotencyKey: key(),
    name: "Sổ 1 năm",
    amount,
    ratePercent: "0,3",
    compounding: "annual",
    taxProfile: "japan",
    openDate: TODAY,
    ...over,
  });

describe("cổng chủ sở hữu", () => {
  it("action trả UNAUTHORIZED, query ném", async () => {
    state.authorized = false;
    expect(await open(1_000)).toMatchObject({ ok: false, error: { code: "UNAUTHORIZED" } });
    await expect(getSavingsPool()).rejects.toThrow(/NEXT_REDIRECT/);
  });
});

describe("D44: Tiết kiệm tự do theo số dư tài khoản", () => {
  it("tổng số dư tài khoản = tự do + ngân sách kỳ này còn lại + quỹ mục tiêu", async () => {
    const vm = await getSavingsPool();
    expect(vm.today).toBe(TODAY);
    const accounts = await getAccounts();
    expect(vm.breakdown.accountsTotal).toBe(accounts.totals.net);
    expect(
      vm.available + (vm.breakdown.currentPeriod?.remaining ?? 0) + vm.breakdown.goalsHeld,
    ).toBe(accounts.totals.net);
  });

  it("bổ sung ghi điều chỉnh số dư vào tài khoản, tự do tăng đúng số đó", async () => {
    await setPool(500_000);
    const bankBefore = (await getAccounts()).accounts.find((a) => a.id === FX.accounts.bank)!;
    const k = key();
    const input = {
      moneyEpoch: 0,
      idempotencyKey: k,
      amount: "¥20.000",
      accountId: FX.accounts.bank,
      date: TODAY,
      note: "thưởng",
    };
    expect(await adjustSavings(input)).toMatchObject({ ok: true, data: { available: 520_000 } });
    expect(await adjustSavings(input)).toMatchObject({ ok: true, replayed: true });
    const bankAfter = (await getAccounts()).accounts.find((a) => a.id === FX.accounts.bank)!;
    expect(bankAfter.balance).toBe(bankBefore.balance + 20_000);
    const tx = await t.db.select().from(s.transactions);
    expect(tx.filter((r) => r.idempotencyKey === k)).toMatchObject([
      { type: "adjustment", amount: 20_000, note: "Bổ sung Tiết kiệm tự do: thưởng" },
    ]);
    expect(await available()).toBe(520_000);
  });

  it("ghi khoản thu thì tự do tăng; chi trong hạn mức thì không đổi", async () => {
    await setPool(100_000);
    const income = await createTransaction({
      moneyEpoch: 0,
      idempotencyKey: key(),
      type: "income",
      date: TODAY,
      amount: 30_000,
      accountId: FX.accounts.bank,
      splits: [{ categoryId: FX.categories.income, amount: 30_000 }],
    });
    expect(income.ok).toBe(true);
    expect(await available()).toBe(130_000);
    const spent = await createTransaction({
      moneyEpoch: 0,
      idempotencyKey: key(),
      type: "expense",
      date: TODAY,
      amount: 1_000,
      accountId: FX.accounts.bank,
      splits: [{ categoryId: FX.categories.groceries, amount: 1_000 }],
    });
    expect(spent.ok).toBe(true);
    expect(await available()).toBe(130_000);
  });

  it("lấy ra quá số đang có bị chặn", async () => {
    await setPool(10_000);
    const res = await adjustSavings({
      moneyEpoch: 0,
      idempotencyKey: key(),
      amount: -20_000,
      accountId: FX.accounts.bank,
      date: TODAY,
    });
    expect(res).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await available()).toBe(10_000);
  });
});

describe("sổ gửi là khoản riêng", () => {
  it("mở sổ không đổi tự do, không đổi số dư tài khoản, gửi lại không tạo hai sổ", async () => {
    await setPool(300_000);
    const balancesBefore = (await getAccounts()).accounts.map((a) => a.balance);
    const input = {
      moneyEpoch: 0,
      idempotencyKey: key(),
      name: "Sổ SMBC",
      amount: 100_000,
      ratePercent: "0,3",
      compounding: "monthly" as const,
      taxProfile: "japan" as const,
      openDate: TODAY,
    };
    const res = await openSavingsBook(input);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.available).toBe(300_000);
    expect(res.data.book).toMatchObject({
      name: "Sổ SMBC",
      principal: 100_000,
      ratePpm: 300,
      valueToday: 100_000,
      closedDate: null,
    });
    expect(res.data.book.projections.map((p) => p.months)).toEqual([3, 6, 12, 24, 36, 60]);
    expect(res.data.book.projections.at(-1)!.value).toBeGreaterThan(100_000);
    expect(await openSavingsBook(input)).toMatchObject({ ok: true, replayed: true });
    expect(await available()).toBe(300_000);
    expect((await getAccounts()).accounts.map((a) => a.balance)).toEqual(balancesBefore);

    const vm = await getSavingsPool();
    expect(vm.books).toHaveLength(1);
    expect(vm.breakdown.openBooksValue).toBe(100_000);
    expect(vm.totalWithBooks).toBe(300_000 + vm.breakdown.goalsHeld + 100_000);
  });

  it("mở sổ lớn hơn tự do vẫn được (không lấy từ tự do)", async () => {
    await setPool(50_000);
    expect(await open(60_000)).toMatchObject({ ok: true });
    expect(await available()).toBe(50_000);
  });

  it("lãi suất sai định dạng → VALIDATION ở ratePercent", async () => {
    const res = await open(10_000, { ratePercent: "abc" });
    expect(res).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });

  it("rút sổ: giá trị ngày rút (gốc + lãi sau thuế); tự do không đổi; xóa sổ: như chưa mở", async () => {
    await setPool(1_000);
    const a = await open(1_000_000, { compounding: "annual", openDate: "2025-12-15" });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    // Mở từ một năm trước (365 ngày, 0,3 %): lãi 3.000, thuế 20,315 % → ròng 2.391.
    expect(a.data.book.valueToday).toBe(1_002_391);
    const closed = await closeSavingsBook({ moneyEpoch: 0, id: a.data.book.id, closeDate: TODAY });
    expect(closed).toMatchObject({
      ok: true,
      data: { book: { closedDate: TODAY, payout: 1_002_391 }, available: 1_000 },
    });
    const vm = await getSavingsPool();
    expect(vm.books).toHaveLength(0);
    expect(vm.closedBooks).toHaveLength(1);

    const b = await open(400_000);
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const del = await deleteSavingsBook({ id: b.data.book.id });
    expect(del).toMatchObject({ ok: true, data: { available: 1_000 } });
    expect(await deleteSavingsBook({ id: b.data.book.id })).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });

  it("sao lưu có sổ và lịch sử bổ sung", async () => {
    await setPool(80_000);
    await open(30_000);
    const data = await exportBackupData(t.db);
    expect(data.savings_books).toHaveLength(1);
    expect((data.savings_adjustments ?? []).length).toBeGreaterThanOrEqual(1);
  });
});

describe("cho vay lấy từ Tiết kiệm tự do", () => {
  const lend = (amount: number) =>
    createLoan({
      moneyEpoch: 0,
      idempotencyKey: key(),
      direction: "lent",
      counterpartyKind: "person",
      counterpartyName: "An",
      amount,
      startDate: TODAY,
      accountId: FX.accounts.bank,
    });

  it("vượt tự do thì chặn; tiền ra khỏi tài khoản nên tự do giảm; được trả thì cộng lại", async () => {
    await setPool(30_000);
    expect(await lend(50_000)).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fieldErrors: { amount: [expect.stringContaining("Tối đa")] } },
    });
    const loan = await lend(20_000);
    expect(loan.ok).toBe(true);
    if (!loan.ok) return;
    expect(await available()).toBe(10_000);
    expect((await getSavingsPool()).breakdown.lentOut).toBe(20_000);
    const paid = await recordLoanPayment({
      moneyEpoch: 0,
      idempotencyKey: key(),
      loanId: loan.data.loan.id,
      amount: 5_000,
      date: TODAY,
      accountId: FX.accounts.bank,
    });
    expect(paid.ok).toBe(true);
    expect(await available()).toBe(15_000);
  });

  it("khoản cho vay có từ trước không đổi tự do", async () => {
    await setPool(0);
    const res = await createLoan({
      moneyEpoch: 0,
      idempotencyKey: key(),
      direction: "lent",
      counterpartyKind: "person",
      counterpartyName: "Bình",
      amount: 40_000,
      startDate: TODAY,
      accountId: FX.accounts.bank,
      recordDisbursement: false,
    });
    expect(res.ok).toBe(true);
    expect(await available()).toBe(0);
  });
});

describe("sổ gửi không đụng sổ cái", () => {
  it("mở/rút sổ không tạo giao dịch", async () => {
    const before = (await t.db.select().from(s.transactions)).length;
    const a = await open(50_000);
    if (a.ok) await closeSavingsBook({ moneyEpoch: 0, id: a.data.book.id, closeDate: TODAY });
    expect((await t.db.select().from(s.transactions)).length).toBe(before);
  });
});

describe("D35: rút khẩn cấp", () => {
  const withdraw = (amount: number, reason: string) =>
    emergencyWithdraw({ moneyEpoch: 0, idempotencyKey: key(), amount, reason });

  it("bắt buộc lý do, không vượt Tổng, trừ đúng một lần kể cả khi ghi khoản chi", async () => {
    await setPool(50_000);
    expect(await withdraw(10_000, "gấp")).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fieldErrors: { reason: [expect.any(String)] } },
    });
    expect(await withdraw(60_000, "Sửa xe máy hỏng")).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fieldErrors: { amount: [expect.stringContaining("Tối đa")] } },
    });
    const res = await withdraw(20_000, "Sửa xe máy hỏng");
    expect(res).toMatchObject({
      ok: true,
      data: {
        available: 30_000,
        withdrawal: { amount: 20_000, reason: "Sửa xe máy hỏng", categoryName: "Khẩn cấp" },
      },
    });
    const vm = await getSavingsPool();
    expect(vm.emergencies[0]).toMatchObject({ amount: 20_000, reason: "Sửa xe máy hỏng" });
    const cat = vm.expenseCategories.find((c) => c.name === "Khẩn cấp")!;
    expect(cat).toBeDefined();
    const spent = await createTransaction({
      moneyEpoch: 0,
      idempotencyKey: key(),
      type: "expense",
      date: TODAY,
      amount: 20_000,
      accountId: FX.accounts.bank,
      splits: [{ categoryId: cat.id, amount: 20_000 }],
    });
    expect(spent.ok).toBe(true);
    expect(await available()).toBe(30_000);
  });
});

describe("D46: các lỗi từ đợt kiểm thử", () => {
  it("BUG-01: chi ghi trước cho ngày sau không làm Tiết kiệm tự do tăng; bất biến vẫn đúng", async () => {
    await setPool(200_000);
    const cur = (await getSavingsPool()).breakdown.currentPeriod!;
    const later = "2026-12-20" < cur.endExclusive ? "2026-12-20" : TODAY;
    expect(later > TODAY).toBe(true);
    const res = await createTransaction({
      moneyEpoch: 0,
      idempotencyKey: key(),
      type: "expense",
      date: later,
      amount: 80_000,
      accountId: FX.accounts.bank,
      splits: [{ categoryId: FX.categories.groceries, amount: 80_000 }],
    });
    expect(res.ok).toBe(true);
    const vm = await getSavingsPool();
    expect(vm.available).toBe(200_000);
    expect(vm.breakdown.currentPeriod!.scheduledSpent).toBe(80_000);
    const accounts = await getAccounts();
    expect(vm.available + vm.breakdown.currentPeriod!.remaining + vm.breakdown.goalsHeld).toBe(
      accounts.totals.net,
    );
  });

  it("POT-03: khoản bổ sung cũ chưa gắn tài khoản không được cộng; ghi vào tài khoản thì được cộng, một lần", async () => {
    await setPool(50_000);
    const [legacy] = await t.db
      .insert(sv.savingsAdjustments)
      .values({ date: TODAY, amount: 7_000, note: "Tiền từ nhà", idempotencyKey: key() })
      .returning();
    let vm = await getSavingsPool();
    expect(vm.available).toBe(50_000);
    expect(vm.adjustments.find((a) => a.id === legacy!.id)?.linked).toBe(false);

    const input = { moneyEpoch: 0, id: legacy!.id, accountId: FX.accounts.bank };
    expect(await linkSavingsAdjustment(input)).toMatchObject({
      ok: true,
      data: { available: 57_000 },
    });
    expect(await linkSavingsAdjustment(input)).toMatchObject({ ok: true, replayed: true });
    vm = await getSavingsPool();
    expect(vm.available).toBe(57_000);
    expect(vm.adjustments.find((a) => a.id === legacy!.id)?.linked).toBe(true);
    // Khoản bổ sung mới (qua tài khoản) luôn đã gắn.
    expect(vm.adjustments.filter((a) => a.id !== legacy!.id).every((a) => a.linked)).toBe(true);
  });
});
