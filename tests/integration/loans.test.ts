/**
 * D27: cho vay / đang nợ trên DB thật đã migrate + fixture. Kiểm: cổng chủ sở hữu, tạo khoản kèm
 * chuyển nội bộ (không là chi/thu), idempotency, trả một phần/vượt số/tất toán, lãi, khoản có từ
 * trước, lịch trả góp + dự báo dòng tiền không tính trùng, hợp đồng xô 20 %, moneyEpoch, lưu trữ,
 * ẩn khỏi ô chọn chung, chặn ghi chi/thu lên tài khoản vay, sao lưu/khôi phục/wipe.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as l from "@/db/loans-schema";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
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

import {
  archiveLoan,
  createLoan,
  deleteLoan,
  restoreLoan,
  writeOffLoan,
  recordLoanPayment,
  settleLoan,
  updateLoan,
} from "@/server/actions/loans";
import { createTransaction } from "@/server/actions/transactions";
import { updateAccount } from "@/server/actions/accounts";
import {
  getLoan,
  getLoanReminders,
  getLoanRepaymentsDue,
  getLoans,
  getLoansByCounterparty,
} from "@/server/queries/loans";
import { getAccounts } from "@/server/queries/accounts";
import { getFormOptions } from "@/server/queries/reference";
import { getCashflow } from "@/server/queries/cashflow";
import { exportBackupData, restoreBusinessData, wipeBusinessData } from "@/server/repo/backup";
import { withWriteTransaction } from "@/server/repo/executor";

const TODAY = "2026-12-15";
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;
const key = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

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
  // D33/D44: cho vay chỉ được tối đa Tiết kiệm tự do (theo số dư tài khoản); thêm một tài khoản
  // vốn riêng (không tính vào dòng tiền) để các ca cho vay không bị chặn.
  await t.db.insert(s.accounts).values({
    id: "acc_test_capital",
    name: "Vốn test",
    type: "bank",
    openingBalance: 10_000_000,
    openingDate: "2026-01-01" as LocalDate,
    includeInCashflow: false,
    sortOrder: 99,
  });
});
afterEach(() => t?.cleanup());

const bankBalance = async () =>
  (await getAccounts()).accounts.find((a) => a.id === FX.accounts.bank)!.balance;

const lendToAn = (overrides: Record<string, unknown> = {}) =>
  createLoan({
    moneyEpoch: 0,
    idempotencyKey: key(1),
    direction: "lent",
    counterpartyKind: "person",
    counterpartyName: "An",
    amount: "¥50.000",
    startDate: "2026-12-10",
    accountId: FX.accounts.bank,
    dueDate: "2026-12-31",
    ...overrides,
  });

describe("cổng chủ sở hữu", () => {
  it("action trả UNAUTHORIZED, query ném", async () => {
    state.authorized = false;
    const res = await lendToAn();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("UNAUTHORIZED");
    await expect(getLoans()).rejects.toThrow();
  });
});

describe("cho vay", () => {
  it("tạo khoản = chuyển nội bộ, idempotent, ẩn khỏi tài khoản và ô chọn chung", async () => {
    const before = await bankBalance();
    const res = await lendToAn();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const { loan, transactionIds } = res.data;
    expect(loan).toMatchObject({
      direction: "lent",
      label: "Cho vay · An",
      principal: 50_000,
      repaid: 0,
      outstanding: 50_000,
      status: "open",
      counterparty: { kind: "person", name: "An" },
    });
    expect(transactionIds).toHaveLength(1);
    const tx = await t.db
      .select()
      .from(s.transactions)
      .where(eq(s.transactions.id, transactionIds[0]!))
      .get();
    expect(tx).toMatchObject({ type: "transfer", accountId: FX.accounts.bank, amount: 50_000 });
    expect(await bankBalance()).toBe(before - 50_000);

    // Gửi lại cùng khóa: không tạo thêm.
    const again = await lendToAn();
    expect(again.ok && again.replayed).toBe(true);
    expect(await t.db.select().from(l.loans)).toHaveLength(1);
    expect(await bankBalance()).toBe(before - 50_000);

    // Tài khoản vay không nằm trong trang Tài khoản/ô chọn chung.
    expect((await getAccounts()).accounts.some((a) => a.id === loan.accountId)).toBe(false);
    expect((await getFormOptions()).accounts.some((a) => a.id === loan.accountId)).toBe(false);

    const vm = await getLoans();
    expect(vm.totals).toMatchObject({ owedToMe: 50_000, iOwe: 0, openCount: 1 });
    expect(vm.byCounterparty).toHaveLength(1);
    expect(vm.upcoming[0]).toMatchObject({ date: "2026-12-31", amount: 50_000, overdue: false });
    expect(vm.accounts.some((a) => a.type === "credit_card")).toBe(false);
    // Tên người mới đã thành một người trong bảng Người, dùng lại khi tạo khoản thứ hai.
    expect(vm.people.map((p) => p.name)).toContain("An");
    const second = await lendToAn({ idempotencyKey: key(2), counterpartyName: "an", amount: 1000 });
    expect(second.ok && second.data.loan.counterparty.person?.id).toBe(
      loan.counterparty.person?.id,
    );
    expect((await getLoansByCounterparty())[0]).toMatchObject({ owedToMe: 51_000, net: 51_000 });
  });

  it("trả một phần, vượt số còn lại, tất toán, tất toán lại; lưu trữ chỉ khi hết nợ", async () => {
    const created = await lendToAn();
    if (!created.ok) throw new Error(created.error.message);
    const loanId = created.data.loan.id;
    const before = await bankBalance();

    const part = await recordLoanPayment({
      moneyEpoch: 0,
      idempotencyKey: key(10),
      loanId,
      amount: 20_000,
      date: "2026-12-12",
    });
    expect(part.ok && part.data.loan).toMatchObject({ repaid: 20_000, outstanding: 30_000 });
    expect(await bankBalance()).toBe(before + 20_000);
    const replay = await recordLoanPayment({
      moneyEpoch: 0,
      idempotencyKey: key(10),
      loanId,
      amount: 20_000,
      date: "2026-12-12",
    });
    expect(replay.ok && replay.replayed).toBe(true);
    expect(await bankBalance()).toBe(before + 20_000);

    const over = await recordLoanPayment({
      moneyEpoch: 0,
      idempotencyKey: key(11),
      loanId,
      amount: 30_001,
      date: "2026-12-12",
    });
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.error.code).toBe("VALIDATION");
      expect(over.error.fieldErrors?.amount?.[0]).toContain("¥30.000");
      expect(over.error.details?.outstanding).toBe(30_000);
    }

    const early = await archiveLoan({ id: loanId });
    expect(!early.ok && early.error.code).toBe("VALIDATION");

    const settled = await settleLoan({
      moneyEpoch: 0,
      idempotencyKey: key(12),
      loanId,
      date: "2026-12-14",
      interest: { amount: 500 },
    });
    expect(settled.ok).toBe(true);
    if (!settled.ok) return;
    expect(settled.data.loan).toMatchObject({
      outstanding: 0,
      status: "settled",
      settledOn: "2026-12-14",
      nextDue: null,
    });
    expect(settled.data.transactionIds).toHaveLength(2);
    // Lãi cho vay = khoản thu riêng, danh mục "Lãi cho vay" được tạo.
    const interest = await t.db
      .select()
      .from(s.transactions)
      .where(eq(s.transactions.id, settled.data.transactionIds[1]!))
      .get();
    expect(interest).toMatchObject({ type: "income", amount: 500 });
    const cats = await t.db.select().from(s.categories).where(eq(s.categories.name, "Lãi cho vay"));
    expect(cats).toHaveLength(1);
    expect(await bankBalance()).toBe(before + 50_000 + 500);

    const twice = await settleLoan({
      moneyEpoch: 0,
      idempotencyKey: key(13),
      loanId,
      date: "2026-12-14",
    });
    expect(!twice.ok && twice.error).toMatchObject({
      code: "CONFLICT",
      details: { reason: "settled" },
    });

    const archived = await archiveLoan({ id: loanId });
    expect(archived.ok && archived.data.loan.archived).toBe(true);
    const afterArchive = await recordLoanPayment({
      moneyEpoch: 0,
      idempotencyKey: key(14),
      loanId,
      amount: 1,
      date: "2026-12-14",
    });
    expect(!afterArchive.ok && afterArchive.error.code).toBe("ARCHIVED");
    const detail = await getLoan({ id: loanId });
    expect(detail?.entries.map((e) => e.kind)).toEqual(["repayment", "repayment", "disbursement"]);
  });

  it("chặn ghi chi/thu lên tài khoản vay và sửa tài khoản vay ở trang Tài khoản", async () => {
    const created = await lendToAn();
    if (!created.ok) throw new Error(created.error.message);
    const accountId = created.data.loan.accountId;
    const expense = await createTransaction({
      moneyEpoch: 0,
      idempotencyKey: key(20),
      type: "expense",
      date: "2026-12-12",
      amount: 100,
      accountId,
      splits: [{ categoryId: FX.categories.dining, amount: 100 }],
    });
    expect(!expense.ok && expense.error.fieldErrors?.accountId?.[0]).toContain("chuyển nội bộ");
    const rename = await updateAccount({ moneyEpoch: 0, id: accountId, name: "X" });
    expect(!rename.ok && rename.error.code).toBe("VALIDATION");
  });

  it("moneyEpoch lệch → CONFLICT, không ghi gì", async () => {
    const res = await lendToAn({ moneyEpoch: 7 });
    expect(!res.ok && res.error.details?.reason).toBe("currency_changed");
    expect(await t.db.select().from(l.loans)).toHaveLength(0);
  });
});

describe("đang nợ", () => {
  const borrowFromBank = (overrides: Record<string, unknown> = {}) =>
    createLoan({
      moneyEpoch: 0,
      idempotencyKey: key(30),
      direction: "borrowed",
      counterpartyKind: "organization",
      counterpartyName: "Ngân hàng X",
      label: "Vay mua xe",
      amount: 90_000,
      startDate: "2026-12-01",
      accountId: FX.accounts.bank,
      recordDisbursement: false,
      installment: { amount: 30_000, firstDueDate: "2026-12-20", intervalMonths: 1 },
      ...overrides,
    });

  it("khoản có từ trước: không có dòng tiền, lịch trả góp, vào dự báo không tính trùng", async () => {
    const before = await bankBalance();
    const cfBefore = await getCashflow();
    const res = await borrowFromBank();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.transactionIds).toEqual([]);
    expect(res.data.loan).toMatchObject({
      direction: "borrowed",
      principal: 90_000,
      outstanding: 90_000,
      counterparty: { kind: "organization", name: "Ngân hàng X" },
      nextDue: { date: "2026-12-20", amount: 30_000, installmentNo: 1 },
    });
    expect(await bankBalance()).toBe(before);

    const cf = await getCashflow();
    const loanLines = cf.components.filter((c) => c.source === "loan");
    const dueBeforePayday = loanLines.reduce((sum, c) => sum - c.amount, 0);
    expect(dueBeforePayday).toBeGreaterThan(0);
    expect(cf.availableUntilPayday).toBe(cfBefore.availableUntilPayday - dueBeforePayday);

    // Trả trước kỳ 1 bằng giao dịch ghi cho ngày tương lai: lần đến hạn giảm tương ứng.
    const pay = await recordLoanPayment({
      moneyEpoch: 0,
      idempotencyKey: key(31),
      loanId: res.data.loan.id,
      amount: 30_000,
      date: "2026-12-20",
      interest: { amount: 1_200 },
    });
    expect(pay.ok).toBe(true);
    const cfAfter = await getCashflow();
    expect(cfAfter.components.some((c) => c.source === "loan" && c.date === "2026-12-20")).toBe(
      false,
    );
    // Dự báo: đúng một lần ra 30.000 (giao dịch) + lãi, không thêm khoản ảo cùng ngày.
    expect(cfAfter.availableUntilPayday).toBe(
      cfBefore.availableUntilPayday - 30_000 - 1_200 - (dueBeforePayday - 30_000),
    );
    const cats = await t.db.select().from(s.categories).where(eq(s.categories.name, "Lãi vay"));
    expect(cats[0]).toMatchObject({ kind: "expense", spendingGroup: "fixed" });

    const due = await getLoanRepaymentsDue({ start: "2026-12-25", endExclusive: "2027-01-25" });
    expect(due.items.map((d) => [d.date, d.amount])).toEqual([["2027-01-20", 30_000]]);
    expect(due.total).toBe(30_000);
    const reminders = await getLoanReminders();
    expect(reminders.totals.iOwe).toBe(60_000);
  });

  it("hợp đồng xô 20 %: gồm lần quá hạn khi kỳ chứa hôm nay, bỏ khoản cho vay", async () => {
    await borrowFromBank({ installment: { amount: 30_000, firstDueDate: "2026-12-05" } });
    await lendToAn({ idempotencyKey: key(32) });
    const due = await getLoanRepaymentsDue({ start: "2026-11-25", endExclusive: "2026-12-25" });
    expect(due.items.map((d) => [d.date, d.overdue, d.direction])).toEqual([
      ["2026-12-05", true, "borrowed"],
    ]);
    const later = await getLoanRepaymentsDue({ start: "2027-01-01", endExclusive: "2027-02-01" });
    expect(later.items.map((d) => d.date)).toEqual(["2027-01-05"]);
    await expect(
      getLoanRepaymentsDue({ start: "2027-01-01", endExclusive: "2027-01-01" }),
    ).rejects.toThrow();
  });

  it("sửa: đặt hạn một lần xóa lịch trả góp, đổi tên đổi tên tài khoản vay", async () => {
    const res = await borrowFromBank();
    if (!res.ok) throw new Error(res.error.message);
    const upd = await updateLoan({
      moneyEpoch: 0,
      id: res.data.loan.id,
      expectedUpdatedAt: res.data.loan.updatedAt,
      label: "Vay xe máy",
      dueDate: "2027-03-01",
    });
    expect(upd.ok && upd.data.loan).toMatchObject({
      label: "Vay xe máy",
      dueDate: "2027-03-01",
      installment: null,
      nextDue: { date: "2027-03-01", amount: 90_000 },
    });
    const stale = await updateLoan({
      moneyEpoch: 0,
      id: res.data.loan.id,
      expectedUpdatedAt: 1,
      note: "x",
    });
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");
  });
});

describe("xóa nợ và xóa khoản nhập nhầm", () => {
  it("cho vay không đòi được = khoản chi Nợ khó đòi trên tài khoản cho vay, tiền thật không đổi", async () => {
    const created = await lendToAn();
    if (!created.ok) throw new Error(created.error.message);
    const loanId = created.data.loan.id;
    await recordLoanPayment({
      moneyEpoch: 0,
      idempotencyKey: key(40),
      loanId,
      amount: 10_000,
      date: "2026-12-11",
    });
    const before = await bankBalance();
    const input = { moneyEpoch: 0, idempotencyKey: key(41), loanId, date: "2026-12-15" };
    const res = await writeOffLoan(input);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.loan).toMatchObject({
      repaid: 10_000,
      writtenOff: 40_000,
      outstanding: 0,
      status: "settled",
      nextDue: null,
    });
    const tx = await t.db
      .select()
      .from(s.transactions)
      .where(eq(s.transactions.id, res.data.transactionIds[0]!))
      .get();
    expect(tx).toMatchObject({
      type: "expense",
      amount: 40_000,
      accountId: created.data.loan.accountId,
    });
    const cat = await t.db.select().from(s.categories).where(eq(s.categories.name, "Nợ khó đòi"));
    expect(cat[0]).toMatchObject({ kind: "expense", spendingGroup: "one_off" });
    expect(await bankBalance()).toBe(before);
    expect((await getLoans()).totals.owedToMe).toBe(0);
    const replay = await writeOffLoan(input);
    expect(replay.ok && replay.replayed).toBe(true);
    const again = await writeOffLoan({ ...input, idempotencyKey: key(42) });
    expect(!again.ok && again.error.details?.reason).toBe("settled");
    expect((await getLoan({ id: loanId }))?.entries[0]?.kind).toBe("write_off");
    // Không xóa được khoản đã có lần trả.
    const del = await deleteLoan({ id: loanId });
    expect(!del.ok && del.error.details?.reason).toBe("has_payments");
  });

  it("đang nợ được miễn = khoản thu Được miễn nợ; moneyEpoch lệch thì không ghi", async () => {
    const res = await createLoan({
      moneyEpoch: 0,
      idempotencyKey: key(43),
      direction: "borrowed",
      counterpartyKind: "person",
      counterpartyName: "Chi",
      amount: 8_000,
      startDate: "2026-12-01",
      accountId: FX.accounts.bank,
      recordDisbursement: false,
    });
    if (!res.ok) throw new Error(res.error.message);
    const stale = await writeOffLoan({
      moneyEpoch: 9,
      idempotencyKey: key(44),
      loanId: res.data.loan.id,
      date: "2026-12-15",
    });
    expect(!stale.ok && stale.error.details?.reason).toBe("currency_changed");
    const ok = await writeOffLoan({
      moneyEpoch: 0,
      idempotencyKey: key(45),
      loanId: res.data.loan.id,
      date: "2026-12-15",
    });
    expect(ok.ok && ok.data.loan).toMatchObject({ outstanding: 0, writtenOff: 8_000 });
    const cat = await t.db.select().from(s.categories).where(eq(s.categories.name, "Được miễn nợ"));
    expect(cat[0]?.kind).toBe("income");
  });

  it("xóa khoản chưa có lần trả: giao dịch giải ngân bị xóa mềm, Hoàn tác khôi phục đúng", async () => {
    const before = await bankBalance();
    const created = await lendToAn();
    if (!created.ok) throw new Error(created.error.message);
    const loanId = created.data.loan.id;
    expect(await bankBalance()).toBe(before - 50_000);

    const del = await deleteLoan({ id: loanId });
    expect(del.ok && del.data.loan.deleted).toBe(true);
    expect(await bankBalance()).toBe(before);
    expect((await getLoans()).loans).toHaveLength(0);
    expect(await getLoan({ id: loanId })).toBeNull();
    const pay = await recordLoanPayment({
      moneyEpoch: 0,
      idempotencyKey: key(46),
      loanId,
      amount: 1,
      date: "2026-12-12",
    });
    expect(!pay.ok && pay.error.code).toBe("NOT_FOUND");
    const delAgain = await deleteLoan({ id: loanId });
    expect(delAgain.ok && delAgain.replayed).toBe(true);

    const back = await restoreLoan({ id: loanId });
    expect(back.ok && back.data.loan).toMatchObject({ deleted: false, outstanding: 50_000 });
    expect(back.ok && back.data.transactionIds).toEqual(created.data.transactionIds);
    expect(await bankBalance()).toBe(before - 50_000);
    expect((await getLoans()).totals.owedToMe).toBe(50_000);
  });
});

describe("sao lưu", () => {
  it("xuất có bảng loans, wipe xóa sạch, khôi phục lại đủ; tệp cũ thiếu loans vẫn khôi phục", async () => {
    await lendToAn();
    const data = await exportBackupData(t.db);
    expect(data.loans).toHaveLength(1);
    await withWriteTransaction(t.db, (tx) => wipeBusinessData(tx));
    expect(await t.db.select().from(l.loans)).toHaveLength(0);
    await withWriteTransaction(t.db, (tx) => restoreBusinessData(tx, data));
    expect((await getLoans()).totals.owedToMe).toBe(50_000);
    const old = { ...data };
    delete old.loans;
    await withWriteTransaction(t.db, (tx) => restoreBusinessData(tx, old));
    expect(await t.db.select().from(l.loans)).toHaveLength(0);
  });
});
