/**
 * Backend Đợt 3 (B): báo cáo so sánh, chi hộ/chia tiền, liên kết hoàn tiền, xuất CSV, sao lưu/khôi phục.
 * DB libSQL thật đã migrate + fixture; chỉ giả lập đăng nhập (D8) và `next/cache`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import * as planning from "@/db/planning-schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { privateJson } from "@/server/auth/http";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db, authorized: true, getDbCalls: 0 }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({
  getDb: vi.fn(async () => {
    state.getDbCalls += 1;
    return state.db;
  }),
}));
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  const denied = { code: "UNAUTHORIZED", message: "Cần đăng nhập" };
  return {
    requireOwner: vi.fn(async () => {
      if (!state.authorized) throw new Error("NEXT_REDIRECT:/login");
      return session;
    }),
    requireOwnerForAction: vi.fn(async () =>
      state.authorized ? { ok: true, session } : { ok: false, error: denied },
    ),
    requireOwnerForRoute: vi.fn(async () =>
      state.authorized
        ? { ok: true, session }
        : { ok: false, response: privateJson({ error: denied }, { status: 401 }) },
    ),
  };
});

import { GET as backupRoute } from "@/app/api/backup/route";
import { GET as csvRoute } from "@/app/api/export/transactions.csv/route";
import * as backupActions from "@/server/actions/backup";
import * as transactionsActions from "@/server/actions/transactions";
import * as sharingActions from "@/server/actions/sharing";
import * as reportQueries from "@/server/queries/reports";
import * as sharingQueries from "@/server/queries/sharing";
import { buildBackupSpec } from "@/server/repo/backup";
import { transactionsRepo, withWriteTransaction } from "@/server/repo";
import { sharingInvariantHolds } from "@/domain/sharing";
import { parseBackup } from "@/domain/backup";
import { loadSharingState, computeAllShares } from "@/server/repo/sharing";
import { sql } from "drizzle-orm";

const TODAY = "2026-12-13";
const key = () => crypto.randomUUID();
let t: TestDb;
const extra: TestDb[] = [];
const previousFixedNow = process.env.APP_FIXED_NOW;

beforeEach(async () => {
  process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
  t = await createTestDb();
  state.db = t.db;
  state.authorized = true;
  state.getDbCalls = 0;
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => {
  t?.cleanup();
  for (const e of extra.splice(0)) e.cleanup();
  if (previousFixedNow === undefined) delete process.env.APP_FIXED_NOW;
  else process.env.APP_FIXED_NOW = previousFixedNow;
});

// ---------------------------------------------------------------------------
// Dữ liệu mẫu cho chia tiền
// ---------------------------------------------------------------------------

const MERCHANT = "Nhà hàng chia tiền";
const PERIOD = { kind: "payPeriod", anchor: TODAY } as const;

async function addTx(input: Parameters<typeof transactionsRepo.createTransaction>[1]) {
  const out = await withWriteTransaction(t.db, (tx) =>
    transactionsRepo.createTransaction(tx, input),
  );
  return out.data;
}

/** Chi ¥6.000 (Ăn ngoài, ví Ngân hàng), chia: mình 3.000, A 2.000, B 1.000. */
async function sharedDinner() {
  const dinner = await addTx({
    type: "expense",
    date: "2026-12-10",
    amount: 6000,
    accountId: FX.accounts.bank,
    merchant: MERCHANT,
    splits: [{ categoryId: FX.categories.dining, amount: 6000 }],
    idempotencyKey: key(),
  });
  const splitId = dinner.splits[0]!.id;
  const a = await sharingActions.createPerson({ name: "An" });
  const b = await sharingActions.createPerson({ name: "Bình" });
  if (!a.ok || !b.ok) throw new Error("createPerson failed");
  const share = await sharingActions.upsertCostShare({
    moneyEpoch: 0,
    splitId,
    kind: "split",
    myShare: 3000,
    participants: [
      { personId: a.data.id, amount: 2000 },
      { personId: b.data.id, amount: 1000 },
    ],
  });
  if (!share.ok) throw new Error(JSON.stringify(share.error));
  return { dinner, splitId, a: a.data, b: b.data, share: share.data };
}

async function reimbursement(participantId: string, amount: number) {
  const income = await addTx({
    type: "income",
    date: "2026-12-11",
    amount,
    accountId: FX.accounts.bank,
    splits: [{ categoryId: FX.categories.income, amount }],
    idempotencyKey: key(),
  });
  const res = await sharingActions.linkReimbursement({
    moneyEpoch: 0,
    incomeTransactionId: income.transaction.id,
    links: [{ participantId, amount }],
  });
  if (!res.ok) throw new Error(JSON.stringify(res.error));
  return income;
}

const count = async (table: string) => {
  const r = await t.db.$client.execute(`SELECT count(*) AS n FROM ${table}`);
  return Number(r.rows[0]?.n);
};

// ---------------------------------------------------------------------------
// Chi hộ / chia tiền
// ---------------------------------------------------------------------------

