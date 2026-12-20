/**
 * D36: nhận xét định kỳ trên DB thật đã migrate + fixture. Kiểm: số liệu tất định của kỳ, tạo bản
 * theo luật khi AI tắt, mỗi (loại, kỳ) một bản, "Tạo ngay" thay bản cũ, đánh dấu đã đọc, tạo bù,
 * AI trả JSON (số bịa bị bỏ, lỗi → theo luật) và cron chặn khi sai CRON_SECRET.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import { insightPeriod } from "@/domain/insights/periods";
import { asLocalDate } from "@/domain/dates";
import { buildFixture } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({
  db: null as unknown as Db,
  authorized: true,
  env: {} as Record<string, unknown>,
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/env", () => ({ getServerEnv: () => state.env }));
vi.mock("@/server/fx", () => ({
  refreshFx: vi.fn(async () => ({ updated: false, latest: null })),
  backfillFx: vi.fn(async () => ({ added: 0, missing: 0 })),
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

import { GET as cronGET } from "@/app/api/cron/insights/route";
import { catchUpInsights, generateInsightNow, markInsightsRead } from "@/server/actions/insights";
import { analyzeInsight } from "@/server/ai/insights";
import { getInsights, getUnreadInsightCount } from "@/server/queries/insights";
import { buildInsightStats } from "@/server/repo/insights";
import { incomeAndSpending } from "@/server/repo/savings-pool";

const TODAY = asLocalDate("2026-12-15");
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;

beforeAll(() => {
  // 03:00 UTC = 12:00 Tokyo: kỳ "ngày" hôm nay chưa đến hạn.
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
  state.env = {};
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

describe("D36: số liệu kỳ", () => {
  it("thu/chi khớp cách tính tiết kiệm; danh mục không vượt tổng chi", async () => {
    const p = insightPeriod("month", TODAY);
    const s = await buildInsightStats(t.db, p, TODAY);
    const ref = await incomeAndSpending(t.db, p.start, p.endExclusive);
    expect(s.income).toBe(ref.income);
    expect(s.spent).toBe(ref.spent);
    expect(s.net).toBe(ref.income - ref.spent);
    expect(s.title).toBe("tháng 12/2026");
    expect(s.asOf).toBe(TODAY);
    expect(s.transactionCount).toBeGreaterThan(0);
    const catSum = s.categories.reduce((a, c) => a + c.amount, 0);
    expect(catSum).toBeLessThanOrEqual(s.spent);
    expect(s.topExpenses.length).toBeLessThanOrEqual(5);
    expect(typeof s.savings.freeSavings).toBe("number");
  });
});

describe("D36: tạo, đọc, tạo bù", () => {
  it("AI tắt → bản theo luật; Tạo ngay thay bản cũ; đánh dấu đã đọc", async () => {
    const r1 = await generateInsightNow({ kind: "month" });
    expect(r1).toMatchObject({ ok: true, data: { source: "rules" } });
    let vm = await getInsights({ kind: "month" });
    expect(vm.reports).toHaveLength(1);
    expect(vm.reports[0]).toMatchObject({ kind: "month", source: "rules", read: false });
    expect(vm.reports[0]!.analysis.headline.length).toBeGreaterThan(5);
    expect(await getUnreadInsightCount()).toBe(1);

    const r2 = await generateInsightNow({ kind: "month" });
    expect(r2.ok).toBe(true);
    vm = await getInsights({ kind: "month" });
    expect(vm.reports).toHaveLength(1);

    await markInsightsRead({ ids: [vm.reports[0]!.id] });
    expect(await getUnreadInsightCount()).toBe(0);
    expect((await getInsights({ kind: "month" })).reports[0]!.read).toBe(true);
  });

  it("tạo bù đúng các kỳ thiếu có giao dịch, chạy lại không tạo trùng", async () => {
    const before = await getInsights();
    const r = await catchUpInsights();
    expect(r).toMatchObject({ ok: true, data: { created: before.missing.length } });
    const after = await getInsights();
    expect(after.missing).toEqual([]);
    expect(after.reports).toHaveLength(before.missing.length);
    expect(await catchUpInsights()).toMatchObject({ ok: true, data: { created: 0 } });
  });

  it("cổng chủ sở hữu", async () => {
    state.authorized = false;
    expect(await generateInsightNow({ kind: "day" })).toMatchObject({ ok: false });
    await expect(getInsights()).rejects.toThrow(/login/);
  });
});

describe("D36: AI", () => {
  it("dùng JSON của AI, bỏ câu có số bịa; lỗi → theo luật", async () => {
    const stats = await buildInsightStats(t.db, insightPeriod("month", TODAY), TODAY);
    const reply = JSON.stringify({
      headline: "Tháng này chi tiêu ổn định.",
      observations: ["Chi tiêu tập trung vào vài danh mục.", "Có khoản lạ ¥987.654."],
      suggestions: ["Ghi đủ các khoản nhỏ để báo cáo sát hơn."],
    });
    const chat = vi.fn(async () => ({ content: reply, toolCalls: [], finishReason: "stop" }));
    const out = await analyzeInsight(chat, stats);
    expect(out.source).toBe("ai");
    expect(out.analysis.observations).toEqual(["Chi tiêu tập trung vào vài danh mục."]);
    expect(chat).toHaveBeenCalledTimes(1);

    const broken = vi.fn(async () => {
      throw new Error("boom");
    });
    expect((await analyzeInsight(broken, stats)).source).toBe("rules");
  });
});

const CRON_KEY = "test-cron-secret-0001";
const WRONG_KEY = "test-cron-secret-0002";
const bearer = (v: string) => `Bearer ${v}`;

describe("D36: cron", () => {
  const req = (auth?: string) =>
    new Request("https://x.test/api/cron/insights", {
      headers: auth ? { authorization: auth } : {},
    }) as unknown as Parameters<typeof cronGET>[0];

  it("từ chối khi chưa đặt hoặc sai CRON_SECRET, chạy khi đúng", async () => {
    expect((await cronGET(req(bearer(WRONG_KEY)))).status).toBe(401);
    state.env = { CRON_SECRET: CRON_KEY };
    expect((await cronGET(req())).status).toBe(401);
    expect((await cronGET(req(bearer(WRONG_KEY)))).status).toBe(401);
    const ok = await cronGET(req(bearer(CRON_KEY)));
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { results: { kind: string; status: string }[] };
    expect(body.results.map((x) => x.kind)).toEqual(["day"]);
    expect(body.results[0]!.status).toBe("created");
    // Chạy lại trong cùng tối: không tạo lại.
    const again = (await (await cronGET(req(bearer(CRON_KEY)))).json()) as {
      results: { status: string }[];
    };
    expect(again.results[0]!.status).toBe("exists");
  });
});
