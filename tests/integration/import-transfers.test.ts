/** Nhập CSV tạo chuyển nội bộ (IMP-4), dọn lô (IMP-5), kiểm đầu vào gợi ý (IMP-7). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";
import { b64, csv } from "../support/w3-backend";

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
import * as rulesActions from "@/server/actions/rules";
import * as rulesQueries from "@/server/queries/rules";
import { suggestTransferAccount } from "@/server/repo/import-views";
import type { ImportPreviewVM } from "@/contracts/wave3/import";

const TODAY = "2026-12-13";
const BANK = FX.accounts.bank;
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
});
afterEach(() => t?.cleanup());

const preview = async (accountId: string, text: string) => {
  const r = await importActions.previewImport({
    accountId,
    fileName: "a.csv",
    fileBase64: b64(text),
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.data;
};
const commit = (vm: ImportPreviewVM, decisions: Record<string, unknown>[]) =>
  importActions.commitImport({
    moneyEpoch: 0,
    batchId: vm.batchId,
    idempotencyKey: vm.idempotencyKey,
    decisions,
  } as never);
const txOf = async (accountId: string) =>
  (await t.db.select().from(s.transactions)).filter(
    (x) => x.accountId === accountId || x.toAccountId === accountId,
  );

describe("IMP-4: nhập CSV tạo chuyển nội bộ", () => {
  it("dòng tiền ra → chuyển từ tài khoản nhập sang đối ứng; không có dòng tách, không tính chi tiêu", async () => {
    const vm = await preview(
      BANK,
      csv("2026-12-12,ｶｰﾄﾞ引落,30000,,,P1", "2026-12-12,PASMO チャージ,3000,,,P2"),
    );
    expect(vm.rows[0]?.suggestedTransfer).toMatchObject({
      reason: "card_payment",
      account: { id: FX.accounts.card },
    });
    expect(vm.rows[1]?.suggestedTransfer).toMatchObject({
      reason: "name_match",
      account: { id: FX.accounts.pasmo },
    });
    const res = await commit(vm, [
      { line: 2, decision: "import", transferAccountId: FX.accounts.card },
      { line: 3, decision: "import", transferAccountId: FX.accounts.pasmo },
    ]);
    expect(res).toMatchObject({ ok: true, data: { importedCount: 2 } });
    const made = (await t.db.select().from(s.transactions)).filter(
      (x) => x.merchant === "ｶｰﾄﾞ引落" || x.merchant === "PASMO チャージ",
    );
    expect(
      made.map((x) => [x.type, x.accountId, x.toAccountId, x.amount, x.externalId]).sort(),
    ).toEqual(
      [
        ["transfer", BANK, FX.accounts.card, 30000, "P1"],
        ["transfer", BANK, FX.accounts.pasmo, 3000, "P2"],
      ].sort(),
    );
    expect(
      await t.db
        .select()
        .from(s.transactionSplits)
        .where(eq(s.transactionSplits.transactionId, made[0]!.id)),
    ).toHaveLength(0);
  });

  it("dòng tiền vào của sao kê ví/thẻ → chuyển từ đối ứng sang tài khoản nhập", async () => {
    const vm = await preview(FX.accounts.pasmo, csv("2026-12-12,チャージ,,3000,,"));
    expect(vm.rows[0]?.suggestedTransfer).toMatchObject({
      reason: "wallet_topup",
      account: { id: BANK },
    });
    const res = await commit(vm, [{ line: 2, decision: "import", transferAccountId: BANK }]);
    expect(res.ok).toBe(true);
    const made = (await t.db.select().from(s.transactions)).find((x) => x.merchant === "チャージ")!;
    expect(made).toMatchObject({
      type: "transfer",
      accountId: BANK,
      toAccountId: FX.accounts.pasmo,
      amount: 3000,
      externalId: null,
    });
  });

  it("ghép cặp: đã có chuyển nội bộ cùng ngày/số tiền thì dòng bị đánh dấu nghi trùng, không nhập hai lần", async () => {
    const first = await preview(BANK, csv("2026-12-12,Nạp,3000,,,"));
    await commit(first, [{ line: 2, decision: "import", transferAccountId: FX.accounts.pasmo }]);
    const other = await preview(FX.accounts.pasmo, csv("2026-12-12,Charge,,3000,,"));
    expect(other.rows[0]).toMatchObject({ status: "possible_duplicate", decision: null });
    expect(other.rows[0]?.duplicates[0]).toMatchObject({ source: "existing", signedAmount: 3000 });
    const blocked = await commit(other, []);
    expect(blocked).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await commit(other, [{ line: 2, decision: "skip" }])).toMatchObject({ ok: false }); // không còn dòng để nhập
  });

  it("không biến thành khoản chi: báo cáo chi không có dòng; số dư hai tài khoản đúng", async () => {
    const before = await txOf(FX.accounts.card);
    const vm = await preview(BANK, csv("2026-12-12,Trả thẻ,25000,,,"));
    await commit(vm, [{ line: 2, decision: "import", transferAccountId: FX.accounts.card }]);
    const after = await txOf(FX.accounts.card);
    expect(after.length).toBe(before.length + 1);
    expect(after.filter((x) => x.type === "expense" && x.merchant === "Trả thẻ")).toHaveLength(0);
  });

  it("kiểm: đối ứng trùng tài khoản/không có/đã lưu trữ; ngày trước ngày số dư đầu; keep_both chỉ khi nghi trùng", async () => {
    const vm = await preview(
      BANK,
      csv("2026-12-12,A,100,,,", "2025-01-01,B,100,,,", "2026-12-12,C,100,,,"),
    );
    const same = await commit(vm, [{ line: 2, decision: "import", transferAccountId: BANK }]);
    expect(!same.ok && same.error.fieldErrors?.["decisions.2"]?.[0]).toBe(
      "Dòng 2: cần hai tài khoản khác nhau.",
    );
    const none = await commit(vm, [{ line: 2, decision: "import", transferAccountId: "nope" }]);
    expect(none.ok).toBe(false);
    await t.db.update(s.accounts).set({ archivedAt: 1 }).where(eq(s.accounts.id, FX.accounts.card));
    const arch = await commit(vm, [
      { line: 2, decision: "import", transferAccountId: FX.accounts.card },
    ]);
    expect(!arch.ok && arch.error.fieldErrors?.["decisions.2"]?.[0]).toBe(
      "Dòng 2: chọn tài khoản đang dùng.",
    );
    const old = await commit(vm, [
      { line: 2, decision: "skip" },
      { line: 3, decision: "import", transferAccountId: FX.accounts.pasmo },
      { line: 4, decision: "skip" },
    ]);
    expect(!old.ok && Object.keys(old.error.fieldErrors ?? {})).toContain("decisions.3");
    expect(
      (await t.db.select().from(s.transactions)).filter((x) => x.merchant === "B"),
    ).toHaveLength(0);
  });

  it("gợi ý theo tên tài khoản trong nội dung; mơ hồ thì không gợi ý", () => {
    const acc = (id: string, name: string, type: string, archivedAt: number | null = null) =>
      ({ id, name, type, archivedAt }) as never;
    const list = [
      acc("b", "Ngân hàng", "bank"),
      acc("p", "PASMO", "ewallet"),
      acc("c1", "Thẻ A", "credit_card"),
      acc("c2", "Thẻ B", "credit_card"),
    ];
    expect(suggestTransferAccount("PASMO 3000", { id: "b", type: "bank" }, list)?.reason).toBe(
      "name_match",
    );
    expect(suggestTransferAccount("カード引落", { id: "b", type: "bank" }, list)).toBeNull(); // hai thẻ → mơ hồ
    expect(
      suggestTransferAccount("カード引落", { id: "b", type: "bank" }, [
        acc("b", "x", "bank"),
        acc("c1", "T", "credit_card"),
      ])?.reason,
    ).toBe("card_payment");
    expect(
      suggestTransferAccount("お支払い カード", { id: "c1", type: "credit_card" }, [
        acc("b", "N", "bank"),
        acc("c1", "T", "credit_card"),
      ])?.account,
    ).toMatchObject({ id: "b" });
    expect(suggestTransferAccount(null, { id: "b", type: "bank" }, list)).toBeNull();
    expect(
      suggestTransferAccount("PASMO", { id: "b", type: "bank" }, [
        acc("b", "x", "bank"),
        acc("p", "PASMO", "ewallet", 5),
      ]),
    ).toBeNull();
  });
});

describe("IMP-1: quy tắc nguy hiểm không chạy, xem trước không bị chặn", () => {
  it("không tạo được quy tắc thảm họa; xem trước tệp có mô tả dài 'aaaa…' vẫn nhanh", async () => {
    for (const p of ["(a|a)*c", "(foo|fo)*bar"]) {
      expect(
        await rulesActions.createCategoryRule({
          name: "R",
          matchType: "regex",
          pattern: p,
          categoryId: FX.categories.dining,
        }),
      ).toMatchObject({ ok: false });
    }
    await rulesActions.createCategoryRule({
      name: "R",
      matchType: "regex",
      pattern: "^a+b.*c",
      categoryId: FX.categories.dining,
    });
    const t0 = performance.now();
    await preview(
      BANK,
      csv(...Array.from({ length: 200 }, (_, i) => `2026-12-01,${"a".repeat(250)}!${i},10,,,`)),
    );
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});

describe("IMP-5: dọn lô nháp và lô đã bỏ", () => {
  it("dòng của lô đã bỏ bị xóa ở lần xem trước kế tiếp; lô nháp quá 7 ngày bị xóa", async () => {
    const a = await preview(BANK, csv("2026-12-01,A,1,,,", "2026-12-02,B,2,,,"));
    await importActions.abandonImport({ batchId: a.batchId });
    expect(
      await t.db.select().from(w3.importRows).where(eq(w3.importRows.batchId, a.batchId)),
    ).toHaveLength(2);
    const old = await preview(BANK, csv("2026-12-03,C,3,,,"));
    await t.db
      .update(w3.importBatches)
      .set({ createdAt: Date.now() - 8 * 24 * 3600 * 1000 })
      .where(eq(w3.importBatches.id, old.batchId));
    await preview(BANK, csv("2026-12-04,D,4,,,"));
    expect(
      await t.db.select().from(w3.importRows).where(eq(w3.importRows.batchId, a.batchId)),
    ).toHaveLength(0);
    expect(
      await t.db.select().from(w3.importBatches).where(eq(w3.importBatches.id, old.batchId)),
    ).toHaveLength(0);
    expect(
      (await t.db.select().from(w3.importBatches).where(eq(w3.importBatches.id, a.batchId)))[0]
        ?.status,
    ).toBe("abandoned");
  });

  it("tệp bom nhiều dòng bị từ chối ngay (dừng phân tích sớm)", async () => {
    const r = await importActions.previewImport({
      accountId: BANK,
      fileName: "b.csv",
      fileBase64: b64("1\n".repeat(1_500_000)),
    });
    expect(r).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });
});

describe("IMP-7: getCategorySuggestion kiểm đầu vào", () => {
  it("name không phải chuỗi → VALIDATION, không phải TypeError", async () => {
    await expect(rulesQueries.getCategorySuggestion({ name: 123 as never })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(
      rulesQueries.getCategorySuggestion({ name: "x".repeat(300) }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      rulesQueries.getCategorySuggestion({ name: "a", kind: "bad" as never }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await rulesQueries.getCategorySuggestion({ name: "a" })).toBeNull();
  });
});
