/**
 * D29 – Chuyển giữa các "hũ": action thật trên DB libSQL đã migrate + fixture; auth được mock (D8).
 * Mọi cặp nguồn/đích, không đủ số dư, hoàn tác, idempotent, kỳ đã chốt, moneyEpoch.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, like } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({
  db: null as unknown as Db,
  authorized: true,
  getDbCalls: 0,
}));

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

import type { JarListVM, JarRef } from "@/contracts/jars";
import * as jarActions from "@/server/actions/jars";
import * as goalsActions from "@/server/actions/goals";
import * as budgetActions from "@/server/actions/budget";
import * as goalsQueries from "@/server/queries/goals";
import * as jarQueries from "@/server/queries/jars";
import { jarKey } from "@/domain/budget/jars";

const TODAY = "2026-12-13";
const GOAL = FX.goals.travel;
const DINING = FX.categories.dining;
const SHOPPING = FX.categories.shopping;
const key = () => crypto.randomUUID();

const U: JarRef = { kind: "unassigned" };
const cat = (categoryId: string): JarRef => ({ kind: "category", categoryId });
const goal = (goalId: string): JarRef => ({ kind: "goal", goalId });

let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;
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
  state.getDbCalls = 0;
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

type R<T> =
  | { ok: true; data: T; replayed?: boolean }
  | { ok: false; error: { code: string; message: string; fieldErrors?: Record<string, string[]> } };
function must<T>(r: R<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}

async function jars(): Promise<JarListVM> {
  return must(await jarActions.listJars({}));
}
async function avail(ref: JarRef): Promise<number> {
  const j = (await jars()).jars.find((x) => x.key === jarKey(ref));
  if (!j) throw new Error(`không thấy hũ ${jarKey(ref)}`);
  return j.available;
}
const transfer = (from: JarRef, to: JarRef, amount: number, extra: Record<string, unknown> = {}) =>
  jarActions.transferBetweenJars({
    moneyEpoch: 0,
    idempotencyKey: key(),
    from,
    to,
    amount,
    ...extra,
  });
const movementCount = async () => (await t.db.select().from(s.budgetMovements)).length;

/** Nạp quỹ trước để quỹ có tiền làm nguồn. */
async function seedGoal(amount: number) {
  must(await transfer(U, goal(GOAL), amount));
}

describe("D8: chưa đăng nhập bị chặn trước khi chạm DB", () => {
  it.each([
    ["listJars", () => jarActions.listJars({})],
    ["transferBetweenJars", () => transfer(U, cat(DINING), 100)],
    ["undoJarTransfer", () => jarActions.undoJarTransfer({ transferId: key() })],
  ] as const)("%s → UNAUTHORIZED", async (_n, fn) => {
    state.authorized = false;
    expect(await fn()).toMatchObject({ ok: false, error: { code: "UNAUTHORIZED" } });
    expect(state.getDbCalls).toBe(0);
  });
  it("getJarList → chuyển hướng", async () => {
    state.authorized = false;
    await expect(jarQueries.getJarList()).rejects.toThrow(/NEXT_REDIRECT/);
  });
});

describe("danh sách hũ", () => {
  it("Chưa phân bổ đứng đầu, rồi danh mục chi, rồi quỹ; danh mục thu không có", async () => {
    const vm = await jars();
    expect(vm.periodStatus).toBe("open");
    expect(vm.jars[0]).toMatchObject({ kind: "unassigned", label: "Chưa phân bổ / Tiết kiệm" });
    expect(vm.jars.some((j) => j.key === `category:${DINING}`)).toBe(true);
    expect(vm.jars.some((j) => j.key === `category:${FX.categories.income}`)).toBe(false);
    expect(vm.jars.at(-1)).toMatchObject({ kind: "goal", key: `goal:${GOAL}` });
    const kinds = vm.jars.map((j) => j.kind);
    expect(kinds.indexOf("goal")).toBeGreaterThan(kinds.lastIndexOf("category"));
  });
});

