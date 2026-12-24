/** D56: kế hoạch về nước (lưu trên Turso qua KV), ước tính hưu trí, việc cần làm. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import { buildFixture } from "@/fixtures/build-fixture";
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

import { saveReturnPlan, toggleReturnChecklistItem } from "@/server/actions/tools";
import { getReturnPlan } from "@/server/queries/tools";
import { buildMorningDigest } from "@/server/digest";

const TODAY = "2026-12-13";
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
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

describe("D56: kế hoạch về nước", () => {
  it("chưa có ngày về: không ước tính, việc cần làm chưa có hạn", async () => {
    const vm = await getReturnPlan();
    expect(vm.settings.returnDate).toBeNull();
    expect(vm.daysLeft).toBeNull();
    expect(vm.projectedAtReturn).toBeNull();
    expect(vm.checklist.every((c) => c.dueDate === null && !c.done)).toBe(true);
  });

  it("lưu ngày về + hưu trí ⇒ số ngày còn lại, ước tính hoàn hưu, hạn từng việc; tick đã làm", async () => {
    expect(
      await saveReturnPlan({
        returnDate: "2026-12-20",
        pensionKind: "kosei",
        pensionMonths: 36,
        monthlyKoseiDeduction: 25_620,
      }),
    ).toMatchObject({ ok: true });
    let vm = await getReturnPlan();
    expect(vm.daysLeft).toBe(7);
    expect(vm.monthsLeft).toBe(0);
    expect(vm.pension).toMatchObject({
      multiplier: 36,
      gross: 922_320,
      tax: 188_337,
      net: 733_983,
    });
    const tenshutsu = vm.checklist.find((c) => c.id === "tenshutsu")!;
    expect(tenshutsu).toMatchObject({ dueDate: TODAY, done: false, overdue: false });
    expect(vm.checklist.find((c) => c.id === "notice-housing")!.overdue).toBe(true);

    const digest = await buildMorningDigest(t.db, TODAY);
    expect(digest?.body ?? "").toContain("Về nước: hôm nay nên làm");

    expect(await toggleReturnChecklistItem({ id: "tenshutsu", done: true })).toMatchObject({
      ok: true,
    });
    vm = await getReturnPlan();
    expect(vm.checklist.find((c) => c.id === "tenshutsu")!.done).toBe(true);
    expect(vm.settings.done).toEqual(["tenshutsu"]);
  });
});
