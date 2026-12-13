/** Backend đối soát theo tài khoản và ngày (Đợt 3). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";
import { b64, csv, insertBlankAccount } from "../support/w3-backend";

const state = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => session),
    requireOwnerForAction: vi.fn(async () => ({ ok: true, session })),
    requireOwnerForRoute: vi.fn(),
  };
});

import * as importActions from "@/server/actions/import";
import * as reconActions from "@/server/actions/reconciliation";
import * as reconQueries from "@/server/queries/reconciliation";

const TODAY = "2026-12-13";
const ACC = "acc_t";
let t: TestDb;
const prev = process.env.APP_FIXED_NOW;
beforeAll(() => {
  process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
});
afterAll(() => {
  if (prev === undefined) delete process.env.APP_FIXED_NOW;
  else process.env.APP_FIXED_NOW = prev;
});
beforeEach(async () => {
  t = await createTestDb();
  state.db = t.db;
  await insertFixture(t.db, buildFixture(TODAY));
  await insertBlankAccount(t.db, ACC, 100_000);
});
afterEach(() => t?.cleanup());

let n = 0;
const book = async (
  date: string,
  type: "expense" | "income",
  amount: number,
  extra: Record<string, unknown> = {},
) => {
  const id = `bt${++n}`;
  await t.db
    .insert(s.transactions)
    .values({ id, type, date, amount, accountId: ACC, ...extra } as never);
  await t.db.insert(s.transactionSplits).values({
    transactionId: id,
    categoryId: type === "income" ? FX.categories.income : FX.categories.dining,
    amount,
  });
  return id;
};
const range = { accountId: ACC, start: "2026-12-01", endExclusive: "2026-12-08" };
const get = (over: Record<string, unknown> = {}) =>
  reconQueries.getReconciliation({ ...range, ...over } as never);

describe("getReconciliation", () => {
  it("số dư sổ cuối kỳ, ngày theo ngày, khoảng nửa mở (ngày endExclusive không tính)", async () => {
    await book("2026-11-30", "expense", 1_000); // trước kỳ → vào số dư đầu
    await book("2026-12-01", "income", 50_000);
    await book("2026-12-03", "expense", 1_200);
    await book("2026-12-08", "expense", 7_777); // ngoài khoảng
    const vm = await get({ statementBalance: 147_800 });
    expect(vm.bookBalance).toBe(100_000 - 1_000 + 50_000 - 1_200);
    expect(vm.statementSource).toBe("manual");
    expect(vm.difference).toBe(0);
    expect(vm.days.map((d) => [d.date, d.opening, d.inflow, d.outflow, d.closing])).toEqual([
      ["2026-12-01", 99_000, 50_000, 0, 149_000],
      ["2026-12-03", 149_000, 0, 1_200, 147_800],
    ]);
    expect(vm.days.every((d) => d.status === "no_statement_balance")).toBe(true);
    expect(vm.reconciled).toBe(true);
    expect(vm.range).toMatchObject({
      start: "2026-12-01",
      endExclusive: "2026-12-08",
      lastDay: "2026-12-07",
    });
    expect(vm.bookFingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it("chênh lệch = sổ − sao kê; thẻ nhập dư nợ dương được đổi dấu", async () => {
    await book("2026-12-02", "expense", 1_200);
    const vm = await get({ statementBalance: 100_000 });
    expect(vm.difference).toBe(-1_200);
    expect(vm.reconciled).toBe(false);
    const debt = await get({ statementBalance: -98_800, statementBalanceIsDebt: false });
    expect(debt.difference).toBe(98_800 + 98_800);
    const flipped = await get({ statementBalance: 98_800, statementBalanceIsDebt: true });
    expect(flipped.statementBalance).toBe(-98_800);
    const none = await get();
    expect(none).toMatchObject({
      statementSource: "none",
      statementBalance: null,
      difference: null,
      reconciled: false,
    });
  });

  it("từ lô nhập có cột số dư: số dư theo ngày, dòng thiếu/thừa/khác số tiền/khác ngày", async () => {
    const idLateInBook = await book("2026-12-06", "expense", 300, { externalId: "K4" }); // sao kê ghi ngày 12-04
    await book("2026-12-01", "income", 50_000, { externalId: "K1" });
    await book("2026-12-02", "expense", 999, { externalId: "K2" }); // sao kê ghi 1.200
    await book("2026-12-05", "expense", 77, { merchant: "chỉ trong sổ" });
    const vm0 = await importActions.previewImport({
      accountId: ACC,
      fileName: "ss.csv",
      fileBase64: b64(
        csv(
          "2026-12-01,Lương,,50000,150000,K1",
          "2026-12-02,Mua,1200,,148800,K2",
          "2026-12-03,Thiếu trong sổ,500,,148300,K3",
          "2026-12-04,Ngày khác,300,,148000,K4x",
        ),
      ),
    });
    if (!vm0.ok) throw new Error(JSON.stringify(vm0.error));
    const batchId = vm0.data.batchId;
    const vm = await get({ batchId });
    expect(vm.statementSource).toBe("import");
    expect(vm.statementBalance).toBe(148_000);
    const day = (d: string) => vm.days.find((x) => x.date === d)!;
    expect(day("2026-12-01")).toMatchObject({
      statementClosing: 150_000,
      closing: 150_000,
      difference: 0,
      status: "match",
    });
    expect(day("2026-12-02").lines).toEqual([
      expect.objectContaining({
        kind: "amount_differs",
        bookAmount: -999,
        statementAmount: -1200,
        statementLine: 3,
      }),
    ]);
    expect(day("2026-12-03").lines).toEqual([
      expect.objectContaining({
        kind: "missing_in_book",
        statementAmount: -500,
        statementLine: 4,
        transactionId: null,
      }),
    ]);
    expect(day("2026-12-05").lines).toEqual([
      expect.objectContaining({
        kind: "only_in_book",
        bookAmount: -77,
        description: "chỉ trong sổ",
      }),
    ]);
    // 300 ở sao kê 12-04 ↔ sổ 12-06: ghép thành "Ngày khác"
    expect(day("2026-12-04").lines).toEqual([
      expect.objectContaining({
        kind: "date_differs",
        statementAmount: -300,
        bookAmount: -300,
        transactionId: idLateInBook,
      }),
    ]);
    expect(day("2026-12-06").lines).toEqual([]);
    expect(vm.differenceDays).toBeGreaterThan(0);
    expect(vm.reconciled).toBe(false);
    expect(vm.difference).toBe(vm.bookBalance - 148_000);
  });

  it("số dư đầu sao kê khác sổ → openingDifference", async () => {
    const vm = await get({ statementBalance: 100_000, statementOpening: 90_000 });
    expect(vm.openingDifference).toBe(10_000);
    expect(vm.reconciled).toBe(false);
  });

  it("lỗi: tài khoản không có, lô của tài khoản khác/đã bỏ, khoảng sai", async () => {
    await expect(get({ accountId: "nope" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(get({ endExclusive: range.start })).rejects.toMatchObject({ code: "VALIDATION" });
    const pv = await importActions.previewImport({
      accountId: FX.accounts.bank,
      fileName: "a.csv",
      fileBase64: b64(csv("2026-12-01,A,1,,,")),
    });
    const bid = pv.ok ? pv.data.batchId : "";
    await expect(get({ batchId: bid })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const mine = await importActions.previewImport({
      accountId: ACC,
      fileName: "a.csv",
      fileBase64: b64(csv("2026-12-01,A,1,,,")),
    });
    await importActions.abandonImport({ batchId: mine.ok ? mine.data.batchId : "" });
    await expect(get({ batchId: mine.ok ? mine.data.batchId : "" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("đối soát sau khi nhập CSV: nhập xong thì sổ khớp sao kê theo từng ngày", async () => {
    const pv = await importActions.previewImport({
      accountId: ACC,
      fileName: "ss.csv",
      fileBase64: b64(csv("2026-12-01,Lương,,50000,150000,K1", "2026-12-03,Mua,1200,,148800,K2")),
    });
    if (!pv.ok) throw new Error("preview");
    const done = await importActions.commitImport({
      moneyEpoch: 0,
      batchId: pv.data.batchId,
      idempotencyKey: pv.data.idempotencyKey,
      decisions: [
        { line: 2, decision: "import", categoryId: FX.categories.income },
        { line: 3, decision: "import", categoryId: FX.categories.dining },
      ],
    });
    expect(done.ok).toBe(true);
    const vm = await get({ batchId: pv.data.batchId });
    expect(vm.reconciled).toBe(true);
    expect(vm.days.map((d) => d.status)).toEqual(["match", "match"]);
    expect(vm.difference).toBe(0);
  });
});

describe("saveReconciliation", () => {
  const save = (vm: { bookFingerprint: string }, over: Record<string, unknown> = {}) =>
    reconActions.saveReconciliation({
      moneyEpoch: 0,
      ...range,
      idempotencyKey: crypto.randomUUID(),
      statementBalance: 100_000,
      bookFingerprint: vm.bookFingerprint,
      ...over,
    } as never);

  it("chênh 0 → reconciled; gửi lại cùng nội dung trả bản ghi cũ; có trong lịch sử", async () => {
    const vm = await get({ statementBalance: 100_000 });
    const a = await save(vm);
    expect(a).toMatchObject({
      ok: true,
      data: {
        status: "reconciled",
        source: "manual",
        difference: 0,
        bookBalance: 100_000,
        changedSince: false,
      },
    });
    const b = await save(vm);
    expect(b).toMatchObject({ ok: true, replayed: true });
    expect(a.ok && b.ok && b.data.id).toBe(a.ok ? a.data.id : "");
    expect(await t.db.select().from(w3.reconciliations)).toHaveLength(1);
    const again = await get({ statementBalance: 100_000 });
    expect(again.history).toHaveLength(1);
    expect(again.history[0]).toMatchObject({ status: "reconciled", changedSince: false });
  });

  it("gửi song song cùng nội dung: chỉ một bản ghi", async () => {
    const vm = await get({ statementBalance: 100_000 });
    const res = await Promise.all([save(vm), save(vm), save(vm)]);
    expect(res.every((r) => r.ok)).toBe(true);
    expect(await t.db.select().from(w3.reconciliations)).toHaveLength(1);
  });

  it("có chênh → needs_review, bắt buộc ghi chú; ghi chú khác là bản ghi mới", async () => {
    await book("2026-12-02", "expense", 1_200);
    const vm = await get({ statementBalance: 100_000 });
    expect(await save(vm)).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fieldErrors: { note: [expect.any(String)] } },
    });
    const r = await save(vm, { note: "Thiếu khoản 1.200" });
    expect(r).toMatchObject({
      ok: true,
      data: { status: "needs_review", difference: -1_200, note: "Thiếu khoản 1.200" },
    });
    expect(await t.db.select().from(w3.reconciliations)).toHaveLength(1);
  });

  it("sổ đổi từ lúc xem → CONFLICT; sau đó bản cũ báo 'đã đổi sau đối soát'", async () => {
    const vm = await get({ statementBalance: 100_000 });
    await save(vm);
    await book("2026-12-04", "expense", 10);
    expect(await save(vm)).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    const view = await get({ statementBalance: 100_000 });
    expect(view.history[0]?.changedSince).toBe(true);
    const fresh = await save(view, { statementBalance: 99_990 });
    expect(fresh).toMatchObject({ ok: true, data: { status: "reconciled", difference: 0 } });
  });

  it("nguồn import khi có lô; dòng còn cần xem thì không được ghi 'đã đối soát'", async () => {
    await book("2026-12-02", "expense", 500);
    const pv = await importActions.previewImport({
      accountId: ACC,
      fileName: "a.csv",
      fileBase64: b64(csv("2026-12-02,Mua,500,,99500,A1", "2026-12-03,Thiếu,10,,99490,A2")),
    });
    if (!pv.ok) throw new Error("preview");
    const vm = await get({ batchId: pv.data.batchId, statementBalance: 99_500 });
    expect(vm.reconciled).toBe(false); // còn dòng thiếu trong sổ
    expect(await save(vm, { batchId: pv.data.batchId, statementBalance: 99_500 })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    const r = await save(vm, {
      batchId: pv.data.batchId,
      statementBalance: 99_500,
      note: "Còn dòng A2",
    });
    expect(r).toMatchObject({ ok: true, data: { status: "needs_review", source: "import" } });
  });

  it("validate đầu vào và lỗi không lộ SQL", async () => {
    expect(
      await reconActions.saveReconciliation({
        moneyEpoch: 0,
        ...range,
        idempotencyKey: "x",
        statementBalance: 1,
        bookFingerprint: "z",
      } as never),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    const vm = await get({ statementBalance: 0 });
    expect(await save(vm, { accountId: "nope" })).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(await save(vm, { endExclusive: range.start })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    const r = await save(vm, { batchId: "nope" });
    expect(JSON.stringify(r)).not.toMatch(/SQL|constraint/i);
  });
});