describe("mọi cặp nguồn/đích", () => {
  const cases: [string, () => JarRef, () => JarRef, string[]][] = [
    ["danh mục → danh mục", () => cat(SHOPPING), () => cat(DINING), ["transfer"]],
    ["Chưa phân bổ → danh mục", () => U, () => cat(DINING), ["transfer"]],
    ["danh mục → Chưa phân bổ", () => cat(SHOPPING), () => U, ["transfer"]],
    ["Chưa phân bổ → quỹ", () => U, () => goal(GOAL), ["goal_hold"]],
    ["danh mục → quỹ", () => cat(SHOPPING), () => goal(GOAL), ["goal_hold"]],
    ["quỹ → Chưa phân bổ", () => goal(GOAL), () => U, ["goal_release"]],
    ["quỹ → danh mục", () => goal(GOAL), () => cat(DINING), ["goal_release", "transfer"]],
  ];
  it.each(cases)("%s: nguồn −, đích +, các hũ khác giữ nguyên", async (_n, f, d, kinds) => {
    await seedGoal(5_000);
    const from = f();
    const to = d();
    const before = await jars();
    const res = must(await transfer(from, to, 1_000, { reason: "thử" }));
    const after = await jars();
    const get = (vm: JarListVM, ref: JarRef) =>
      vm.jars.find((j) => j.key === jarKey(ref))!.available;
    expect(get(after, from)).toBe(get(before, from) - 1_000);
    expect(get(after, to)).toBe(get(before, to) + 1_000);
    for (const j of before.jars) {
      if (j.key === jarKey(from) || j.key === jarKey(to)) continue;
      expect(after.jars.find((x) => x.key === j.key)?.available).toBe(j.available);
    }
    expect(res.from).toMatchObject({ before: get(before, from), after: get(after, from) });
    expect(res.to).toMatchObject({ before: get(before, to), after: get(after, to) });
    expect(res.label).toMatch(/^Chuyển hũ: .+ → .+$/);
    const rows = await t.db
      .select()
      .from(s.budgetMovements)
      .where(like(s.budgetMovements.idempotencyKey, `jar:${res.transferId}:%`));
    expect(rows.map((r) => r.kind)).toEqual(kinds);
    expect(rows.every((r) => r.reason === `${res.label} · thử`)).toBe(true);
    expect(res.movementIds).toHaveLength(kinds.length);
  });

  it("quỹ → quỹ: rút rồi nạp, cùng lý do, liên kết cùng khóa", async () => {
    const other = must(
      await goalsActions.createGoal({ moneyEpoch: 0, name: "Quỹ khẩn cấp", targetAmount: 100_000 }),
    ).id;
    await seedGoal(5_000);
    const res = must(await transfer(goal(GOAL), goal(other), 2_000));
    expect(await avail(goal(GOAL))).toBe(3_000);
    expect(await avail(goal(other))).toBe(2_000);
    const rows = await t.db
      .select()
      .from(s.budgetMovements)
      .where(like(s.budgetMovements.idempotencyKey, `jar:${res.transferId}:%`));
    expect(rows.map((r) => r.kind)).toEqual(["goal_release", "goal_hold"]);
    expect(new Set(rows.map((r) => r.reason))).toEqual(
      new Set(["Chuyển hũ: Quỹ du lịch → Quỹ khẩn cấp"]),
    );
  });
});

describe("không đủ số dư hũ nguồn", () => {
  it("danh mục: không quá phần còn lại, lỗi tiếng Việt có số còn lại, không ghi gì", async () => {
    const left = await avail(cat(SHOPPING));
    const n = await movementCount();
    const r = await transfer(cat(SHOPPING), cat(DINING), left + 1);
    expect(r).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    if (r.ok) return;
    expect(r.error.message).toMatch(/chỉ còn|đã hết tiền/);
    expect(r.error.fieldErrors?.amount?.[0]).toMatch(/^Tối đa /);
    expect(await movementCount()).toBe(n);
    // Đúng bằng số còn lại thì được.
    if (left > 0) must(await transfer(cat(SHOPPING), cat(DINING), left));
  });
  it("quỹ: không quá số đang giữ", async () => {
    await seedGoal(1_000);
    const r = await transfer(goal(GOAL), cat(DINING), 1_001);
    expect(r).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    if (!r.ok) expect(r.error.message).toContain("Quỹ du lịch chỉ còn ¥1.000");
  });
  it("Chưa phân bổ: không được âm", async () => {
    const left = await avail(U);
    const r = await transfer(U, cat(DINING), Math.max(0, left) + 1);
    expect(r).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });
  it("cùng hũ → VALIDATION ở trường `to`", async () => {
    const r = await transfer(cat(DINING), cat(DINING), 100);
    expect(r).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    if (!r.ok) expect(r.error.fieldErrors?.to).toBeDefined();
  });
  it("danh mục thu / quỹ không tồn tại bị từ chối", async () => {
    expect(await transfer(U, cat(FX.categories.income), 100)).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(await transfer(U, goal("goal_missing"), 100)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });
});

describe("idempotent, dryRun, moneyEpoch", () => {
  it("gửi lại cùng khóa → bản gốc, không ghi trùng; khác thao tác → CONFLICT", async () => {
    await seedGoal(5_000);
    const idempotencyKey = key();
    const input = { moneyEpoch: 0, idempotencyKey, from: goal(GOAL), to: cat(DINING), amount: 700 };
    const a = await jarActions.transferBetweenJars(input);
    const n = await movementCount();
    const b = await jarActions.transferBetweenJars(input);
    expect(b).toMatchObject({ ok: true, replayed: true });
    expect(must(b).movementIds).toEqual(must(a).movementIds);
    expect(await movementCount()).toBe(n);
    expect(await avail(goal(GOAL))).toBe(4_300);
    const c = await jarActions.transferBetweenJars({ ...input, amount: 800 });
    expect(c).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });
  it("hai lần gửi song song cùng khóa → một lần", async () => {
    await seedGoal(5_000);
    const input = {
      moneyEpoch: 0,
      idempotencyKey: key(),
      from: goal(GOAL),
      to: U,
      amount: 1_000,
    };
    await Promise.all([
      jarActions.transferBetweenJars(input),
      jarActions.transferBetweenJars(input),
    ]);
    expect(await avail(goal(GOAL))).toBe(4_000);
  });
  it("dryRun không ghi gì nhưng trả trước/sau", async () => {
    const n = await movementCount();
    const before = await avail(cat(SHOPPING));
    const r = must(await transfer(cat(SHOPPING), U, 500, { dryRun: true }));
    expect(r.movementIds).toEqual([]);
    expect(r.from.after).toBe(before - 500);
    expect(await movementCount()).toBe(n);
  });
  it("moneyEpoch lệch → CONFLICT currency_changed, không ghi", async () => {
    const n = await movementCount();
    const r = await jarActions.transferBetweenJars({
      moneyEpoch: 99,
      idempotencyKey: key(),
      from: cat(SHOPPING),
      to: U,
      amount: 100,
    });
    expect(r).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await movementCount()).toBe(n);
  });
});

