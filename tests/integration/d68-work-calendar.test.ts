/** D68: lịch nghỉ làm lưu trên DB và đổi mức tiêu hằng ngày của Trang chủ. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import { DEFAULT_WORK_CALENDAR } from "@/domain/work-calendar";
import { buildFixture } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { allowanceOfOverview } from "@/lib/ui/daily-allowance";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => session),
    requireOwnerForAction: vi.fn(async () => ({ ok: true, session })),
  };
});

import { updateWorkCalendar } from "@/server/actions/work-calendar";
import { buildOverviewVM } from "@/server/repo/views";

const TODAY = "2026-12-14"; // thứ Hai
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

describe("D68: lịch nghỉ làm", () => {
  it("mặc định nghỉ cuối tuần; đặt hôm nay là ngày nghỉ thì mức hôm nay tăng, tổng không đổi", async () => {
    const before = await buildOverviewVM(t.db, TODAY);
    expect(before.workCalendar).toEqual(DEFAULT_WORK_CALENDAR);
    expect(before.spentByDay.every((x) => x.date <= TODAY)).toBe(true);
    const perCategory = new Map<string, number>();
    for (const x of before.spentByDay)
      perCategory.set(x.categoryId, (perCategory.get(x.categoryId) ?? 0) + x.amount);
    for (const l of before.budget.lines)
      expect(perCategory.get(l.category.id) ?? 0, l.category.name).toBe(l.spent);
    const a = allowanceOfOverview(before, "JPY");
    expect(a.dayKind).toBe("work");

    const r = await updateWorkCalendar({
      ...DEFAULT_WORK_CALENDAR,
      ranges: [{ start: TODAY, end: TODAY, kind: "off" }],
    });
    expect(r.ok).toBe(true);
    const b = allowanceOfOverview(await buildOverviewVM(t.db, TODAY), "JPY");
    expect(b.dayKind).toBe("off");
    expect(b.poolStart).toBe(a.poolStart);
    expect(b.todayBudget).toBeGreaterThan(a.todayBudget);
    const sum = b.todayBudget + b.fromTomorrow!.days.reduce((x, d) => x + d.amount, 0);
    expect(sum).toBeLessThanOrEqual(b.poolStart + b.todayBudget);
  });

  it("từ chối khoảng ngày ngược và hệ số dưới 1", async () => {
    expect(
      await updateWorkCalendar({
        ...DEFAULT_WORK_CALENDAR,
        ranges: [{ start: "2026-12-20", end: "2026-12-18", kind: "off" }],
      }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await updateWorkCalendar({ ...DEFAULT_WORK_CALENDAR, offRatio: 0.5 })).toMatchObject({
      ok: false,
    });
  });
});