describe("chi hộ / chia tiền", () => {
  it("ví dụ thiết kế: chi 6.000, mình 3.000, A 2.000, B 1.000, đã nhận 2.000 → ví −4.000, phần mình 3.000, còn nhận 1.000", async () => {
    const { share, a } = await sharedDinner();
    expect(share.myNetCost).toBe(3000);
    const aPart = share.participants.find((p) => p.person.id === a.id)!;
    await reimbursement(aPart.id, 2000);
    const state2 = await loadSharingState(t.db);
    const [comp] = computeAllShares(state2);
    expect(comp!.result.walletMovement).toBe(-4000);
    expect(comp!.result.myShareNet).toBe(3000);
    expect(comp!.result.outstandingTotal).toBe(1000);
    expect(sharingInvariantHolds(comp!.result)).toBe(true);
    const balances = await sharingQueries.getPeopleBalances();
    expect(balances.totalOutstanding).toBe(1000);
    expect(balances.people.find((p) => p.id === a.id)).toMatchObject({
      owed: 2000,
      received: 2000,
      outstanding: 0,
    });
  });

  it("tổng lệch → VALIDATION, không ghi gì", async () => {
    const dinner = await addTx({
      type: "expense",
      date: "2026-12-10",
      amount: 6000,
      accountId: FX.accounts.bank,
      splits: [{ categoryId: FX.categories.dining, amount: 6000 }],
      idempotencyKey: key(),
    });
    const a = await sharingActions.createPerson({ name: "An" });
    if (!a.ok) throw new Error("x");
    const bad = await sharingActions.upsertCostShare({
      moneyEpoch: 0,
      splitId: dinner.splits[0]!.id,
      kind: "split",
      myShare: 3000,
      participants: [{ personId: a.data.id, amount: 2000 }],
    });
    expect(bad).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await count("cost_shares")).toBe(0);
    expect(await count("cost_share_participants")).toBe(0);
  });

  it("gửi lại và gửi song song cùng nội dung: một bộ chia, kết quả như nhau", async () => {
    const dinner = await addTx({
      type: "expense",
      date: "2026-12-10",
      amount: 6000,
      accountId: FX.accounts.bank,
      splits: [{ categoryId: FX.categories.dining, amount: 6000 }],
      idempotencyKey: key(),
    });
    const a = await sharingActions.createPerson({ name: "An" });
    if (!a.ok) throw new Error("x");
    const input = {
      splitId: dinner.splits[0]!.id,
      kind: "split" as const,
      myShare: 4000,
      participants: [{ personId: a.data.id, amount: 2000 }],
    };
    const results = await Promise.all([
      sharingActions.upsertCostShare({ moneyEpoch: 0, ...input }),
      sharingActions.upsertCostShare({ moneyEpoch: 0, ...input }),
      sharingActions.upsertCostShare({ moneyEpoch: 0, ...input }),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(await count("cost_shares")).toBe(1);
    expect(await count("cost_share_participants")).toBe(1);
    const again = await sharingActions.upsertCostShare({ moneyEpoch: 0, ...input });
    expect(again).toMatchObject({ ok: true, replayed: true });
  });

  it("tạo người trùng tên: trả người đã có", async () => {
    const first = await sharingActions.createPerson({ name: "Chi" });
    const second = await sharingActions.createPerson({ name: "  chi " });
    expect(first.ok && second.ok && second.replayed).toBe(true);
    expect(await count("people")).toBe(1);
  });

  it("khoản nhận lại: gửi lại cùng nội dung là replayed; vượt số tiền thu → rollback", async () => {
    const { share, a, b } = await sharedDinner();
    const aPart = share.participants.find((p) => p.person.id === a.id)!;
    const bPart = share.participants.find((p) => p.person.id === b.id)!;
    const income = await addTx({
      type: "income",
      date: "2026-12-11",
      amount: 2500,
      accountId: FX.accounts.bank,
      splits: [{ categoryId: FX.categories.income, amount: 2500 }],
      idempotencyKey: key(),
    });
    const link = {
      incomeTransactionId: income.transaction.id,
      links: [{ participantId: aPart.id, amount: 2000 }],
    };
    expect(await sharingActions.linkReimbursement({ moneyEpoch: 0, ...link })).toMatchObject({
      ok: true,
    });
    expect(await sharingActions.linkReimbursement({ moneyEpoch: 0, ...link })).toMatchObject({
      ok: true,
      replayed: true,
    });
    // 2.000 + 1.000 > 2.500 của khoản thu
    const over = await sharingActions.linkReimbursement({
      moneyEpoch: 0,
      incomeTransactionId: income.transaction.id,
      links: [{ participantId: bPart.id, amount: 1000 }],
    });
    expect(over).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await count("reimbursement_links")).toBe(1);
    const gone = await sharingActions.unlinkReimbursement({
      incomeTransactionId: income.transaction.id,
      participantId: aPart.id,
    });
    expect(gone).toMatchObject({ ok: true });
    expect(await count("reimbursement_links")).toBe(0);
    expect(
      await sharingActions.unlinkReimbursement({
        incomeTransactionId: income.transaction.id,
        participantId: aPart.id,
      }),
    ).toMatchObject({ ok: true, replayed: true });
  });

  it("không xóa chia tiền hay bỏ người khi còn khoản nhận lại", async () => {
    const { share, a, splitId, b } = await sharedDinner();
    const aPart = share.participants.find((p) => p.person.id === a.id)!;
    await reimbursement(aPart.id, 1500);
    expect(await sharingActions.deleteCostShare({ splitId })).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    const drop = await sharingActions.upsertCostShare({
      moneyEpoch: 0,
      splitId,
      kind: "split",
      myShare: 5000,
      participants: [{ personId: b.id, amount: 1000 }],
    });
    expect(drop).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await count("cost_share_participants")).toBe(2);
  });

  it("liên kết hoàn tiền: từng phần, gửi lại, vượt dòng gốc → rollback; bất biến hai thước đo vẫn khớp", async () => {
    const { dinner, splitId, share, a } = await sharedDinner();
    const aPart = share.participants.find((p) => p.person.id === a.id)!;
    await reimbursement(aPart.id, 2000);
    const refund = await addTx({
      type: "refund",
      date: "2026-12-12",
      amount: 1500,
      accountId: FX.accounts.bank,
      merchant: MERCHANT,
      splits: [{ categoryId: FX.categories.dining, amount: 1500 }],
      idempotencyKey: key(),
    });
    const link = {
      refundTransactionId: refund.transaction.id,
      originalTransactionId: dinner.transaction.id,
      originalSplitId: splitId,
      amount: 1500,
    };
    const res = await sharingActions.linkRefund({ moneyEpoch: 0, ...link });
    expect(res).toMatchObject({ ok: true });
    expect(await sharingActions.linkRefund({ moneyEpoch: 0, ...link })).toMatchObject({
      ok: true,
      replayed: true,
    });
    const status = await sharingQueries.getRefundStatus({ transactionId: dinner.transaction.id });
    expect(status.lines[0]).toMatchObject({ original: 6000, refunded: 1500, refundable: 4500 });
    expect(status.unlinked).toBe(false);
    const fromRefund = await sharingQueries.getRefundStatus({
      transactionId: refund.transaction.id,
    });
    expect(fromRefund.originalTransactionId).toBe(dinner.transaction.id);

    const [comp] = computeAllShares(await loadSharingState(t.db));
    expect(sharingInvariantHolds(comp!.result)).toBe(true);
    expect(
      comp!.result.walletMovement + comp!.result.myShareNet + comp!.result.outstandingTotal,
    ).toBe(0);
    expect(comp!.result.myShareNet).toBe(2250);

    // Hoàn thứ hai vượt phần còn lại của dòng gốc (4.500) → lỗi, không để lại liên kết
    const big = await addTx({
      type: "refund",
      date: "2026-12-12",
      amount: 5000,
      accountId: FX.accounts.bank,
      splits: [{ categoryId: FX.categories.dining, amount: 5000 }],
      idempotencyKey: key(),
    });
    const before = await count("refund_links");
    const over = await sharingActions.linkRefund({
      moneyEpoch: 0,
      refundTransactionId: big.transaction.id,
      originalTransactionId: dinner.transaction.id,
      originalSplitId: splitId,
      amount: 5000,
    });
    expect(over).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await count("refund_links")).toBe(before);
    // Gỡ liên kết
    const un = await sharingActions.unlinkRefund({
      refundTransactionId: refund.transaction.id,
      originalTransactionId: dinner.transaction.id,
      originalSplitId: splitId,
    });
    expect(un).toMatchObject({ ok: true });
    expect(await count("refund_links")).toBe(0);
  });

  it("hoàn chưa liên kết được báo là unlinked", async () => {
    const refund = await addTx({
      type: "refund",
      date: "2026-12-12",
      amount: 800,
      accountId: FX.accounts.bank,
      splits: [{ categoryId: FX.categories.dining, amount: 800 }],
      idempotencyKey: key(),
    });
    const status = await sharingQueries.getRefundStatus({ transactionId: refund.transaction.id });
    expect(status.unlinked).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// D16.2: sửa giao dịch giữ id dòng tách
// ---------------------------------------------------------------------------

describe("updateTransaction giữ id dòng tách (D16.2)", () => {
  const edit = (
    dinner: Awaited<ReturnType<typeof sharedDinner>>["dinner"],
    splits: unknown[],
    amount: number,
    extra = {},
  ) =>
    transactionsActions.updateTransaction({
      moneyEpoch: 0,
      id: dinner.transaction.id,
      type: "expense",
      date: "2026-12-10",
      accountId: FX.accounts.bank,
      amount,
      merchant: MERCHANT,
      splits,
      ...extra,
    } as never);

  it("sửa số tiền một dòng: chia tiền còn nguyên, phần của tôi hấp thụ chênh lệch", async () => {
    const { dinner, splitId } = await sharedDinner();
    const res = await edit(
      dinner,
      [{ id: splitId, categoryId: FX.categories.dining, amount: 7000 }],
      7000,
    );
    expect(res).toMatchObject({ ok: true });
    const share = await sharingQueries.getCostShare({ transactionId: dinner.transaction.id });
    expect(share.splitId).toBe(splitId);
    expect(share.total).toBe(7000);
    expect(share.myShare).toBe(4000);
    expect(await count("cost_shares")).toBe(1);
  });

  it("giảm dưới phần đã chia cho người khác → CONFLICT, không đổi gì", async () => {
    const { dinner, splitId } = await sharedDinner();
    const res = await edit(
      dinner,
      [{ id: splitId, categoryId: FX.categories.dining, amount: 2000 }],
      2000,
    );
    expect(res).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    const [row] = await t.db.$client
      .execute(`SELECT amount FROM transaction_splits WHERE id = '${splitId}'`)
      .then((r) => r.rows);
    expect(Number(row!.amount)).toBe(6000);
  });

  it("bỏ dòng có chia tiền → CONFLICT kèm danh sách; confirmDetach gỡ", async () => {
    const { dinner, splitId } = await sharedDinner();
    const next = [{ categoryId: FX.categories.dining, amount: 6000 }]; // không id = dòng mới, dòng cũ bị bỏ
    const res = await edit(dinner, next, 6000);
    expect(res).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    if (!res.ok) expect(res.error.fieldErrors?.detach?.[0]).toContain(splitId);
    expect(await count("cost_shares")).toBe(1);
    const done = await edit(dinner, next, 6000, { confirmDetach: true });
    expect(done).toMatchObject({ ok: true });
    expect(await count("cost_shares")).toBe(0);
    expect(await count("cost_share_participants")).toBe(0);
  });

  it("bỏ dòng có hoàn tiền liên kết → CONFLICT; confirmDetach gỡ liên kết", async () => {
    const dinner = await addTx({
      type: "expense",
      date: "2026-12-10",
      amount: 4000,
      accountId: FX.accounts.bank,
      merchant: MERCHANT,
      splits: [{ categoryId: FX.categories.dining, amount: 4000 }],
      idempotencyKey: key(),
    });
    const splitId = dinner.splits[0]!.id;
    const refund = await addTx({
      type: "refund",
      date: "2026-12-12",
      amount: 500,
      accountId: FX.accounts.bank,
      splits: [{ categoryId: FX.categories.dining, amount: 500 }],
      idempotencyKey: key(),
    });
    await sharingActions.linkRefund({
      moneyEpoch: 0,
      refundTransactionId: refund.transaction.id,
      originalTransactionId: dinner.transaction.id,
      originalSplitId: splitId,
      amount: 500,
    });
    const next = [{ categoryId: FX.categories.groceries, amount: 4000 }];
    const res = await edit(dinner as never, next, 4000);
    expect(res).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await count("refund_links")).toBe(1);
    expect(await edit(dinner as never, next, 4000, { confirmDetach: true })).toMatchObject({
      ok: true,
    });
    expect(await count("refund_links")).toBe(0);
  });

  it("id lạ → VALIDATION; thêm dòng mới giữ dòng cũ", async () => {
    const { dinner, splitId } = await sharedDinner();
    const bad = await edit(
      dinner,
      [{ id: "khong-ton-tai", categoryId: FX.categories.dining, amount: 6000 }],
      6000,
    );
    expect(bad).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    const ok2 = await edit(
      dinner,
      [
        { id: splitId, categoryId: FX.categories.dining, amount: 6000 },
        { categoryId: FX.categories.groceries, amount: 500 },
      ],
      6500,
    );
    expect(ok2).toMatchObject({ ok: true });
    expect(await count("cost_shares")).toBe(1);
    expect(
      await count("transaction_splits WHERE transaction_id = '" + dinner.transaction.id + "'"),
    ).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Báo cáo so sánh
// ---------------------------------------------------------------------------

describe("báo cáo so sánh", () => {
  it("kỳ lương: kỳ trước cùng mốc, trung bình kỳ đã hoàn tất, nhóm chi tiêu khớp tổng", async () => {
    const report = await reportQueries.getComparisonReport({ time: PERIOD, measure: "my_cost" });
    expect(report.range.start).toBe("2026-11-25");
    expect(report.range.endExclusive).toBe("2026-12-25");
    expect(report.totals.previousRange.start).toBe("2026-10-25");
    expect(report.totals.partialPeriod).toEqual({ daysElapsed: 19, daysTotal: 30 });
    expect(report.byGroup.reduce((a, g) => a + g.total, 0)).toBe(report.totals.current);
    expect(report.rows.reduce((a, r) => a + r.total, 0)).toBe(report.totals.current);
    expect(report.wallet).toBeNull();
    // kỳ trước (25/10–24/11) hoàn tất và có dữ liệu → vào trung bình; kỳ trước nữa thiếu dữ liệu → loại
    expect(report.totals.averagePeriods).toHaveLength(1);
    expect(report.totals.excludedPeriods.length).toBeGreaterThan(0);
    expect(report.totals.average).not.toBeNull();
  });

  it("dataStart: kỳ trước ngày có dữ liệu đầu tiên được nhận diện là thiếu dữ liệu (UI3-4)", async () => {
    const report = await reportQueries.getComparisonReport({ time: PERIOD, measure: "my_cost" });
    expect(report.dataStart).toBeTruthy();
    expect(report.dataStart! <= report.totals.previousRange.start).toBe(true);
    const empty = await reportQueries.getComparisonReport({
      time: { kind: "month", anchor: "2025-01-01" },
    });
    expect(empty.dataStart).toBe(report.dataStart);
    expect(empty.range.endExclusive <= empty.dataStart!).toBe(true);
  });

  it("hàng theo cửa hàng và danh mục kèm id giao dịch gốc; đếm lần mua theo giao dịch", async () => {
    const { dinner } = await sharedDinner();
    const byMerchant = await reportQueries.getComparisonReport({
      time: PERIOD,
      breakdown: "merchant",
    });
    const row = byMerchant.rows.find((r) => r.label === MERCHANT)!;
    expect(row.count).toBe(1);
    expect(row.transactionIds).toEqual([dinner.transaction.id]);
    const byCat = await reportQueries.getComparisonReport({ time: PERIOD, breakdown: "category" });
    const dining = byCat.rows.find((r) => r.key === FX.categories.dining)!;
    expect(dining.transactionIds).toContain(dinner.transaction.id);
    expect(byCat.purchaseCount).toBeGreaterThan(0);
  });

  it("hai thước đo khớp: ví − phần tôi chịu = số còn chờ nhận (có hoàn + nhận lại)", async () => {
    const { dinner, splitId, share, a } = await sharedDinner();
    const aPart = share.participants.find((p) => p.person.id === a.id)!;
    await reimbursement(aPart.id, 2000);
    const refund = await addTx({
      type: "refund",
      date: "2026-12-12",
      amount: 1500,
      accountId: FX.accounts.bank,
      merchant: MERCHANT,
      splits: [{ categoryId: FX.categories.dining, amount: 1500 }],
      idempotencyKey: key(),
    });
    await sharingActions.linkRefund({
      moneyEpoch: 0,
      refundTransactionId: refund.transaction.id,
      originalTransactionId: dinner.transaction.id,
      originalSplitId: splitId,
      amount: 1500,
    });
    const [comp] = computeAllShares(await loadSharingState(t.db));
    const q = { time: PERIOD, merchant: MERCHANT } as const;
    const wallet = await reportQueries.getComparisonReport({ ...q, measure: "wallet" });
    const mine = await reportQueries.getComparisonReport({ ...q, measure: "my_cost" });
    expect(mine.totals.current).toBe(comp!.result.myShareNet); // 2.250
    expect(wallet.totals.current).toBe(-comp!.result.walletMovement); // 2.500
    expect(wallet.totals.current - mine.totals.current).toBe(comp!.result.outstandingTotal);
  });

  it("my_cost quy hoàn đã liên kết về ngày mua gốc; hoàn chưa liên kết giữ ở ngày hoàn", async () => {
    const dinner = await addTx({
      type: "expense",
      date: "2026-12-01",
      amount: 4000,
      accountId: FX.accounts.bank,
      merchant: "Quán thử hoàn",
      splits: [{ categoryId: FX.categories.dining, amount: 4000 }],
      idempotencyKey: key(),
    });
    const refund = await addTx({
      type: "refund",
      date: "2026-12-12",
      amount: 1000,
      accountId: FX.accounts.bank,
      merchant: "Quán thử hoàn",
      splits: [{ categoryId: FX.categories.dining, amount: 1000 }],
      idempotencyKey: key(),
    });
    const q = { merchant: "Quán thử hoàn", measure: "my_cost" as const };
    const dayOf = (to: string) => ({
      time: { kind: "custom", start: "2026-12-01", endExclusive: to } as const,
      ...q,
    });
    // chưa liên kết: ngày 1–5 chi 4.000; ngày 12 hoàn −1.000
    expect((await reportQueries.getComparisonReport(dayOf("2026-12-06"))).totals.current).toBe(
      4000,
    );
    // liên kết: ngày mua gốc đã trừ → 3.000; ngày hoàn không còn −1.000
    await sharingActions.linkRefund({
      moneyEpoch: 0,
      refundTransactionId: refund.transaction.id,
      originalTransactionId: dinner.transaction.id,
      amount: 1000,
    });
    expect((await reportQueries.getComparisonReport(dayOf("2026-12-06"))).totals.current).toBe(
      3000,
    );
    expect((await reportQueries.getComparisonReport(dayOf("2026-12-24"))).totals.current).toBe(
      3000,
    );
  });

  it("ví: có dòng tiền vào/ra và trả thẻ; tổng các hàng khớp tổng", async () => {
    const report = await reportQueries.getComparisonReport({ time: PERIOD, measure: "wallet" });
    expect(report.wallet).not.toBeNull();
    expect(report.wallet!.net).toBe(report.wallet!.inflow - report.wallet!.outflow);
    expect(report.rows.reduce((a, r) => a + r.total, 0)).toBe(report.totals.current);
    expect(report.byGroup.some((g) => g.group === "card_payment")).toBe(true);
  });

  it("tuần / tháng / quý / năm và lọc đều chạy; lọc không khớp trả tổng 0", async () => {
    for (const kind of ["week", "month", "quarter", "year", "payPeriod"] as const) {
      const r = await reportQueries.getComparisonReport({ time: { kind, anchor: TODAY } });
      expect(r.range.start <= TODAY && TODAY < r.range.endExclusive).toBe(true);
    }
    const none = await reportQueries.getComparisonReport({
      time: PERIOD,
      merchant: "Không có cửa hàng này",
    });
    expect(none.totals.current).toBe(0);
    expect(none.rows).toHaveLength(0);
  });

  it("đầu vào sai → VALIDATION; chưa đăng nhập → chuyển hướng", async () => {
    await expect(reportQueries.getComparisonReport({ averageCount: 99 })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    state.authorized = false;
    state.getDbCalls = 0;
    await expect(reportQueries.getComparisonReport({})).rejects.toThrow(/NEXT_REDIRECT/);
    expect(state.getDbCalls).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Xuất CSV
// ---------------------------------------------------------------------------

const csvUrl = (qs = "") =>
  new NextRequest(`http://localhost:3000/api/export/transactions.csv${qs}`);

describe("GET /api/export/transactions.csv", () => {
  it("chưa đăng nhập → 401, không đọc DB", async () => {
    state.authorized = false;
    state.getDbCalls = 0;
    const res = await csvRoute(csvUrl());
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(state.getDbCalls).toBe(0);
  });

  it("D46: khoảng thời gian sai → 400, không lặng lẽ xuất kỳ mặc định", async () => {
    for (const qs of [
      "?range=bogus",
      "?range=custom&from=2026-13-01&to=2026-12-31",
      "?range=custom&from=2026-12-31&to=2026-12-01",
      "?range=month&anchor=abc",
    ]) {
      const res = await csvRoute(csvUrl(qs));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: "VALIDATION" } });
    }
    expect((await csvRoute(csvUrl("?range=custom&from=2026-12-01&to=2026-12-31"))).status).toBe(
      200,
    );
  });

  it("đặt đơn vị của sổ vào hai cột tiền CSV và giữ giá trị số nguyên", async () => {
    const request = () => csvUrl(`?range=payPeriod&anchor=${TODAY}&enc=utf-8`);
    const jpy = await (await csvRoute(request())).text();
    expect(jpy.split("\r\n")[0]).toContain("Số tiền dòng (JPY),Tổng giao dịch (JPY)");
    await t.db.update(s.settings).set({ currency: "VND" });
    const vnd = await (await csvRoute(request())).text();
    expect(vnd).toBe(jpy.replace("(JPY),Tổng giao dịch (JPY)", "(VND),Tổng giao dịch (VND)"));
  });

  it("R6-3: trả theo luồng nhiều khối, nội dung đầy đủ (hàng nghìn dòng)", async () => {
    const rows = Array.from({ length: 4_500 }, (_, i) => ({
      id: `stream_${String(i).padStart(5, "0")}`,
      type: "adjustment" as const,
      date: TODAY as `${number}-${number}-${number}`,
      amount: 100 + i,
      accountId: FX.accounts.bank,
      note: "Điều chỉnh số dư ý",
    }));
    for (let i = 0; i < rows.length; i += 500) {
      await t.db.insert(s.transactions).values(rows.slice(i, i + 500));
    }
    const res = await csvRoute(csvUrl(`?range=payPeriod&anchor=${TODAY}&type=adjustment`));
    expect(res.status).toBe(200);
    expect(res.body).toBeInstanceOf(ReadableStream);
    const reader = res.body!.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    expect(chunks.length).toBeGreaterThan(2);
    const text = new TextDecoder().decode(Buffer.concat(chunks));
    const lines = text.split("\r\n").filter((l) => l !== "");
    expect(lines.length).toBeGreaterThanOrEqual(4_501);
    expect(text).toContain("Điều chỉnh số dư ý");
  });

  it("tải về dạng đính kèm, no-store, BOM, CRLF, tiền số nguyên; lọc theo kỳ/tài khoản/loại", async () => {
    const res = await csvRoute(csvUrl(`?range=payPeriod&anchor=${TODAY}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="so-tien-giao-dich_2026-11-25_2026-12-24\.csv"$/,
    );
    expect(res.headers.get("content-type")).toMatch(/text\/csv/);
    const bytes = new Uint8Array(await res.clone().arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM UTF-8
    const body = await res.text();
    expect(body).toContain("\r\n");
    expect(body.split("\r\n")[0]).toContain("Mã giao dịch");
    const noBom = await (
      await csvRoute(csvUrl(`?range=payPeriod&anchor=${TODAY}&enc=utf-8`))
    ).text();
    expect(noBom.charCodeAt(0)).not.toBe(0xfeff);
    const onlyIncome = await (
      await csvRoute(csvUrl(`?range=payPeriod&anchor=${TODAY}&type=income`))
    ).text();
    const lines = onlyIncome.trim().split("\r\n").slice(1);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.includes("Thu nhập"))).toBe(true);
    const old = await (await csvRoute(csvUrl(`?range=payPeriod&anchor=2026-10-30`))).text();
    expect(old).not.toBe(onlyIncome);
  });

  it("lọc không phân trang: số dòng bằng số giao dịch của kỳ (kể cả khi pageSize nhỏ)", async () => {
    const body = await (
      await csvRoute(csvUrl(`?range=payPeriod&anchor=${TODAY}&size=10&page=1`))
    ).text();
    const rows = body.trim().split("\r\n").length - 1;
    const live = await t.db.$client.execute(
      `SELECT count(*) n FROM transactions WHERE deleted_at IS NULL AND date >= '2026-11-25' AND date < '2026-12-25'`,
    );
    expect(rows).toBeGreaterThanOrEqual(Number(live.rows[0]?.n));
  });

  it("chống formula injection", async () => {
    await addTx({
      type: "expense",
      date: "2026-12-10",
      amount: 500,
      accountId: FX.accounts.cash,
      merchant: '=HYPERLINK("http://evil","x")',
      note: "@SUM(A1)",
      splits: [{ categoryId: FX.categories.dining, amount: 500, note: "+cmd|' /C calc'!A0" }],
      idempotencyKey: key(),
    });
    const body = await (
      await csvRoute(csvUrl(`?range=payPeriod&anchor=${TODAY}&q=hyperlink`))
    ).text();
    const dataLines = body.trim().split("\r\n").slice(1).join("\n");
    expect(dataLines).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`);
    expect(dataLines).toContain("'@SUM(A1)");
    expect(dataLines).not.toMatch(/(^|,)=HYPERLINK/);
    expect(dataLines).not.toMatch(/,@SUM/);
  });
});

// ---------------------------------------------------------------------------
// Sao lưu và khôi phục
// ---------------------------------------------------------------------------

async function downloadBackup(): Promise<string> {
  const res = await backupRoute();
  expect(res.status).toBe(200);
  return res.text();
}

const withoutExportedAt = (json: string) => {
  const env = JSON.parse(json) as { exportedAt?: string };
  delete env.exportedAt;
  return env;
};

async function secondDb(): Promise<TestDb> {
  const other = await createTestDb();
  extra.push(other);
  return other;
}

async function restoreInto(db: Db, content: string, idempotencyKey = key()) {
  const previous = state.db;
  state.db = db;
  try {
    const preview = await backupActions.previewRestore({ fileName: "backup.json", content });
    if (!preview.ok) return { preview, confirm: null };
    const confirm = await backupActions.confirmRestore({
      idempotencyKey,
      previewHash: preview.data.previewHash,
      content,
      previewToken: preview.data.previewToken,
      confirmReplaceAll: true,
    });
    return { preview, confirm };
  } finally {
    state.db = previous;
  }
}

/** Dữ liệu phủ nhiều bảng: chia tiền, đảo movement (sổ cái chỉ-thêm), chuỗi luật định kỳ tự tham chiếu, quy tắc, ngưỡng. */
async function populateWave3() {
  const { share, a } = await sharedDinner();
  await reimbursement(share.participants.find((p) => p.person.id === a.id)!.id, 1000);
  const original = (await t.db.select().from(s.budgetMovements)).find(
    (m) => m.id === FX.movements.transferA,
  )!;
  await t.db.insert(s.budgetMovements).values({
    ...original,
    id: "mv_reversal_x",
    kind: "reversal",
    idempotencyKey: "00000000-0000-4000-8000-0000000000f2",
    reversesMovementId: original.id,
  });
  // id con xếp TRƯỚC id cha theo thứ tự id: khi chèn lại phải sắp cha trước con.
  const rule = (id: string, supersedes: string | null) => ({
    id,
    kind: "bill" as const,
    direction: "out" as const,
    name: `Hóa đơn ${id}`,
    amount: 5000,
    accountId: FX.accounts.bank,
    categoryId: FX.categories.utilities,
    frequency: "monthly" as const,
    dayOfMonth: 5,
    startDate: "2026-01-05" as const,
    supersedesRuleId: supersedes,
  });
  await t.db.insert(planning.recurringRules).values(rule("rr_z_root", null));
  await t.db.insert(planning.recurringRules).values(rule("rr_m_mid", "rr_z_root"));
  await t.db.insert(planning.recurringRules).values(rule("rr_a_leaf", "rr_m_mid"));
  await t.db.insert(w3.categoryRules).values({
    name: "Quy tắc thử",
    matchType: "contains",
    pattern: "cơm",
    categoryId: FX.categories.dining,
    priority: 1,
  });
  await t.db.insert(w3.alertThresholds).values({
    scope: "category",
    categoryId: FX.categories.dining,
    thresholdType: "percent",
    value: 90,
  });
}

describe("GET /api/backup", () => {
  it("chưa đăng nhập → 401", async () => {
    state.authorized = false;
    state.getDbCalls = 0;
    const res = await backupRoute();
    expect(res.status).toBe(401);
    expect(state.getDbCalls).toBe(0);
  });

  it("trả JSON đúng envelope, đính kèm, no-store; không chứa bảng auth hay restore_runs", async () => {
    const res = await backupRoute();
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="so-tien-sao-luu_2026-12-13\.json"$/,
    );
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const env = JSON.parse(await res.text()) as {
      format: string;
      schemaVersion: number;
      data: Record<string, unknown[]>;
    };
    expect(env.format).toBe("so-tien-backup");
    expect(env.schemaVersion).toBe(1);
    for (const banned of [
      "user",
      "session",
      "account",
      "verification",
      "restore_runs",
      "import_rows",
      "ledger_reset_guard",
    ]) {
      expect(env.data).not.toHaveProperty(banned);
    }
    expect(env.data.transactions!.length).toBeGreaterThan(0);
    expect(typeof (env.data.settings![0] as { id: unknown }).id).toBe("string");
  });
});

describe("khôi phục", () => {
  it("round-trip: seed → backup → restore (vào DB khác) → backup: hai bản giống nhau trừ exportedAt", async () => {
    await populateWave3();
    const original = await downloadBackup();
    const other = await secondDb();
    // DB đích có dữ liệu khác hẳn (fixture ngày khác) để chứng minh ghi đè toàn bộ, kể cả sổ cái chỉ-thêm
    await insertFixture(other.db, buildFixture("2026-06-20"));
    await other.db.update(s.settings).set({ currency: "VND", moneyEpoch: 4 });
    const { preview, confirm } = await restoreInto(other.db, original);
    expect(preview.ok && preview.data.canRestore).toBe(true);
    expect(confirm).toMatchObject({ ok: true });
    expect(await other.db.select().from(s.settings).get()).toMatchObject({
      currency: "JPY",
      moneyEpoch: 5,
    });
    const previous = state.db;
    state.db = other.db;
    const restored = await downloadBackup();
    state.db = previous;
    expect(withoutExportedAt(restored)).toEqual(withoutExportedAt(original));
    // guard chỉ-thêm đã được đóng lại
    const guard = await other.db.$client.execute("SELECT count(*) n FROM ledger_reset_guard");
    expect(Number(guard.rows[0]?.n)).toBe(0);
    await expect(other.db.run(sql`DELETE FROM budget_movements`)).rejects.toThrow();
  });

  it("khôi phục ngay trong DB đang dùng cũng bảo toàn dữ liệu", async () => {
    await populateWave3();
    const original = await downloadBackup();
    const { confirm } = await restoreInto(t.db, original);
    expect(confirm).toMatchObject({ ok: true });
    expect(withoutExportedAt(await downloadBackup())).toEqual(withoutExportedAt(original));
  });

  it("xem trước: số bản ghi theo bảng, khoảng ngày, không ghi gì", async () => {
    const original = await downloadBackup();
    const other = await secondDb();
    const before = await count("transactions");
    const { preview } = await restoreInto(other.db, original);
    if (!preview.ok) throw new Error("preview");
    expect(preview.data.support).toBe("same");
    expect(preview.data.dateRange).not.toBeNull();
    const tx = preview.data.tables.find((x) => x.table === "transactions")!;
    expect(tx.current).toBe(0);
    expect(tx.incoming).toBe(before);
    expect(await count("transactions")).toBe(before);
  });

  it("gửi lại cùng khóa (kể cả song song): chạy một lần, restore_runs một dòng", async () => {
    const original = await downloadBackup();
    const other = await secondDb();
    state.db = other.db;
    const preview = await backupActions.previewRestore({ fileName: "b.json", content: original });
    if (!preview.ok) throw new Error("preview");
    const input = {
      idempotencyKey: key(),
      previewHash: preview.data.previewHash,
      content: original,
      previewToken: preview.data.previewToken,
      confirmReplaceAll: true as const,
    };
    const [r1, r2, r3] = await Promise.all([
      backupActions.confirmRestore(input),
      backupActions.confirmRestore(input),
      backupActions.confirmRestore(input),
    ]);
    expect([r1, r2, r3].every((r) => r.ok)).toBe(true);
    expect([r1, r2, r3].filter((r) => r.ok && r.replayed).length).toBe(2);
    const again = await backupActions.confirmRestore(input);
    expect(again).toMatchObject({ ok: true, replayed: true });
    const runs = await other.db.$client.execute("SELECT count(*) n FROM restore_runs");
    expect(Number(runs.rows[0]?.n)).toBe(1);
    state.db = t.db;
  });

  it("dữ liệu đổi sau xem trước → CONFLICT, không ghi", async () => {
    const original = await downloadBackup();
    const preview = await backupActions.previewRestore({ fileName: "b.json", content: original });
    if (!preview.ok) throw new Error("preview");
    await addTx({
      type: "expense",
      date: "2026-12-10",
      amount: 100,
      accountId: FX.accounts.cash,
      splits: [{ categoryId: FX.categories.dining, amount: 100 }],
      idempotencyKey: key(),
    });
    const before = await count("transactions");
    const res = await backupActions.confirmRestore({
      idempotencyKey: key(),
      previewHash: preview.data.previewHash,
      content: original,
      previewToken: preview.data.previewToken,
      confirmReplaceAll: true,
    });
    expect(res).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await count("transactions")).toBe(before);
  });

  it("file hỏng: không phải JSON, sai định dạng, thiếu bảng, id thiếu → VALIDATION", async () => {
    const good = JSON.parse(await downloadBackup()) as { data: Record<string, unknown[]> } & Record<
      string,
      unknown
    >;
    const cases: string[] = [
      "{ không phải json",
      JSON.stringify({ format: "khac", schemaVersion: 1 }),
      JSON.stringify({
        ...good,
        data: Object.fromEntries(Object.entries(good.data).filter(([k]) => k !== "accounts")),
      }),
      JSON.stringify({ ...good, data: { ...good.data, accounts: [{ name: "thiếu id" }] } }),
    ];
    for (const content of cases) {
      const res = await backupActions.previewRestore({ fileName: "b.json", content });
      expect(res, content.slice(0, 40)).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    }
  });

  it("tham chiếu chéo sai và cột lạ: xem trước báo lỗi, canRestore=false, confirm bị từ chối", async () => {
    const good = JSON.parse(await downloadBackup()) as {
      data: Record<string, Record<string, unknown>[]>;
    } & Record<string, unknown>;
    const dangling = structuredClone(good);
    dangling.data.transaction_splits![0]!.category_id = "cat_khong_ton_tai";
    const content = JSON.stringify(dangling);
    const res = await backupActions.previewRestore({ fileName: "b.json", content });
    if (!res.ok) throw new Error("preview");
    expect(res.data.canRestore).toBe(false);
    expect(res.data.errors.some((e) => e.table === "transaction_splits")).toBe(true);
    const confirm = await backupActions.confirmRestore({
      idempotencyKey: key(),
      previewHash: res.data.previewHash,
      content,
      previewToken: res.data.previewToken,
      confirmReplaceAll: true,
    });
    expect(confirm).toMatchObject({ ok: false, error: { code: "VALIDATION" } });

    const strange = structuredClone(good);
    strange.data.accounts![0]!.cot_la = 1;
    const r2 = await backupActions.previewRestore({
      fileName: "b.json",
      content: JSON.stringify(strange),
    });
    if (!r2.ok) throw new Error("preview2");
    expect(r2.data.canRestore).toBe(false);
  });

  it("phiên bản cao hơn bị từ chối (xem trước báo too_new, không cho xác nhận)", async () => {
    const good = JSON.parse(await downloadBackup()) as Record<string, unknown>;
    const content = JSON.stringify({ ...good, schemaVersion: 2 });
    const res = await backupActions.previewRestore({ fileName: "b.json", content });
    if (!res.ok) throw new Error("preview");
    expect(res.data).toMatchObject({
      support: "too_new",
      canRestore: false,
      fileSchemaVersion: 2,
      appSchemaVersion: 1,
    });
    expect(res.data.errors[0]!.message).toMatch(/chưa được hỗ trợ/);
    const confirm = await backupActions.confirmRestore({
      idempotencyKey: key(),
      previewHash: res.data.previewHash,
      content,
      previewToken: res.data.previewToken,
      confirmReplaceAll: true,
    });
    expect(confirm).toMatchObject({ ok: false });
  });

  it("previewHash lệch so với content → CONFLICT, không ghi", async () => {
    const original = await downloadBackup();
    const preview = await backupActions.previewRestore({ fileName: "b.json", content: original });
    if (!preview.ok) throw new Error("preview");
    const tampered = original.replace('"appVersion": "0.1.0"', '"appVersion": "0.1.1"');
    const before = await count("transactions");
    const res = await backupActions.confirmRestore({
      idempotencyKey: key(),
      previewHash: preview.data.previewHash,
      previewToken: preview.data.previewToken,
      confirmReplaceAll: true,
      content: tampered,
    });
    expect(res).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await count("transactions")).toBe(before);
  });

  it("tệp quá lớn bị từ chối", async () => {
    const huge = "x".repeat(10 * 1024 * 1024 + 1);
    const res = await backupActions.previewRestore({ fileName: "b.json", content: huge });
    expect(res).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });

  it("rollback giữa chừng: ràng buộc DB vi phạm ở bảng sau → dữ liệu cũ nguyên vẹn, guard đóng", async () => {
    await populateWave3();
    const before = await downloadBackup();
    const good = JSON.parse(before) as { data: Record<string, Record<string, unknown>[]> } & Record<
      string,
      unknown
    >;
    const broken = structuredClone(good);
    // vượt CHECK ở bảng nằm sau giao dịch/sổ cái trong thứ tự chèn: số tiền không phải số nguyên
    broken.data.cost_shares![0]!.total_amount = 1.5;
    const { preview, confirm } = await restoreInto(t.db, JSON.stringify(broken));
    expect(preview.ok).toBe(true);
    expect(confirm).toMatchObject({ ok: false });
    expect(withoutExportedAt(await downloadBackup())).toEqual(withoutExportedAt(before));
    const guard = await t.db.$client.execute("SELECT count(*) n FROM ledger_reset_guard");
    expect(Number(guard.rows[0]?.n)).toBe(0);
    const runs = await t.db.$client.execute("SELECT count(*) n FROM restore_runs");
    expect(Number(runs.rows[0]?.n)).toBe(0);
  });

  it("spec: tham chiếu suy ra từ khóa ngoại; parseBackup nhận bản xuất", async () => {
    const spec = buildBackupSpec();
    expect(
      spec.references!.some(
        (r) => r.table === "transactions" && r.field === "account_id" && r.refTable === "accounts",
      ),
    ).toBe(true);
    const parsed = parseBackup(await downloadBackup(), spec);
    expect(parsed.ok && parsed.restorable).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// D8: cổng chủ sở hữu ở mọi export mới
// ---------------------------------------------------------------------------

describe("D8: chưa đăng nhập bị chặn trước khi chạm DB", () => {
  it.each([
    ["backup.previewRestore", () => backupActions.previewRestore({ fileName: "a", content: "{}" })],
    ["backup.confirmRestore", () => backupActions.confirmRestore({} as never)],
    ["sharing.createPerson", () => sharingActions.createPerson({ name: "x" })],
    ["sharing.archivePerson", () => sharingActions.archivePerson({ id: "x" })],
    ["sharing.upsertCostShare", () => sharingActions.upsertCostShare({} as never)],
    ["sharing.deleteCostShare", () => sharingActions.deleteCostShare({ splitId: "x" })],
    ["sharing.linkReimbursement", () => sharingActions.linkReimbursement({} as never)],
    ["sharing.unlinkReimbursement", () => sharingActions.unlinkReimbursement({} as never)],
    ["sharing.linkRefund", () => sharingActions.linkRefund({} as never)],
    ["sharing.unlinkRefund", () => sharingActions.unlinkRefund({} as never)],
  ])("%s → UNAUTHORIZED", async (_n, call) => {
    state.authorized = false;
    state.getDbCalls = 0;
    expect(await call()).toEqual({
      ok: false,
      error: { code: "UNAUTHORIZED", message: "Cần đăng nhập" },
    });
    expect(state.getDbCalls).toBe(0);
  });

  it.each([
    ["sharing.getPeopleBalances", () => sharingQueries.getPeopleBalances()],
    ["sharing.getCostShare", () => sharingQueries.getCostShare({ transactionId: "x" })],
    ["sharing.getRefundStatus", () => sharingQueries.getRefundStatus({ transactionId: "x" })],
    ["reports.getComparisonReport", () => reportQueries.getComparisonReport({})],
  ])("%s → chuyển hướng", async (_n, call) => {
    state.authorized = false;
    state.getDbCalls = 0;
    await expect(call()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(state.getDbCalls).toBe(0);
  });
});

describe("seed Đợt 3B và reset dùng chung (D16.3)", () => {
  it("nạp mẫu, tính đúng, rồi reset xóa sạch mọi bảng Đợt 3 và nạp lại được", async () => {
    const { insertWave3bSample } = await import("@/fixtures/seed-wave3b");
    const fx = buildFixture(TODAY);
    await insertWave3bSample(t.db, fx);
    const [comp] = computeAllShares(await loadSharingState(t.db));
    expect(comp!.result.myShareNet).toBe(3000 - 250); // hoàn 500 chia theo tỷ lệ 3000/2000/1000
    expect(sharingInvariantHolds(comp!.result)).toBe(true);
    // reset + nạp lại (cả mẫu 3B) khi đã có dữ liệu Đợt 3 và reversal
    await insertFixture(t.db, fx, { reset: true });
    expect(await count("people")).toBe(0);
    expect(await count("cost_shares")).toBe(0);
    expect(await count("refund_links")).toBe(0);
    await insertWave3bSample(t.db, fx);
    expect(await count("people")).toBe(2);
  });
});
