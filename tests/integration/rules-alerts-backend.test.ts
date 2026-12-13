/** Backend quy tắc gợi ý danh mục + cảnh báo theo ngưỡng (Đợt 3). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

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

import * as rulesActions from "@/server/actions/rules";
import * as rulesQueries from "@/server/queries/rules";
import * as budgetQueries from "@/server/queries/budget";
import * as cashflowQueries from "@/server/queries/cashflow";
import { evaluateThreshold } from "@/server/repo/alerts";

const TODAY = "2026-12-13";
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

const rule = async (over: Record<string, unknown> = {}) => {
  const r = await rulesActions.createCategoryRule({
    name: "R",
    matchType: "contains",
    pattern: "lawson",
    categoryId: FX.categories.dining,
    ...over,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.data;
};

describe("quy tắc gợi ý danh mục", () => {
  it("tạo thêm cuối danh sách ưu tiên, sửa, xóa", async () => {
    const a = await rule({ name: "A" });
    const b = await rule({ name: "B", pattern: "family" });
    expect([a.priority, b.priority]).toEqual([0, 1]);
    expect((await rulesQueries.getCategoryRules()).map((r) => r.name)).toEqual(["A", "B"]);
    const upd = await rulesActions.updateCategoryRule({
      id: a.id,
      pattern: "ローソン",
      enabled: false,
    });
    expect(upd).toMatchObject({
      ok: true,
      data: { pattern: "ローソン", enabled: false, name: "A" },
    });
    expect(await rulesActions.deleteCategoryRule({ id: b.id })).toMatchObject({ ok: true });
    expect(await rulesActions.deleteCategoryRule({ id: b.id })).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(await rulesActions.updateCategoryRule({ id: "zzz", name: "X" })).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });

  it("sắp thứ tự: phải đủ tập id, đổi được ưu tiên, lệch → CONFLICT", async () => {
    const a = await rule({ name: "A" });
    const b = await rule({ name: "B" });
    const c = await rule({ name: "C" });
    const ok = await rulesActions.reorderCategoryRules({ ids: [c.id, a.id, b.id] });
    expect(ok.ok && ok.data.map((r) => r.name)).toEqual(["C", "A", "B"]);
    expect(await rulesActions.reorderCategoryRules({ ids: [a.id, b.id] })).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    expect(
      await rulesActions.reorderCategoryRules({ ids: [a.id, a.id, b.id, c.id] }),
    ).toMatchObject({ ok: false });
    expect((await rulesQueries.getCategoryRules()).map((r) => r.name)).toEqual(["C", "A", "B"]);
  });

  it("chặn regex nguy hiểm, quá dài, danh mục không có/đã lưu trữ", async () => {
    const bad = await rulesActions.createCategoryRule({
      name: "R",
      matchType: "regex",
      pattern: "(a+)+$",
      categoryId: FX.categories.dining,
    });
    expect(bad).toMatchObject({
      ok: false,
      error: {
        code: "VALIDATION",
        fieldErrors: { pattern: [expect.stringContaining("lặp một nhóm")] },
      },
    });
    expect(
      await rulesActions.createCategoryRule({
        name: "R",
        matchType: "regex",
        pattern: "a".repeat(81),
        categoryId: FX.categories.dining,
      }),
    ).toMatchObject({ ok: false });
    expect(
      await rulesActions.createCategoryRule({
        name: "R",
        matchType: "regex",
        pattern: "(",
        categoryId: FX.categories.dining,
      }),
    ).toMatchObject({ ok: false });
    expect(
      await rulesActions.createCategoryRule({
        name: "R",
        matchType: "contains",
        pattern: "x",
        categoryId: "nope",
      }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    await t.db
      .update(s.categories)
      .set({ archivedAt: 1 })
      .where(eq(s.categories.id, FX.categories.groceries));
    expect(
      await rulesActions.createCategoryRule({
        name: "R",
        matchType: "contains",
        pattern: "x",
        categoryId: FX.categories.groceries,
      }),
    ).toMatchObject({ ok: false, error: { code: "ARCHIVED" } });
    expect(
      await rulesActions.createCategoryRule({
        name: "R",
        matchType: "contains",
        pattern: "x",
        categoryId: FX.categories.dining,
        accountId: "nope",
      }),
    ).toMatchObject({ ok: false });
    expect(
      await rulesActions.createCategoryRule({
        name: "",
        matchType: "contains",
        pattern: "x",
        categoryId: FX.categories.dining,
      }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });

  it("regex hợp lệ khớp không phân biệt hoa/thường", async () => {
    await rule({ matchType: "regex", pattern: "^(lawson|family ?mart)\\b" });
    const r = await rulesActions.testCategoryRules({ name: "FamilyMart Ueno" });
    expect(r).toMatchObject({ ok: true, data: { winner: { matchType: "regex" } } });
  });

  it("thử quy tắc: người thắng, mọi quy tắc khớp theo thứ tự, quy tắc bị bỏ vì danh mục lưu trữ", async () => {
    const a = await rule({ name: "Rộng", pattern: "law", categoryId: FX.categories.shopping });
    const b = await rule({ name: "Hẹp", pattern: "lawson", categoryId: FX.categories.dining });
    await rule({ name: "Tắt", pattern: "lawson", enabled: false });
    const r1 = await rulesActions.testCategoryRules({ name: "LAWSON 渋谷" });
    expect(r1.ok && r1.data.winner?.name).toBe("Rộng");
    expect(r1.ok && r1.data.matched.map((m) => m.name)).toEqual(["Rộng", "Hẹp"]);
    await rulesActions.reorderCategoryRules({
      ids: [b.id, a.id, (await rulesQueries.getCategoryRules()).find((x) => x.name === "Tắt")!.id],
    });
    const r2 = await rulesActions.testCategoryRules({ name: "lawson" });
    expect(r2.ok && r2.data.winner?.name).toBe("Hẹp");
    await t.db
      .update(s.categories)
      .set({ archivedAt: 1 })
      .where(eq(s.categories.id, FX.categories.dining));
    const r3 = await rulesActions.testCategoryRules({ name: "lawson" });
    expect(r3.ok && r3.data.winner?.name).toBe("Rộng");
    expect(r3.ok && r3.data.ignored.map((i) => i.rule.name)).toEqual(["Hẹp"]);
    const listed = await rulesQueries.getCategoryRules();
    expect(listed.find((x) => x.name === "Hẹp")?.invalidReason).toBe("category_archived");
    expect(await rulesActions.testCategoryRules({ name: "không khớp" })).toMatchObject({
      ok: true,
      data: { winner: null, matched: [] },
    });
  });

  it("quy tắc theo tài khoản chỉ áp cho tài khoản đó", async () => {
    await rule({ name: "Chỉ bank", accountId: FX.accounts.bank });
    expect(
      (await rulesActions.testCategoryRules({ name: "lawson", accountId: FX.accounts.bank })).ok &&
        1,
    ).toBe(1);
    const other = await rulesActions.testCategoryRules({
      name: "lawson",
      accountId: FX.accounts.cash,
    });
    expect(other.ok && other.data.winner).toBeNull();
    const mine = await rulesActions.testCategoryRules({
      name: "lawson",
      accountId: FX.accounts.bank,
    });
    expect(mine.ok && mine.data.winner?.name).toBe("Chỉ bank");
  });

  it("gợi ý khi nhập tay dùng cùng quy tắc, lọc theo loại danh mục", async () => {
    await rule({ name: "Combini" });
    await rule({ name: "Lương", pattern: "lương", categoryId: FX.categories.income });
    const hit = await rulesQueries.getCategorySuggestion({ name: "Lawson Shibuya" });
    expect(hit).toMatchObject({ ruleName: "Combini", category: { id: FX.categories.dining } });
    expect(await rulesQueries.getCategorySuggestion({ name: "Lương T12" })).toBeNull(); // chi không gợi ý danh mục thu
    expect(
      await rulesQueries.getCategorySuggestion({ name: "Lương T12", kind: "income" }),
    ).toMatchObject({ category: { id: FX.categories.income } });
    expect(await rulesQueries.getCategorySuggestion({ name: "zzz" })).toBeNull();
  });

  it("xóa quy tắc không làm hỏng dòng nhập đã tham chiếu (FK set null)", async () => {
    const r = await rule();
    await t.db.insert(w3.importBatches).values({
      id: "b1",
      accountId: FX.accounts.bank,
      idempotencyKey: "a".repeat(64),
      fileName: "x.csv",
      fileSha256: "b".repeat(64),
      fileSize: 1,
      encoding: "utf-8",
      delimiter: ",",
      mapping: "{}",
      rowCount: 1,
    });
    await t.db.insert(w3.importRows).values({
      batchId: "b1",
      line: 2,
      raw: "[]",
      date: "2026-12-01",
      signedAmount: -1,
      status: "new",
      suggestedByRuleId: r.id,
    });
    expect(await rulesActions.deleteCategoryRule({ id: r.id })).toMatchObject({ ok: true });
    expect((await t.db.select().from(w3.importRows))[0]?.suggestedByRuleId).toBeNull();
  });
});

describe("evaluateThreshold (thuần)", () => {
  it("percent: chưa đạt / đạt / vượt hạn mức; hạn mức ≤ 0 không đủ cơ sở", () => {
    expect(evaluateThreshold("percent", 80, 7_900, 10_000).level).toBe("below");
    expect(evaluateThreshold("percent", 80, 8_000, 10_000).level).toBe("reached");
    expect(evaluateThreshold("percent", 80, 10_000, 10_000).level).toBe("reached");
    expect(evaluateThreshold("percent", 80, 10_001, 10_000).level).toBe("exceeded");
    expect(evaluateThreshold("percent", 80, 5, 0)).toEqual({
      level: "below",
      usedPct: null,
      unsupportedReason: "limit_not_positive",
    });
    expect(evaluateThreshold("percent", 80, 5, -100).unsupportedReason).toBe("limit_not_positive");
    expect(evaluateThreshold("percent", 80, 5, null).unsupportedReason).toBe("limit_not_positive");
    expect(evaluateThreshold("percent", 80, 8_000, 10_000).usedPct).toBe(80);
  });
  it("amount: dưới / đúng bằng / vượt, không cần hạn mức", () => {
    expect(evaluateThreshold("amount", 5_000, 4_999, null).level).toBe("below");
    expect(evaluateThreshold("amount", 5_000, 5_000, null).level).toBe("reached");
    expect(evaluateThreshold("amount", 5_000, 5_001, 0).level).toBe("exceeded");
    expect(evaluateThreshold("amount", 5_000, 5_001, 0).unsupportedReason).toBeNull();
  });
});

describe("cảnh báo theo ngưỡng", () => {
  const th = async (over: Record<string, unknown>) => {
    const r = await rulesActions.createAlertThreshold({
      moneyEpoch: 0,
      scope: "category",
      categoryId: FX.categories.dining,
      thresholdType: "percent",
      value: 1,
      ...over,
    } as never);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.data;
  };
  const line = async (categoryId: string) => {
    const b = await budgetQueries.getBudgetPeriod({ anchor: TODAY });
    return b.lines.find((l) => l.category.id === categoryId)!;
  };

  it("CRUD, kiểm phạm vi và chặn ngưỡng trùng", async () => {
    const a = await th({});
    expect(a).toMatchObject({
      scope: "category",
      thresholdType: "percent",
      value: 1,
      enabled: true,
      category: { id: FX.categories.dining },
    });
    expect(
      await rulesActions.createAlertThreshold({
        moneyEpoch: 0,
        scope: "category",
        categoryId: FX.categories.dining,
        thresholdType: "percent",
        value: 1,
      }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(
      await rulesActions.createAlertThreshold({
        moneyEpoch: 0,
        scope: "total",
        thresholdType: "amount",
        value: 1000,
      }),
    ).toMatchObject({ ok: true });
    expect(
      await rulesActions.createAlertThreshold({
        moneyEpoch: 0,
        scope: "total",
        thresholdType: "amount",
        value: 1000,
      }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(
      await rulesActions.createAlertThreshold({
        moneyEpoch: 0,
        scope: "category",
        thresholdType: "percent",
        value: 80,
      }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(
      await rulesActions.createAlertThreshold({
        moneyEpoch: 0,
        scope: "category",
        categoryId: FX.categories.income,
        thresholdType: "percent",
        value: 80,
      }),
    ).toMatchObject({ ok: false });
    expect(
      await rulesActions.createAlertThreshold({
        moneyEpoch: 0,
        scope: "total",
        thresholdType: "percent",
        value: 5000,
      }),
    ).toMatchObject({ ok: false });
    expect(
      await rulesActions.createAlertThreshold({
        moneyEpoch: 0,
        scope: "category",
        categoryId: "nope",
        thresholdType: "percent",
        value: 80,
      }),
    ).toMatchObject({ ok: false });
    const upd = await rulesActions.updateAlertThreshold({
      moneyEpoch: 0,
      id: a.id,
      value: 90,
      enabled: false,
    });
    expect(upd).toMatchObject({ ok: true, data: { value: 90, enabled: false } });
    expect(
      await rulesActions.updateAlertThreshold({ moneyEpoch: 0, id: a.id, value: 2000 }),
    ).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(
      await rulesActions.updateAlertThreshold({ moneyEpoch: 0, id: "zzz", value: 5 }),
    ).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(await rulesActions.deleteAlertThreshold({ id: a.id })).toMatchObject({ ok: true });
    expect(await rulesActions.deleteAlertThreshold({ id: a.id })).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });

  it("đánh giá theo số liệu của engine ngân sách; getAlerts chỉ đọc, không ghi alert_events", async () => {
    const dining = await line(FX.categories.dining);
    expect(dining.spent).toBeGreaterThan(0);
    expect(dining.adjustedLimit).toBeGreaterThan(0);
    const low = await th({ value: 1 }); // 1% → chắc chắn đạt
    const high = await th({ value: 1000 }); // 1000% → chưa đạt
    const amt = await th({ thresholdType: "amount", value: dining.spent });
    const total = await th({ scope: "total", categoryId: null, thresholdType: "amount", value: 1 });
    const first = await rulesQueries.getAlerts();
    expect(first.thresholds).toHaveLength(4);
    const by = (id: string) => first.alerts.find((a) => a.threshold.id === id)!;
    expect(by(low.id)).toMatchObject({
      spent: dining.spent,
      adjustedLimit: dining.adjustedLimit,
      level: expect.stringMatching(/reached|exceeded/),
      dismissed: false,
      alertKey: expect.stringMatching(/^.+:\d{4}-\d{2}-\d{2}$/),
    });
    expect(by(low.id).period.status).toBe("open");
    expect(by(high.id)).toMatchObject({ level: "below", firstReachedAt: null });
    expect(by(amt.id).level).toBe("reached");
    expect(by(total.id).level).toBe("exceeded");
    expect(by(low.id).usedPct).toBeCloseTo((dining.spent / dining.adjustedLimit) * 100, 0);
    const many = await Promise.all([
      rulesQueries.getAlerts(),
      rulesQueries.getAlerts(),
      rulesQueries.getAlerts(),
    ]);
    expect(many.every((m) => m.alerts.length === 4)).toBe(true);
    expect(await t.db.select().from(w3.alertEvents)).toHaveLength(0); // render không ghi
  });

  it("dismissAlert: ẩn ở đúng mức, idempotent, restore hiện lại; mức đổi thì hiện lại", async () => {
    const low = await th({ value: 1 });
    const key = (await rulesQueries.getAlerts()).alerts[0]!.alertKey!;
    const d1 = await rulesActions.dismissAlert({
      alertKey: key,
      idempotencyKey: crypto.randomUUID(),
    });
    expect(d1).toMatchObject({
      ok: true,
      data: { dismissed: true, firstReachedAt: expect.any(Number) },
    });
    const d2 = await rulesActions.dismissAlert({
      alertKey: key,
      idempotencyKey: crypto.randomUUID(),
    });
    expect(d2).toMatchObject({ ok: true, replayed: true, data: { dismissed: true } });
    const par = await Promise.all(
      [1, 2, 3].map(() =>
        rulesActions.dismissAlert({ alertKey: key, idempotencyKey: crypto.randomUUID() }),
      ),
    );
    expect(par.every((r) => r.ok)).toBe(true);
    expect(await t.db.select().from(w3.alertEvents)).toHaveLength(1);
    expect((await rulesQueries.getAlerts()).alerts[0]?.dismissed).toBe(true);
    // Mức đổi (chi nhiều hơn → hết hạn mức) → hiện lại
    await t.db.update(w3.alertEvents).set({ level: "reached" });
    await t.db
      .update(w3.alertThresholds)
      .set({ value: 1 })
      .where(eq(w3.alertThresholds.id, low.id));
    const lvl = (await rulesQueries.getAlerts()).alerts[0]!;
    if (lvl.level !== "reached") expect(lvl.dismissed).toBe(false);
    await t.db.update(w3.alertEvents).set({ level: lvl.level as "reached" });
    expect(
      await rulesActions.restoreAlert({ alertKey: key, idempotencyKey: crypto.randomUUID() }),
    ).toMatchObject({ ok: true, data: { dismissed: false } });
    expect(
      await rulesActions.restoreAlert({ alertKey: key, idempotencyKey: crypto.randomUUID() }),
    ).toMatchObject({ ok: true, replayed: true });
  });

  it("dismissAlert: chặn cảnh báo chưa đạt, khóa sai, kỳ khác, ngưỡng không có", async () => {
    const high = await th({ value: 1000 });
    const k = (await rulesQueries.getAlerts()).alerts[0]!.alertKey!;
    const id = () => crypto.randomUUID();
    expect(await rulesActions.dismissAlert({ alertKey: k, idempotencyKey: id() })).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    expect(
      await rulesActions.dismissAlert({ alertKey: "bad", idempotencyKey: id() }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(
      await rulesActions.dismissAlert({ alertKey: "zzz:2026-11-25", idempotencyKey: id() }),
    ).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(
      await rulesActions.dismissAlert({ alertKey: `${high.id}:2020-01-01`, idempotencyKey: id() }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await rulesActions.dismissAlert({ alertKey: k, idempotencyKey: "x" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(await t.db.select().from(w3.alertEvents)).toHaveLength(0);
  });

  it("cảnh báo số dư thấp nhất dự kiến dưới ngưỡng (scope cashflow)", async () => {
    const cf = await cashflowQueries.getCashflow({});
    const lowest = cf.lowestPoint;
    const cash = (value: number) =>
      th({ scope: "cashflow", categoryId: null, thresholdType: "amount", value });
    const over = await cash(lowest.balance + 1);
    const equal = await cash(lowest.balance);
    const under = await cash(Math.max(1, lowest.balance - 1));
    const res = await rulesQueries.getAlerts();
    const by = (id: string) => res.alerts.find((a) => a.threshold.id === id)!;
    expect(by(over.id)).toMatchObject({
      level: "exceeded",
      spent: 1,
      adjustedLimit: null,
      usedPct: null,
      lowestProjected: lowest,
    });
    if (lowest.balance > 0) {
      expect(by(equal.id)).toMatchObject({ level: "reached", spent: 0 });
      expect(by(under.id).level).toBe("below");
    }
    expect(by(over.id).threshold).toMatchObject({
      scope: "cashflow",
      category: null,
      thresholdType: "amount",
    });
    const dis = await rulesActions.dismissAlert({
      alertKey: by(over.id).alertKey!,
      idempotencyKey: crypto.randomUUID(),
    });
    expect(dis).toMatchObject({ ok: true, data: { dismissed: true } });
  });

  it("scope cashflow chỉ nhận ngưỡng tiền, không danh mục; trùng thì CONFLICT, khác scope total thì không trùng", async () => {
    expect(
      await rulesActions.createAlertThreshold({
        moneyEpoch: 0,
        scope: "cashflow",
        thresholdType: "percent",
        value: 50,
      }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(
      await rulesActions.createAlertThreshold({
        moneyEpoch: 0,
        scope: "cashflow",
        categoryId: FX.categories.dining,
        thresholdType: "amount",
        value: 50,
      }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(
      await rulesActions.createAlertThreshold({
        moneyEpoch: 0,
        scope: "cashflow",
        thresholdType: "amount",
        value: 50_000,
      }),
    ).toMatchObject({ ok: true });
    expect(
      await rulesActions.createAlertThreshold({
        moneyEpoch: 0,
        scope: "cashflow",
        thresholdType: "amount",
        value: 50_000,
      }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(
      await rulesActions.createAlertThreshold({
        moneyEpoch: 0,
        scope: "total",
        thresholdType: "amount",
        value: 50_000,
      }),
    ).toMatchObject({ ok: true });
  });

  it("tắt ngưỡng → không còn cảnh báo; ẩn xong rồi xóa ngưỡng thì sự kiện bị xóa theo", async () => {
    const low = await th({ value: 1 });
    const key = (await rulesQueries.getAlerts()).alerts[0]!.alertKey!;
    await rulesActions.dismissAlert({ alertKey: key, idempotencyKey: crypto.randomUUID() });
    expect(await t.db.select().from(w3.alertEvents)).toHaveLength(1);
    await rulesActions.updateAlertThreshold({ moneyEpoch: 0, id: low.id, enabled: false });
    expect((await rulesQueries.getAlerts()).alerts[0]).toMatchObject({
      level: "below",
      firstReachedAt: null,
      dismissed: false,
    });
    await rulesActions.deleteAlertThreshold({ id: low.id });
    expect(await t.db.select().from(w3.alertEvents)).toHaveLength(0);
  });

  it("hạn mức ≤ 0: ngưỡng % không đủ cơ sở, ngưỡng tiền vẫn tính", async () => {
    await t.db
      .update(s.budgetAllocations)
      .set({ amount: 0 })
      .where(eq(s.budgetAllocations.categoryId, FX.categories.groceries));
    const p = await th({ categoryId: FX.categories.groceries, value: 50 });
    const a = await th({ categoryId: FX.categories.groceries, thresholdType: "amount", value: 1 });
    const res = await rulesQueries.getAlerts();
    const pct = res.alerts.find((x) => x.threshold.id === p.id)!;
    const money = res.alerts.find((x) => x.threshold.id === a.id)!;
    expect(pct).toMatchObject({
      unsupportedReason: "limit_not_positive",
      level: "below",
      usedPct: null,
    });
    expect(money.unsupportedReason).toBeNull();
  });

  it("danh sách rỗng khi chưa đặt ngưỡng", async () => {
    expect(await rulesQueries.getAlerts()).toEqual({ alerts: [], thresholds: [] });
  });
});
