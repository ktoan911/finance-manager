/**
 * Backend nhập CSV (Đợt 3): xem trước, xác nhận idempotent, chống trùng, rollback, hồ sơ, auth.
 * Query/action thật trên DB libSQL đã migrate; auth mock (D8).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";
import { b64, csv, insertBlankAccount } from "../support/w3-backend";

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

import * as importActions from "@/server/actions/import";
import * as rulesActions from "@/server/actions/rules";
import * as reconActions from "@/server/actions/reconciliation";
import * as importQueries from "@/server/queries/import";
import * as rulesQueries from "@/server/queries/rules";
import * as reconQueries from "@/server/queries/reconciliation";
import { requireOwner, requireOwnerForAction } from "@/server/auth/require-owner";
import type { ImportPreviewVM } from "@/contracts/wave3/import";

const TODAY = "2026-12-13";
let t: TestDb;
const prevNow = process.env.APP_FIXED_NOW;
beforeAll(() => {
  process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
});
afterAll(() => {
  if (prevNow === undefined) delete process.env.APP_FIXED_NOW;
  else process.env.APP_FIXED_NOW = prevNow;
});
beforeEach(async () => {
  t = await createTestDb();
  state.db = t.db;
  state.authorized = true;
  state.getDbCalls = 0;
  await insertFixture(t.db, buildFixture(TODAY));
  await insertBlankAccount(t.db);
});
afterEach(() => t?.cleanup());

const ACC = "acc_t";
const preview = async (text: string | Uint8Array, extra: Record<string, unknown> = {}) => {
  const res = await importActions.previewImport({
    accountId: ACC,
    fileName: "sao-ke.csv",
    fileBase64: b64(text),
    ...extra,
  });
  if (!res.ok) throw new Error(JSON.stringify(res.error));
  return res.data;
};
const commit = (vm: ImportPreviewVM, over: Record<string, unknown> = {}) =>
  importActions.commitImport({
    moneyEpoch: 0,
    batchId: vm.batchId,
    idempotencyKey: vm.idempotencyKey,
    decisions: [],
    ...over,
  });
const importedTx = async () =>
  (await t.db.select().from(s.transactions).where(eq(s.transactions.accountId, ACC))).filter(
    (x) => x.deletedAt === null,
  );

const BASIC = csv(
  "2026-12-01,Lawson Shibuya,450,,99550,T1",
  "2026-12-02,Lương tháng 12,,280000,379550,T2",
  "2026-12-03,Siêu thị Life,1200,,378350,T3",
);

// ---------------------------------------------------------------------------
describe("D8: cổng chủ sở hữu", () => {
  const fns = (mods: Record<string, Record<string, unknown>>) =>
    Object.entries(mods).flatMap(([m, e]) =>
      Object.entries(e)
        .filter(([, v]) => typeof v === "function")
        .map(([n, f]) => [`${m}.${n}`, f as (a?: unknown) => Promise<unknown>] as const),
    );
  const actions = fns({ importActions, rulesActions, reconActions });
  const queries = fns({ importQueries, rulesQueries, reconQueries });

  it("có đủ export", () => {
    expect(actions.length).toBe(4 + 10 + 1);
    expect(queries.length).toBe(1 + 3 + 1);
  });
  it.each(actions)("%s: chưa đăng nhập → UNAUTHORIZED, không đọc DB", async (_n, fn) => {
    state.authorized = false;
    const calls = vi.mocked(requireOwnerForAction).mock.calls.length;
    expect(await fn({})).toEqual({
      ok: false,
      error: { code: "UNAUTHORIZED", message: "Cần đăng nhập" },
    });
    expect(vi.mocked(requireOwnerForAction).mock.calls.length).toBe(calls + 1);
    expect(state.getDbCalls).toBe(0);
  });
  it.each(queries)("%s: chưa đăng nhập → chuyển hướng, không đọc DB", async (_n, fn) => {
    state.authorized = false;
    const calls = vi.mocked(requireOwner).mock.calls.length;
    await expect(fn(undefined)).rejects.toThrow(/NEXT_REDIRECT/);
    expect(vi.mocked(requireOwner).mock.calls.length).toBe(calls + 1);
    expect(state.getDbCalls).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe("previewImport", () => {
  it("đọc tệp, đoán ánh xạ từ tiêu đề, kiểm từng dòng và lưu lô draft", async () => {
    const vm = await preview(BASIC);
    expect(vm.decode.encoding).toBe("utf-8");
    expect(vm.delimiter).toBe(",");
    expect(vm.header).toEqual(["date", "memo", "out", "in", "balance", "id"]);
    expect(vm.mapping).toMatchObject({
      dateColumn: 0,
      amount: { kind: "split", outColumn: 2, inColumn: 3 },
      externalIdColumn: 5,
      balanceColumn: 4,
    });
    expect(vm.counts).toMatchObject({ total: 3, new: 3, error: 0, undecided: 0 });
    expect(vm.rows.map((r) => [r.line, r.signedAmount, r.decision])).toEqual([
      [2, -450, "import"],
      [3, 280000, "import"],
      [4, -1200, "import"],
    ]);
    expect(vm.dateRange).toEqual({ min: "2026-12-01", max: "2026-12-03" });
    expect(vm.idempotencyKey).toMatch(/^[0-9a-f]{64}$/);
    const batch = await t.db.select().from(w3.importBatches);
    expect(batch).toHaveLength(1);
    expect(batch[0]).toMatchObject({
      status: "draft",
      rowCount: 3,
      importedCount: 0,
      minDate: "2026-12-01",
    });
    expect(await importedTx()).toHaveLength(0);
  });

  it("báo lỗi từng dòng bằng tiếng Việt và không dừng cả tệp", async () => {
    const vm = await preview(
      csv("2026-12-32,X,100,,,", "2026-12-02,Y,abc,,,", "2026-12-03,Z,50,,,"),
    );
    expect(vm.counts).toMatchObject({ total: 3, error: 2, new: 1 });
    expect(vm.rows[0]?.issues[0]).toMatchObject({
      line: 2,
      column: 0,
      message: "Dòng 2: ngày 2026-12-32 chưa hợp lệ.",
    });
    expect(vm.rows[1]?.issues[0]).toMatchObject({
      line: 3,
      message: "Dòng 3: nhập số nguyên yên.",
    });
    expect(vm.rows[0]?.decision).toBeNull();
    expect(vm.counts.undecided).toBe(2);
  });

  it("đọc được Shift-JIS thật và cho ép mã hóa", async () => {
    const bytes = readFileSync(join(process.cwd(), "tests/fixtures/csv/bank-sjis.csv"));
    const vm = await preview(new Uint8Array(bytes));
    expect(vm.decode.encoding).toBe("shift_jis");
    expect(vm.rows.some((r) => r.description?.includes("セブンイレブン"))).toBe(true);
    const wrong = await preview(new Uint8Array(bytes), { encoding: "utf-8" });
    expect(wrong.decode.replacementCount).toBeGreaterThan(0);
  });

  it("trùng: hai dòng giống hệt trong tệp là nghi trùng; mã ngoài đã có là 'Đã có'; mã ngoài khác dữ liệu là xung đột", async () => {
    await t.db.insert(s.transactions).values([
      {
        id: "ex1",
        type: "expense",
        date: "2026-12-05",
        amount: 900,
        accountId: ACC,
        merchant: "Có sẵn",
        externalId: "E1",
      },
      {
        id: "ex2",
        type: "expense",
        date: "2026-12-06",
        amount: 777,
        accountId: ACC,
        merchant: "Khác",
        externalId: "E2",
      },
    ]);
    await t.db.insert(s.transactionSplits).values([
      { transactionId: "ex1", categoryId: FX.categories.dining, amount: 900 },
      { transactionId: "ex2", categoryId: FX.categories.dining, amount: 777 },
    ]);
    const vm = await preview(
      csv(
        "2026-12-04,Cà phê,500,,,",
        "2026-12-04,Cà phê,500,,,",
        "2026-12-05,Có sẵn,900,,,E1",
        "2026-12-06,Khác,999,,,E2",
      ),
    );
    expect(vm.rows.map((r) => r.status)).toEqual([
      "new",
      "possible_duplicate",
      "already_exists",
      "external_id_conflict",
    ]);
    expect(vm.rows[1]?.duplicates[0]).toMatchObject({ source: "file", line: 2, by: "fingerprint" });
    expect(vm.rows[1]?.decision).toBeNull();
    expect(vm.rows[2]?.decision).toBe("skip");
    expect(vm.rows[2]?.duplicates[0]).toMatchObject({
      source: "existing",
      transactionId: "ex1",
      by: "external_id",
      signedAmount: -900,
    });
    expect(vm.rows[3]?.decision).toBeNull();
    expect(vm.counts).toMatchObject({
      possibleDuplicate: 1,
      alreadyExists: 1,
      externalIdConflict: 1,
      undecided: 2,
    });
  });

  it("xem trước lại cùng tệp dùng lại lô, không nhân đôi dòng", async () => {
    const a = await preview(BASIC);
    const b = await preview(BASIC);
    expect(b.batchId).toBe(a.batchId);
    expect(await t.db.select().from(w3.importBatches)).toHaveLength(1);
    expect(await t.db.select().from(w3.importRows)).toHaveLength(3);
  });

  it("chặn tệp quá lớn, base64 sai, rỗng, quá nhiều dòng, tài khoản lưu trữ/không có", async () => {
    const big = await importActions.previewImport({
      accountId: ACC,
      fileName: "a.csv",
      fileBase64: Buffer.alloc(3 * 1024 * 1024 + 1, 97).toString("base64"),
    });
    expect(big).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(
      await importActions.previewImport({ accountId: ACC, fileName: "a.csv", fileBase64: "***" }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    const empty = await importActions.previewImport({
      accountId: ACC,
      fileName: "a.csv",
      fileBase64: b64("\n\n"),
    });
    expect(empty).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", message: "Tệp không có dòng dữ liệu." },
    });
    const many = csv(...Array.from({ length: 20_001 }, (_, i) => `2026-12-01,x${i},1,,,`));
    expect(
      await importActions.previewImport({
        accountId: ACC,
        fileName: "a.csv",
        fileBase64: b64(many),
      }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(
      await importActions.previewImport({
        accountId: "nope",
        fileName: "a.csv",
        fileBase64: b64(BASIC),
      }),
    ).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    await t.db.update(s.accounts).set({ archivedAt: 1 }).where(eq(s.accounts.id, ACC));
    expect(
      await importActions.previewImport({
        accountId: ACC,
        fileName: "a.csv",
        fileBase64: b64(BASIC),
      }),
    ).toMatchObject({ ok: false, error: { code: "ARCHIVED" } });
  });

  it("thiếu ánh xạ: trả lỗi ánh xạ, không có dòng", async () => {
    const vm = await preview("foo,bar\n1,2\n");
    expect(vm.mappingIssues[0]?.message).toBe("Chọn cột ngày, tài khoản và số tiền.");
    expect(vm.rows).toEqual([]);
  });

  it("áp quy tắc gợi ý danh mục lúc xem trước (quy tắc đầu tiên khớp thắng)", async () => {
    await rulesActions.createCategoryRule({
      name: "Combini",
      matchType: "contains",
      pattern: "lawson",
      categoryId: FX.categories.dining,
    });
    await rulesActions.createCategoryRule({
      name: "Mọi thứ",
      matchType: "contains",
      pattern: "law",
      categoryId: FX.categories.shopping,
    });
    const vm = await preview(BASIC);
    expect(vm.rows[0]?.suggestedCategory?.id).toBe(FX.categories.dining);
    expect(vm.rows[0]?.suggestedByRule?.name).toBe("Combini");
    expect(vm.rows[1]?.suggestedCategory).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe("commitImport", () => {
  const withCat = (vm: ImportPreviewVM, categoryId: string = FX.categories.dining) =>
    vm.rows
      .filter((r) => r.signedAmount !== null && r.signedAmount < 0)
      .map((r) => ({ line: r.line, decision: "import" as const, categoryId }));

  it("ghi cả lô: chi → expense, thu có danh mục thu → income, mã ngoài và số dư đúng", async () => {
    const vm = await preview(BASIC);
    const res = await commit(vm, {
      decisions: [
        ...withCat(vm),
        { line: 3, decision: "import", categoryId: FX.categories.income },
      ],
    });
    expect(res).toMatchObject({
      ok: true,
      data: {
        importedCount: 3,
        skippedCount: 0,
        dateRange: { min: "2026-12-01", max: "2026-12-03" },
      },
    });
    const tx = await importedTx();
    expect(tx.map((x) => [x.type, x.amount, x.externalId, x.merchant]).sort()).toEqual(
      [
        ["expense", 450, "T1", "Lawson Shibuya"],
        ["income", 280000, "T2", "Lương tháng 12"],
        ["expense", 1200, "T3", "Siêu thị Life"],
      ].sort(),
    );
    const splits = await t.db.select().from(s.transactionSplits);
    expect(splits.filter((x) => tx.some((y) => y.id === x.transactionId))).toHaveLength(3);
    const rows = await t.db.select().from(w3.importRows);
    expect(rows.every((r) => r.transactionId !== null && r.decision === "import")).toBe(true);
    const batch = (await t.db.select().from(w3.importBatches))[0]!;
    expect(batch).toMatchObject({ status: "committed", importedCount: 3, skippedCount: 0 });
    expect(batch.committedAt).not.toBeNull();
  });

  it("thu với danh mục chi → refund", async () => {
    const vm = await preview(csv("2026-12-03,Hoàn áo,,800,,R1"));
    const res = await commit(vm, {
      decisions: [{ line: 2, decision: "import", categoryId: FX.categories.shopping }],
    });
    expect(res.ok).toBe(true);
    expect((await importedTx())[0]?.type).toBe("refund");
  });

  it("gửi lại cùng khóa trả kết quả cũ, không nhập lần hai", async () => {
    const vm = await preview(BASIC);
    const body = {
      decisions: [
        ...withCat(vm),
        { line: 3, decision: "import" as const, categoryId: FX.categories.income },
      ],
    };
    const first = await commit(vm, body);
    const again = await commit(vm, body);
    expect(first).toMatchObject({ ok: true });
    expect(again).toMatchObject({ ok: true, replayed: true });
    expect(again.ok && first.ok && again.data.transactionIds).toEqual(
      first.ok ? first.data.transactionIds : [],
    );
    expect(await importedTx()).toHaveLength(3);
    // Xem trước lại tệp đã nhập báo đã nhập, không tạo lô mới
    const re = await preview(BASIC);
    expect(re.alreadyImportedBatchId).toBe(vm.batchId);
    expect(await t.db.select().from(w3.importBatches)).toHaveLength(1);
  });

  it("gửi song song cùng khóa: chỉ một lần ghi", async () => {
    const vm = await preview(BASIC);
    const body = {
      decisions: [
        ...withCat(vm),
        { line: 3, decision: "import" as const, categoryId: FX.categories.income },
      ],
    };
    const results = await Promise.all([commit(vm, body), commit(vm, body), commit(vm, body)]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.ok && r.replayed).length).toBe(2);
    expect(await importedTx()).toHaveLength(3);
  });

  it("chặn khi còn dòng lỗi hoặc nghi trùng chưa quyết định, và khi dòng thiếu danh mục", async () => {
    const vm = await preview(
      csv("2026-12-04,Cà phê,500,,,", "2026-12-04,Cà phê,500,,,", "bad,Z,1,,,"),
    );
    const r1 = await commit(vm, {
      decisions: [{ line: 2, decision: "import", categoryId: FX.categories.dining }],
    });
    expect(r1).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(!r1.ok && r1.error.fieldErrors?.decisions?.[0]).toBe(
      "Còn 2 dòng cần sửa hoặc quyết định.",
    );
    const r2 = await commit(vm, {
      decisions: [
        { line: 2, decision: "import" },
        { line: 3, decision: "skip" },
        { line: 4, decision: "skip" },
      ],
    });
    expect(!r2.ok && r2.error.fieldErrors?.["decisions.2"]?.[0]).toBe(
      "Dòng 2: chọn danh mục đang dùng.",
    );
    expect(await importedTx()).toHaveLength(0);
    // dòng lỗi không thể 'import'
    const r3 = await commit(vm, {
      decisions: [{ line: 4, decision: "import", categoryId: FX.categories.dining }],
    });
    expect(r3.ok).toBe(false);
  });

  it("giữ cả hai khi nghi trùng; bỏ qua dòng; 'Đã có' chỉ được bỏ qua", async () => {
    await t.db.insert(s.transactions).values({
      id: "ex1",
      type: "expense",
      date: "2026-12-05",
      amount: 900,
      accountId: ACC,
      merchant: "Có sẵn",
      externalId: "E1",
    });
    await t.db
      .insert(s.transactionSplits)
      .values({ transactionId: "ex1", categoryId: FX.categories.dining, amount: 900 });
    const vm = await preview(
      csv("2026-12-04,Cà phê,500,,,", "2026-12-04,Cà phê,500,,,", "2026-12-05,Có sẵn,900,,,E1"),
    );
    const bad = await commit(vm, {
      decisions: [{ line: 4, decision: "import", categoryId: FX.categories.dining }],
    });
    expect(!bad.ok && bad.error.fieldErrors?.["decisions.4"]?.[0]).toContain("chỉ có thể bỏ qua");
    const ok = await commit(vm, {
      decisions: [
        { line: 2, decision: "import", categoryId: FX.categories.dining },
        { line: 3, decision: "keep_both", categoryId: FX.categories.dining },
      ],
    });
    expect(ok).toMatchObject({
      ok: true,
      data: { importedCount: 2, skippedCount: 1, keptBothCount: 1 },
    });
    expect((await importedTx()).filter((x) => x.merchant === "Cà phê")).toHaveLength(2);
  });

  it("dùng danh mục gợi ý từ quy tắc khi không chọn tay; chọn tay ghi đè", async () => {
    await rulesActions.createCategoryRule({
      name: "Combini",
      matchType: "startsWith",
      pattern: "lawson",
      categoryId: FX.categories.dining,
    });
    const vm = await preview(csv("2026-12-01,Lawson A,450,,,", "2026-12-01,Lawson B,300,,,"));
    const res = await commit(vm, {
      decisions: [{ line: 3, decision: "import", categoryId: FX.categories.shopping }],
    });
    expect(res.ok).toBe(true);
    const rows = await t.db.select().from(w3.importRows);
    expect(rows.find((r) => r.line === 2)?.categoryId).toBe(FX.categories.dining);
    expect(rows.find((r) => r.line === 3)?.categoryId).toBe(FX.categories.shopping);
    expect(rows.find((r) => r.line === 2)?.suggestedByRuleId).not.toBeNull();
  });

  it("danh mục đã lưu trữ hoặc sai loại bị từ chối", async () => {
    const vm = await preview(csv("2026-12-01,A,450,,,"));
    await t.db
      .update(s.categories)
      .set({ archivedAt: 1 })
      .where(eq(s.categories.id, FX.categories.dining));
    const r = await commit(vm, {
      decisions: [{ line: 2, decision: "import", categoryId: FX.categories.dining }],
    });
    expect(!r.ok && r.error.fieldErrors?.["decisions.2"]?.[0]).toBe(
      "Dòng 2: chọn danh mục đang dùng.",
    );
    const r2 = await commit(vm, {
      decisions: [{ line: 2, decision: "import", categoryId: FX.categories.income }],
    });
    expect(r2.ok).toBe(false); // chi không dùng được danh mục thu
  });

  it("ngày trước ngày số dư đầu của tài khoản bị báo theo dòng", async () => {
    const vm = await preview(csv("2025-12-01,Cũ,450,,,"));
    const r = await commit(vm, {
      decisions: [{ line: 2, decision: "import", categoryId: FX.categories.dining }],
    });
    expect(!r.ok && Object.keys(r.error.fieldErrors ?? {})).toContain("decisions.2");
    expect(await importedTx()).toHaveLength(0);
  });

  it("mã ngoài vừa bị dùng sau lúc xem trước → CONFLICT, không ghi gì", async () => {
    const vm = await preview(csv("2026-12-01,A,450,,,X1", "2026-12-02,B,300,,,X2"));
    await t.db.insert(s.transactions).values({
      id: "late",
      type: "expense",
      date: "2026-12-09",
      amount: 5,
      accountId: ACC,
      externalId: "X2",
    });
    await t.db
      .insert(s.transactionSplits)
      .values({ transactionId: "late", categoryId: FX.categories.dining, amount: 5 });
    const r = await commit(vm, withCatBody(vm));
    expect(r).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(!r.ok && r.error.fieldErrors?.["decisions.3"]?.[0]).toContain("vừa được dùng");
    expect(await importedTx()).toHaveLength(1); // chỉ giao dịch 'late'
    expect((await t.db.select().from(w3.importBatches))[0]?.status).toBe("draft");
  });

  it("rollback: lỗi ở lô ghi thứ hai không để lại giao dịch nửa chừng", async () => {
    const rows = Array.from({ length: 150 }, (_, i) => `2026-12-01,Mua ${i},10,,,`);
    const vm = await preview(csv(...rows));
    // Giao dịch có khóa idempotency trùng với dòng 151 (nằm ở lô ghi thứ hai) → UNIQUE vỡ giữa chừng.
    await t.db.insert(s.transactions).values({
      id: "poison",
      type: "expense",
      date: "2026-12-01",
      amount: 1,
      accountId: ACC,
      idempotencyKey: `import:${vm.idempotencyKey}:151`,
    });
    await t.db
      .insert(s.transactionSplits)
      .values({ transactionId: "poison", categoryId: FX.categories.dining, amount: 1 });
    const r = await commit(vm, {
      decisions: vm.rows.map((x) => ({
        line: x.line,
        decision: "import",
        categoryId: FX.categories.dining,
      })),
    });
    expect(r).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(JSON.stringify(r)).not.toMatch(/SQL|constraint/i);
    expect(await importedTx()).toHaveLength(1); // chỉ 'poison'
    expect(
      await t.db
        .select()
        .from(w3.importRows)
        .where(eq(w3.importRows.batchId, vm.batchId))
        .then((x) => x.filter((y) => y.transactionId !== null)),
    ).toHaveLength(0);
    expect((await t.db.select().from(w3.importBatches))[0]?.status).toBe("draft");
  });

  it("khóa sai hoặc lô không có", async () => {
    const vm = await preview(BASIC);
    expect(
      await importActions.commitImport({
        moneyEpoch: 0,
        batchId: vm.batchId,
        idempotencyKey: "0".repeat(64),
        decisions: [],
      }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(
      await importActions.commitImport({
        moneyEpoch: 0,
        batchId: "zzz",
        idempotencyKey: vm.idempotencyKey,
        decisions: [],
      }),
    ).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(
      await importActions.commitImport({
        moneyEpoch: 0,
        batchId: vm.batchId,
        idempotencyKey: "xyz",
        decisions: [],
      }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });

  it("không còn dòng để nhập khi tất cả bỏ qua", async () => {
    const vm = await preview(csv("2026-12-01,A,450,,,"));
    const r = await commit(vm, { decisions: [{ line: 2, decision: "skip" }] });
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.error.fieldErrors?.decisions?.[0]).toBe("Không còn dòng để nhập.");
  });

  it("cờ xem lại khi nhập vào kỳ đã chốt, số liệu đã chốt giữ nguyên", async () => {
    const closed = await t.db
      .select()
      .from(s.budgetPeriods)
      .where(eq(s.budgetPeriods.status, "closed"));
    const p = closed[0];
    if (!p) return; // fixture không có kỳ đã chốt
    const day = p.start;
    const vm = await preview(csv(`${day},A,450,,,`));
    const r = await commit(vm, {
      decisions: [{ line: 2, decision: "import", categoryId: FX.categories.dining }],
    });
    expect(r).toMatchObject({ ok: true });
    expect(r.ok && r.warnings?.[0]?.code).toBe("CLOSED_PERIOD_FLAGGED");
  });

  function withCatBody(vm: ImportPreviewVM) {
    return {
      decisions: vm.rows.map((x) => ({
        line: x.line,
        decision: "import" as const,
        categoryId: FX.categories.dining,
      })),
    };
  }
});

// ---------------------------------------------------------------------------
describe("hồ sơ nhập và bỏ lô", () => {
  const mapping = {
    version: 1 as const,
    hasHeader: true,
    dateOrder: "auto" as const,
    dateColumn: 0,
    amount: { kind: "split" as const, outColumn: 2, inColumn: 3 },
    descriptionColumn: 1,
    headers: ["date", "memo", "out", "in"],
  };

  it("lưu, nạp, ghi đè cùng tên; từ chối ánh xạ sai", async () => {
    const saved = await importActions.saveImportProfile({
      accountId: ACC,
      name: "Ngân hàng A",
      mapping,
    });
    expect(saved).toMatchObject({ ok: true, data: { name: "Ngân hàng A", accountId: ACC } });
    await importActions.saveImportProfile({
      accountId: ACC,
      name: "Ngân hàng A",
      mapping: { ...mapping, dateOrder: "dmy" },
    });
    const list = await importQueries.getImportProfiles({ accountId: ACC });
    expect(list).toHaveLength(1);
    expect(list[0]?.mapping.dateOrder).toBe("dmy");
    const bad = await importActions.saveImportProfile({
      accountId: ACC,
      name: "X",
      mapping: { ...mapping, descriptionColumn: 0 },
    });
    expect(bad).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(
      await importActions.saveImportProfile({ accountId: "zzz", name: "X", mapping }),
    ).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  it("dùng hồ sơ cho tệp mới có thứ tự cột khác (dò lại theo tiêu đề)", async () => {
    const p = await importActions.saveImportProfile({ accountId: ACC, name: "A", mapping });
    const id = p.ok ? p.data.id : "";
    const vm = await preview(
      "in,memo,date,out\n,Lương,2026-12-02,\n500,Tiền,2026-12-03,\n".replace(
        ",Lương,2026-12-02,",
        "280000,Lương,2026-12-02,",
      ),
      { profileId: id },
    );
    expect(vm.mapping).toMatchObject({
      dateColumn: 2,
      descriptionColumn: 1,
      amount: { kind: "split", outColumn: 3, inColumn: 0 },
    });
    expect(vm.rows.map((r) => r.signedAmount)).toEqual([280000, 500]);
  });

  it("lưu hồ sơ kèm lúc xác nhận (saveProfileAs)", async () => {
    const vm = await preview(csv("2026-12-01,A,450,,,"));
    const r = await commit(vm, {
      decisions: [{ line: 2, decision: "import", categoryId: FX.categories.dining }],
      saveProfileAs: "Mẫu",
    });
    expect(r.ok).toBe(true);
    expect((await importQueries.getImportProfiles({ accountId: ACC })).map((x) => x.name)).toEqual([
      "Mẫu",
    ]);
  });

  it("abandonImport: bỏ nháp, lặp lại vẫn ok, không xác nhận được nữa, lô đã nhập thì CONFLICT", async () => {
    const vm = await preview(csv("2026-12-01,A,450,,,"));
    expect(await importActions.abandonImport({ batchId: vm.batchId })).toMatchObject({
      ok: true,
      data: { status: "abandoned" },
    });
    expect(await importActions.abandonImport({ batchId: vm.batchId })).toMatchObject({ ok: true });
    expect(
      await commit(vm, {
        decisions: [{ line: 2, decision: "import", categoryId: FX.categories.dining }],
      }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    // xem trước lại → bản nháp được kích hoạt lại
    const again = await preview(csv("2026-12-01,A,450,,,"));
    expect(again.batchId).toBe(vm.batchId);
    const done = await commit(again, {
      decisions: [{ line: 2, decision: "import", categoryId: FX.categories.dining }],
    });
    expect(done.ok).toBe(true);
    expect(await importActions.abandonImport({ batchId: vm.batchId })).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
  });
});