describe("hoàn tác", () => {
  it("đảo mọi chân, số về như cũ; hoàn tác lại → replayed", async () => {
    await seedGoal(5_000);
    const before = await jars();
    const res = must(await transfer(goal(GOAL), cat(DINING), 1_500));
    const undo = await jarActions.undoJarTransfer({ transferId: res.transferId });
    expect(undo).toMatchObject({ ok: true, data: { undone: true } });
    const after = await jars();
    expect(after.jars.map((j) => [j.key, j.available])).toEqual(
      before.jars.map((j) => [j.key, j.available]),
    );
    const n = await movementCount();
    expect(await jarActions.undoJarTransfer({ transferId: res.transferId })).toMatchObject({
      ok: true,
      replayed: true,
    });
    expect(await movementCount()).toBe(n);
    const reversals = await t.db
      .select()
      .from(s.budgetMovements)
      .where(eq(s.budgetMovements.kind, "reversal"));
    expect(
      reversals.filter((r) => r.idempotencyKey.startsWith(`jar:${res.transferId}:undo:`)),
    ).toHaveLength(2);
    expect(reversals.every((r) => r.reason.startsWith("Hoàn tác chuyển hũ:"))).toBe(true);
  });
  it("hũ đích không còn đủ tiền → không hoàn tác được (không làm âm)", async () => {
    await seedGoal(2_000);
    const res = must(await transfer(goal(GOAL), U, 2_000));
    // Tiêu hết phần Chưa phân bổ vừa nhận.
    const u = await avail(U);
    must(await transfer(U, cat(DINING), u));
    const r = await jarActions.undoJarTransfer({ transferId: res.transferId });
    expect(r).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await avail(goal(GOAL))).toBe(0);
  });
  it("không tìm thấy → NOT_FOUND", async () => {
    expect(await jarActions.undoJarTransfer({ transferId: key() })).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });
});

describe("kỳ và lịch sử", () => {
  it("kỳ đã chốt → PERIOD_CLOSED", async () => {
    const r = await transfer(cat(SHOPPING), U, 100, { periodStart: "2026-10-25" });
    // Kỳ trước trong fixture có thể đang mở; chốt rồi thử lại.
    if (r.ok) {
      must(await budgetActions.closePeriod({ periodStart: "2026-10-25", dryRun: false }));
      expect(await transfer(cat(SHOPPING), U, 100, { periodStart: "2026-10-25" })).toMatchObject({
        ok: false,
        error: { code: "PERIOD_CLOSED" },
      });
    } else {
      expect(r.error.code).toBe("PERIOD_CLOSED");
    }
  });
  it("lịch sử quỹ hiện nhãn 'Chuyển hũ: A → B'", async () => {
    await seedGoal(3_000);
    must(await transfer(goal(GOAL), cat(DINING), 1_000));
    const detail = await goalsQueries.getGoalDetail({ goalId: GOAL });
    const reasons = detail.history.map((h) => h.reason);
    expect(reasons.some((x) => /^Chuyển hũ: .+ → Ăn ngoài$/.test(x))).toBe(true);
  });
});
