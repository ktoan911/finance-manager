/** Quy tắc loại "chuyển nội bộ" (D17) và khớp trả thẻ với kế hoạch (D13.1). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import * as planning from "@/db/planning-schema";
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

const transferRule = async (over: Record<string, unknown> = {}) => {
  const r = await rulesActions.createCategoryRule({
    name: "Trả thẻ",
    matchType: "contains",
    pattern: "カード",
    kind: "transfer",
    transferAccountId: FX.accounts.card,
    ...over,
  } as never);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.data;
};

describe("quy tắc loại transfer", () => {
  it("tạo/đọc: kind, tài khoản đối ứng, không danh mục; chuyển loại khi sửa", async () => {
    const r = await transferRule();
    expect(r).toMatchObject({
      kind: "transfer",
      category: null,
      transferAccount: { id: FX.accounts.card },
      invalidReason: null,
    });
    expect((await rulesQueries.getCategoryRules())[0]).toMatchObject({ kind: "transfer" });
    const upd = await rulesActions.updateCategoryRule({
      id: r.id,
      kind: "category",
      categoryId: FX.categories.dining,
    });
    expect(upd).toMatchObject({
      ok: true,
      data: { kind: "category", transferAccount: null, category: { id: FX.categories.dining } },
    });
    const back = await rulesActions.updateCategoryRule({
      id: r.id,
      kind: "transfer",
      transferAccountId: FX.accounts.pasmo,
    });
    expect(back).toMatchObject({
      ok: true,
      data: { kind: "transfer", category: null, transferAccount: { id: FX.accounts.pasmo } },
    });
    const rows = await t.db.select().from(w3.categoryRules);
    expect(rows[0]).toMatchObject({
      kind: "transfer",
      categoryId: null,
      transferAccountId: FX.accounts.pasmo,
    });
  });

  it("kiểm: thiếu tài khoản, có cả danh mục, tài khoản không có/lưu trữ/trùng tài khoản áp dụng", async () => {
    const mk = (extra: object) =>
      rulesActions.createCategoryRule({
        name: "R",
        matchType: "contains",
        pattern: "x",
        ...extra,
      } as never);
    expect(await mk({ kind: "transfer" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(
      await mk({
        kind: "transfer",
        transferAccountId: FX.accounts.card,
        categoryId: FX.categories.dining,
      }),
    ).toMatchObject({ ok: false });
    expect(
      await mk({ categoryId: FX.categories.dining, transferAccountId: FX.accounts.card }),
    ).toMatchObject({ ok: false });
    expect(await mk({})).toMatchObject({ ok: false });
    expect(await mk({ kind: "transfer", transferAccountId: "nope" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(
      await mk({
        kind: "transfer",
        transferAccountId: FX.accounts.card,
        accountId: FX.accounts.card,
      }),
    ).toMatchObject({ ok: false });
    await t.db
      .update(s.accounts)
      .set({ archivedAt: 1 })
      .where(eq(s.accounts.id, FX.accounts.pasmo));
    expect(await mk({ kind: "transfer", transferAccountId: FX.accounts.pasmo })).toMatchObject({
      ok: false,
      error: { code: "ARCHIVED" },
    });
  });

  it("DB chặn hàng sai hình dạng (CHECK category_rules_kind_shape)", async () => {
    await expect(
      t.db.insert(w3.categoryRules).values({
        name: "x",
        matchType: "contains",
        pattern: "x",
        kind: "transfer",
        categoryId: FX.categories.dining,
        transferAccountId: FX.accounts.card,
        priority: 0,
      }),
    ).rejects.toThrow();
  });

  it("thử quy tắc thấy quy tắc transfer; nhập tay (getCategorySuggestion) không bao giờ gợi ý transfer; tài khoản lưu trữ → bỏ qua", async () => {
    const r = await transferRule();
    const test = await rulesActions.testCategoryRules({ name: "ｶｰﾄﾞ カード引落" });
    expect(test).toMatchObject({ ok: true, data: { winner: { id: r.id, kind: "transfer" } } });
    expect(await rulesQueries.getCategorySuggestion({ name: "カード引落" })).toBeNull();
    await t.db.update(s.accounts).set({ archivedAt: 1 }).where(eq(s.accounts.id, FX.accounts.card));
    const after = await rulesActions.testCategoryRules({ name: "カード引落" });
    expect(after.ok && after.data.winner).toBeNull();
    expect(after.ok && after.data.ignored[0]?.reason).toBe(
      "Tài khoản đối ứng của quy tắc đã lưu trữ",
    );
    expect((await rulesQueries.getCategoryRules())[0]?.invalidReason).toBe("account_archived");
  });
});

describe("nhập CSV với quy tắc transfer", () => {
  const preview = async (text: string) => {
    const r = await importActions.previewImport({
      accountId: BANK,
      fileName: "a.csv",
      fileBase64: b64(text),
    });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.data;
  };
  const commit = (vm: { batchId: string; idempotencyKey: string }, decisions: object[]) =>
    importActions.commitImport({
      moneyEpoch: 0,
      batchId: vm.batchId,
      idempotencyKey: vm.idempotencyKey,
      decisions,
    } as never);

  it("xem trước gợi ý chuyển theo quy tắc; xác nhận không chọn gì → nhập thành chuyển nội bộ", async () => {
    const rule = await transferRule();
    const vm = await preview(csv("2026-12-11,カード引落 12月分,25000,,,K1"));
    expect(vm.rows[0]).toMatchObject({
      suggestedTransfer: { reason: "rule", account: { id: FX.accounts.card } },
      suggestedByRule: { id: rule.id },
      suggestedCategory: null,
    });
    const res = await commit(vm, [{ line: 2, decision: "import" }]);
    expect(res).toMatchObject({ ok: true, data: { importedCount: 1 } });
    const tx = (await t.db.select().from(s.transactions)).find((x) =>
      x.merchant?.startsWith("カード引落"),
    )!;
    expect(tx).toMatchObject({
      type: "transfer",
      accountId: BANK,
      toAccountId: FX.accounts.card,
      amount: 25000,
    });
  });

  it("người dùng chọn danh mục hoặc transferAccountId: null thì không tự chuyển", async () => {
    await transferRule();
    const vm = await preview(
      csv("2026-12-11,カード引落,25000,,,K1", "2026-12-11,カード別,700,,,K2"),
    );
    const res = await commit(vm, [
      { line: 2, decision: "import", categoryId: FX.categories.shopping },
      { line: 3, decision: "import", transferAccountId: null, categoryId: FX.categories.dining },
    ]);
    expect(res.ok).toBe(true);
    const made = (await t.db.select().from(s.transactions)).filter((x) =>
      x.merchant?.startsWith("カード"),
    );
    expect(made.map((x) => x.type)).toEqual(["expense", "expense"]);
  });

  describe("khớp kế hoạch trả thẻ (D13.1)", () => {
    let seq = 1;
    const plan = async (over: { amount?: number; date?: string; card?: string } = {}) => {
      const id = crypto.randomUUID();
      await t.db.insert(s.plannedItems).values({
        id,
        date: (over.date ?? "2026-12-12") as never,
        direction: "out",
        amount: over.amount ?? 25000,
        accountId: BANK,
        label: "Trả thẻ",
        status: "planned",
      });
      await t.db.insert(planning.cardStatements).values({
        cardAccountId: over.card ?? FX.accounts.card,
        start: "2025-01-01" as never,
        endExclusive: `2025-02-0${++seq}` as never,
        statementCloseDate: `2025-02-0${seq - 1}` as never,
        paymentDueDate: (over.date ?? "2026-12-12") as never,
        plannedItemId: id,
      });
      return id;
    };

    it("tự khớp khi cùng thẻ, cùng số tiền, ngày lệch ≤ 7; kết quả báo matchedPlannedItems", async () => {
      const planId = await plan();
      const vm = await preview(csv("2026-12-10,カード引落,25000,,,K1"));
      const res = await commit(vm, [
        { line: 2, decision: "import", transferAccountId: FX.accounts.card },
      ]);
      expect(res.ok && res.data.matchedPlannedItems).toEqual([
        { transactionId: res.ok ? res.data.transactionIds[0] : "", plannedItemId: planId },
      ]);
      const item = (
        await t.db.select().from(s.plannedItems).where(eq(s.plannedItems.id, planId))
      )[0]!;
      expect(item.status).toBe("matched");
      expect(item.matchedTransactionId).toBe(res.ok ? res.data.transactionIds[0] : "");
      const again = await commit(vm, [
        { line: 2, decision: "import", transferAccountId: FX.accounts.card },
      ]);
      expect(again).toMatchObject({
        ok: true,
        replayed: true,
        data: { matchedPlannedItems: [{ plannedItemId: planId }] },
      });
    });

    it("không khớp khi khác số tiền, lệch > 7 ngày, khác thẻ; mỗi kế hoạch chỉ khớp một lần", async () => {
      const wrongAmount = await plan({ amount: 24000 });
      const far = await plan({ date: "2026-12-28" });
      const vm = await preview(csv("2026-12-10,カード引落,25000,,,K1"));
      const r1 = await commit(vm, [
        { line: 2, decision: "import", transferAccountId: FX.accounts.card },
      ]);
      expect(r1.ok && r1.data.matchedPlannedItems).toEqual([]);
      for (const id of [wrongAmount, far]) {
        expect(
          (await t.db.select().from(s.plannedItems).where(eq(s.plannedItems.id, id)))[0]?.status,
        ).toBe("planned");
      }
      const right = await plan();
      const vm2 = await preview(
        csv("2026-12-11,カード引落 A,25000,,,K2", "2026-12-11,カード引落 B,25000,,,K3"),
      );
      const r2 = await commit(vm2, [
        { line: 2, decision: "import", transferAccountId: FX.accounts.card },
        { line: 3, decision: "import", transferAccountId: FX.accounts.card },
      ]);
      expect(r2.ok && r2.data.matchedPlannedItems).toHaveLength(1);
      expect(r2.ok && r2.data.matchedPlannedItems?.[0]?.plannedItemId).toBe(right);
    });

    it("chuyển sang tài khoản không phải thẻ có kế hoạch thì không khớp", async () => {
      const id = await plan();
      const vm = await preview(csv("2026-12-10,Nạp,25000,,,K1"));
      const res = await commit(vm, [
        { line: 2, decision: "import", transferAccountId: FX.accounts.pasmo },
      ]);
      expect(res.ok && res.data.matchedPlannedItems).toEqual([]);
      expect(
        (await t.db.select().from(s.plannedItems).where(eq(s.plannedItems.id, id)))[0]?.status,
      ).toBe("planned");
    });
  });
});
