/**
 * D25: tư vấn phân bổ + đánh giá tháng trên DB thật đã migrate + fixture. Workers AI được thay bằng
 * kịch bản cố định (không gọi thật). Kiểm: cổng chủ sở hữu, tạo lười idempotent (kể cả gửi song
 * song: một hàng, một request AI), diễn giải AI/khoan dung/kiểm số/văn bản theo luật, đánh giá lại
 * có giới hạn tần suất, lập phương án, áp dụng (allocation + goal hold, tạo kỳ D6a, gửi lại không
 * ghi trùng, planHash/moneyEpoch), sao lưu/khôi phục và wipe.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as adv from "@/db/advisor-schema";
import * as s from "@/db/schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";
import type * as CloudflareModule from "@/server/ai/cloudflare";
import type * as ChatModule from "@/server/ai/chat";

type ChatCompletionRequest = ChatModule.ChatCompletionRequest;
type ChatCompletionResult = ChatModule.ChatCompletionResult;

const state = vi.hoisted(() => ({
  db: null as unknown as Db,
  authorized: true,
  aiKey: "test-cf-token" as string | undefined,
  script: [] as (ChatCompletionResult | Error)[],
  requests: [] as ChatCompletionRequest[],
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/env", () => ({
  getServerEnv: () => ({
    CLOUDFLARE_ACCOUNT_ID: "acc-test",
    CLOUDFLARE_AI_API_TOKEN: state.aiKey,
    CLOUDFLARE_AI_MODEL: "test-model",
  }),
}));
vi.mock("@/server/ai/cloudflare", async (importOriginal) => {
  const actual = await importOriginal<typeof CloudflareModule>();
  return {
    ...actual,
    createCloudflareChat: vi.fn(() => async (request: ChatCompletionRequest) => {
      state.requests.push(structuredClone(request));
      // Nhường lượt để hai lời gọi song song chồng nhau thật.
      await new Promise((r) => setTimeout(r, 5));
      const next = state.script.shift();
      if (!next) throw new Error("kịch bản AI đã hết");
      if (next instanceof Error) throw next;
      return next;
    }),
  };
});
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

import {
  applyAllocationPlan,
  dismissMonthlyReview,
  ensureMonthlyReview,
  planAllocation,
  regenerateMonthlyReview,
} from "@/server/actions/advisor";
import { getLatestMonthlyReview, getMonthlyReview } from "@/server/queries/advisor";
import { narrativeChat } from "@/server/ai/advisor-narrative";
import { AiProviderError } from "@/server/ai/chat";
import { exportBackupData, restoreBusinessData, wipeBusinessData } from "@/server/repo/backup";
import { withWriteTransaction } from "@/server/repo/executor";

const TODAY = "2026-12-13";
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;
const setToday = (d: string) => {
  process.env.APP_FIXED_NOW = `${d}T03:00:00Z`;
};

const aiTurn = (json: unknown): ChatCompletionResult => ({
  content: typeof json === "string" ? json : JSON.stringify(json),
  toolCalls: [],
  finishReason: "stop",
});
const GOOD_AI = {
  title: "Một tháng khá ổn",
  highlights: ["Chi tiêu đều đặn", "Ăn ngoài vẫn là khoản lớn", "Tiết kiệm được một phần"],
  recommendations: [
    { text: "Áp dụng phương án Cân bằng", refId: "plan:balanced" },
    { text: "Theo dõi Ăn ngoài", refId: `cat:${FX.categories.dining}` },
    { text: "Một khuyến nghị id lạ", refId: "cat:khong-co" },
  ],
};

beforeAll(() => setToday(TODAY));
afterAll(() => {
  if (previousFixedNow === undefined) delete process.env.APP_FIXED_NOW;
  else process.env.APP_FIXED_NOW = previousFixedNow;
});
beforeEach(async () => {
  setToday(TODAY);
  t = await createTestDb();
  state.db = t.db;
  state.authorized = true;
  state.aiKey = "test-cf-token";
  state.script = [];
  state.requests = [];
  await insertFixture(t.db, buildFixture(TODAY));
  // Các bộ D25 viết trước chế độ tự động (D25b §4): tắt để chỉ kiểm luồng xác nhận thủ công.
  // Bộ D25b bật lại (hoặc xóa dòng để kiểm mặc định BẬT).
  await t.db.insert(adv.advisorSettings).values({ id: 1, autoEnabled: false });
});
afterEach(() => t?.cleanup());

const reviewRows = () => t.db.select().from(adv.advisorReviews);
const ageReview = (ms: number) =>
  t.db.run(
    sql`UPDATE advisor_reviews SET created_at = created_at - ${ms}, regenerated_at = regenerated_at - ${ms}`,
  );

describe("D25: cổng", () => {
  it("chưa đăng nhập → UNAUTHORIZED, không gọi AI, không ghi", async () => {
    state.authorized = false;
    expect(await ensureMonthlyReview()).toMatchObject({
      ok: false,
      error: { code: "UNAUTHORIZED" },
    });
    expect(await planAllocation({ variant: "balanced" })).toMatchObject({ ok: false });
    expect(
      await applyAllocationPlan({
        moneyEpoch: 0,
        idempotencyKey: crypto.randomUUID(),
        variant: "balanced",
        planHash: "x".repeat(64),
      }),
    ).toMatchObject({ ok: false, error: { code: "UNAUTHORIZED" } });
    await expect(getLatestMonthlyReview()).rejects.toThrow("NEXT_REDIRECT");
    expect(state.requests).toHaveLength(0);
    expect(await reviewRows()).toHaveLength(0);
  });
});

describe("D25: đánh giá tháng tạo lười", () => {
  it("tạo một lần cho kỳ vừa đóng, idempotent; một request AI không công cụ", async () => {
    state.script = [aiTurn(GOOD_AI)];
    const first = await ensureMonthlyReview();
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.created).toBe(true);
    const review = first.data.review!;
    expect(review.period.start).toBe("2026-10-25");
    expect(review.period.endExclusive).toBe("2026-11-25");
    expect(review.status).toBe("pending");
    expect(review.assessment.dataStatus).toBe("insufficient_data"); // mới có 1 kỳ đầy đủ
    expect(review.plans.map((p) => p.variant)).toEqual(["rule_50_30_20", "balanced", "aggressive"]);
    // D25b #11: kỳ 25/11–24/12 đã qua quá nửa (13/12) ⇒ phương án nhắm kỳ kế.
    expect(review.plans[0]!.targetPeriod.start).toBe("2026-12-25");
    // D25a: mới 1 kỳ đầy đủ ⇒ không hạ cố định/thiết yếu dưới hạn mức hiện tại (Tàu điện ¥8.000).
    for (const plan of review.plans) {
      for (const line of plan.categories) {
        if (line.bucket === "flexible" || line.currentLimit === null) continue;
        expect(line.proposed).toBeGreaterThanOrEqual(line.currentLimit);
      }
      const train = plan.categories.find((c) => c.category.id === FX.categories.train)!;
      expect(train.proposed).toBe(8_000);
      expect(train.reason).toContain("Mới có 1 kỳ dữ liệu đầy đủ");
      expect(plan.totalAllocated + plan.leftover).toBe(plan.income.amount);
    }
    expect(review.narrative.source).toBe("ai");
    expect(review.narrative.model).toBe("test-model");
    expect(review.narrative.title).toBe("Một tháng khá ổn");
    expect(review.narrative.recommendations.map((r) => r.refId)).toEqual([
      "plan:balanced",
      `cat:${FX.categories.dining}`,
      null,
    ]);
    expect(state.requests).toHaveLength(1);
    const req = state.requests[0]!;
    expect(req.tools).toBeUndefined();
    const userMsg = req.messages.find((m) => m.role === "user")!;
    expect(typeof userMsg.content === "string" && userMsg.content.length).toBeLessThan(5_100);

    const again = await ensureMonthlyReview();
    expect(again).toMatchObject({ ok: true, data: { created: false, review: { id: review.id } } });
    expect(state.requests).toHaveLength(1);
    expect(await reviewRows()).toHaveLength(1);
    expect((await getLatestMonthlyReview())?.id).toBe(review.id);
    expect((await getMonthlyReview({ periodStart: "2026-10-25" }))?.id).toBe(review.id);
    expect(await getMonthlyReview({ periodStart: "2026-09-25" })).toBeNull();
  });

  it("gửi song song → một hàng, một request AI", async () => {
    state.script = [aiTurn(GOOD_AI), aiTurn(GOOD_AI)];
    const [a, b] = await Promise.all([ensureMonthlyReview(), ensureMonthlyReview()]);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect([a.data.created, b.data.created].sort()).toEqual([false, true]);
    expect(a.data.review!.id).toBe(b.data.review!.id);
    expect(await reviewRows()).toHaveLength(1);
    expect(state.requests).toHaveLength(1);
  });

  it("thiếu key → văn bản theo luật, không gọi AI; số liệu vẫn đủ", async () => {
    state.aiKey = undefined;
    const res = await ensureMonthlyReview();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const n = res.data.review!.narrative;
    expect(n.source).toBe("rules");
    expect(n.fallbackReason).toBe("Trợ lý AI chưa bật; đây là nhận xét theo luật.");
    expect(n.highlights.length).toBeGreaterThan(0);
    expect(state.requests).toHaveLength(0);
    expect(res.data.review!.plans[0]!.categories.length).toBeGreaterThan(0);
  });

  it("AI lỗi hoặc JSON hỏng → theo luật; số lạ của AI bị thay bằng câu theo luật", async () => {
    state.script = [new AiProviderError("Workers AI trả lỗi 429", 429)];
    const res = await ensureMonthlyReview();
    expect(res.ok && res.data.review!.narrative).toMatchObject({
      source: "rules",
      fallbackReason: expect.stringContaining("quá tải"),
    });

    await ageReview(11 * 60_000);
    state.script = [aiTurn("xin lỗi, không có JSON")];
    const bad = await regenerateMonthlyReview({ periodStart: "2026-10-25" });
    expect(bad.ok && bad.data.narrative.source).toBe("rules");

    await ageReview(11 * 60_000);
    state.script = [
      aiTurn(
        "```json\n" +
          JSON.stringify({
            ...GOOD_AI,
            highlights: ["Nên tiết kiệm ¥123.457 mỗi tháng", "Chi đều", "Ổn"],
          }) +
          "\n```",
      ),
    ];
    const guarded = await regenerateMonthlyReview({ periodStart: "2026-10-25" });
    expect(guarded.ok).toBe(true);
    if (!guarded.ok) return;
    expect(guarded.data.narrative.source).toBe("ai");
    expect(guarded.data.narrative.highlights.join(" ")).not.toContain("123.457");
    expect(guarded.data.narrative.highlights[1]).toBe("Chi đều");
  });

  it("đánh giá lại: giới hạn tần suất (CONFLICT kèm retryAfterMs), bỏ qua → dismissed → pending", async () => {
    state.script = [aiTurn(GOOD_AI)];
    await ensureMonthlyReview();
    const tooSoon = await regenerateMonthlyReview({ periodStart: "2026-10-25" });
    expect(tooSoon).toMatchObject({
      ok: false,
      error: { code: "CONFLICT", details: { reason: "rate_limited" } },
    });
    if (!tooSoon.ok) expect(Number(tooSoon.error.details?.retryAfterMs)).toBeGreaterThan(0);
    expect(state.requests).toHaveLength(1);

    const dismissed = await dismissMonthlyReview({ periodStart: "2026-10-25" });
    expect(dismissed).toMatchObject({ ok: true, data: { status: "dismissed" } });

    await ageReview(11 * 60_000);
    state.script = [aiTurn(GOOD_AI)];
    const again = await regenerateMonthlyReview({ periodStart: "2026-10-25" });
    expect(again).toMatchObject({ ok: true, data: { status: "pending", canRegenerate: false } });
    expect(state.requests).toHaveLength(2);
    expect(await regenerateMonthlyReview({ periodStart: "2026-01-25" })).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });

  it("sang kỳ mới → đánh giá kỳ vừa đóng với 2 kỳ đầy đủ (đủ dữ liệu)", async () => {
    state.aiKey = undefined;
    await ensureMonthlyReview();
    setToday("2026-12-26");
    const res = await ensureMonthlyReview();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.created).toBe(true);
    const r = res.data.review!;
    expect(r.period.start).toBe("2026-11-25");
    expect(r.assessment.dataStatus).toBe("ok");
    expect(r.assessment.historyPeriods).toHaveLength(2);
    const dining = r.assessment.categories.find((c) => c.category.id === FX.categories.dining)!;
    expect(dining.last).toBeGreaterThanOrEqual(36_000);
    expect(r.plans[0]!.targetPeriod).toMatchObject({ start: "2026-12-25", exists: true });
    expect(await reviewRows()).toHaveLength(2);
    expect((await getLatestMonthlyReview())?.period.start).toBe("2026-11-25");
  });

  it("đổi phiên bản tiền (khôi phục/đổi đơn vị) → tính lại khi ensure", async () => {
    state.aiKey = undefined;
    const first = await ensureMonthlyReview();
    await t.db.update(s.settings).set({ moneyEpoch: 5 });
    const again = await ensureMonthlyReview();
    expect(again.ok && again.data.created).toBe(false);
    const [row] = await reviewRows();
    expect(row!.moneyEpoch).toBe(5);
    expect(first.ok && again.ok && again.data.review!.id === first.data.review!.id).toBe(true);
  });
});

describe("D25: lập và áp dụng phương án", () => {
  it('lập phương án: tổng ≤ thu nhập, ổn định, có "nếu…"', async () => {
    const res = await planAllocation({
      variant: "target",
      desiredSavings: 60_000,
      goalWhatIf: { targetAmount: 500_000, periods: 10, goalId: FX.goals.travel },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const { plan, goalWhatIf } = res.data;
    expect(plan.targetPeriod.start).toBe("2026-12-25"); // #11: kỳ đang chạy đã qua quá nửa
    expect(plan.income.amount).toBeGreaterThan(0);
    expect(plan.totalAllocated).toBeLessThanOrEqual(plan.income.amount);
    expect(plan.totalAllocated + plan.leftover).toBe(plan.income.amount);
    expect(goalWhatIf).toMatchObject({ periods: 10, calculatorHref: "/tiet-kiem/tinh-nguoc" });
    expect(goalWhatIf!.perPeriod).toBe(Math.ceil((500_000 - goalWhatIf!.alreadyHeld) / 10));
    const again = await planAllocation({ variant: "target", desiredSavings: 60_000 });
    expect(again.ok && again.data.plan.planHash).toBe(plan.planHash);

    expect(await planAllocation({ variant: "target" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(
      await planAllocation({ variant: "balanced", targetPeriodStart: "2026-12-01" }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });

  it("áp dụng: ghi đúng hạn mức + nạp quỹ; gửi lại không ghi trùng; đánh dấu đánh giá", async () => {
    state.aiKey = undefined;
    await ensureMonthlyReview();
    const planned = await planAllocation({ variant: "balanced" });
    if (!planned.ok) throw new Error("plan failed");
    const plan = planned.data.plan;
    const key = crypto.randomUUID();
    const input = {
      moneyEpoch: 0,
      idempotencyKey: key,
      variant: "balanced" as const,
      targetPeriodStart: plan.targetPeriod.start,
      planHash: plan.planHash,
      reviewPeriodStart: "2026-10-25",
    };
    const res = await applyAllocationPlan(input);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.periodCreated).toBe(false);
    expect(res.data.href).toContain(`anchor=${plan.targetPeriod.start}`);

    const periodId = res.data.periodId;
    const allocs = new Map(
      (
        await t.db
          .select()
          .from(s.budgetAllocations)
          .where(eq(s.budgetAllocations.periodId, periodId))
      ).map((r) => [r.categoryId, r.amount]),
    );
    for (const line of plan.categories) expect(allocs.get(line.category.id)).toBe(line.proposed);
    const goalLine = plan.goals.find((g) => g.goal.id === FX.goals.travel)!;
    const holds = () =>
      t.db
        .select()
        .from(s.budgetMovements)
        .where(
          and(
            eq(s.budgetMovements.kind, "goal_hold"),
            eq(s.budgetMovements.toGoalId, FX.goals.travel),
          ),
        );
    const holdsBefore = (await holds()).length;
    // D25b #1: Chưa phân bổ kỳ đích = 0 ⇒ không nạp ngay, ghi "nạp khi có tiền".
    if (goalLine.proposed > 0) {
      const preview = plan.applyPreview!.goals.find((g) => g.goalId === FX.goals.travel)!;
      expect(res.data.goalHolds.reduce((a, g) => a + g.amount, 0)).toBe(preview.holdNow);
      expect(res.data.goalPending?.reduce((a, g) => a + g.amount, 0) ?? 0).toBe(
        preview.pendingAfter,
      );
    }

    const replay = await applyAllocationPlan(input);
    expect(replay).toMatchObject({
      ok: true,
      replayed: true,
      data: { applicationId: res.data.applicationId },
    });
    const [r1, r2] = await Promise.all([applyAllocationPlan(input), applyAllocationPlan(input)]);
    expect(r1.ok && r2.ok).toBe(true);
    expect((await holds()).length).toBe(holdsBefore);
    expect(await t.db.select().from(adv.advisorApplications)).toHaveLength(1);

    const review = await getMonthlyReview({ periodStart: "2026-10-25" });
    expect(review).toMatchObject({ status: "applied", appliedVariant: "balanced" });
  });

  it("kỳ đích chưa tạo → tạo kỳ theo D6a trong cùng transaction", async () => {
    const planned = await planAllocation({
      variant: "aggressive",
      targetPeriodStart: "2027-01-25",
    });
    if (!planned.ok) throw new Error(JSON.stringify(planned.error));
    expect(planned.data.plan.targetPeriod.exists).toBe(false);
    const res = await applyAllocationPlan({
      moneyEpoch: 0,
      idempotencyKey: crypto.randomUUID(),
      variant: "aggressive",
      targetPeriodStart: "2027-01-25",
      planHash: planned.data.plan.planHash,
    });
    expect(res).toMatchObject({
      ok: true,
      data: { periodCreated: true, periodStart: "2027-01-25" },
    });
    const period = await t.db
      .select()
      .from(s.budgetPeriods)
      .where(eq(s.budgetPeriods.start, "2027-01-25"))
      .get();
    expect(period).toBeTruthy();
    const allocs = await t.db
      .select()
      .from(s.budgetAllocations)
      .where(eq(s.budgetAllocations.periodId, period!.id));
    for (const line of planned.data.plan.categories) {
      expect(allocs.find((a) => a.categoryId === line.category.id)?.amount).toBe(line.proposed);
    }
  });

  it("planHash lệch → CONFLICT plan_changed; moneyEpoch cũ → CONFLICT currency_changed; không ghi", async () => {
    const planned = await planAllocation({ variant: "balanced" });
    if (!planned.ok) throw new Error("plan failed");
    const base = {
      idempotencyKey: crypto.randomUUID(),
      variant: "balanced" as const,
      planHash: planned.data.plan.planHash,
    };
    expect(
      await applyAllocationPlan({ ...base, moneyEpoch: 0, planHash: "0".repeat(64) }),
    ).toMatchObject({
      ok: false,
      error: { code: "CONFLICT", details: { reason: "plan_changed" } },
    });
    expect(await applyAllocationPlan({ ...base, moneyEpoch: 9 })).toMatchObject({
      ok: false,
      error: { code: "CONFLICT", details: { reason: "currency_changed" } },
    });
    expect(await t.db.select().from(adv.advisorApplications)).toHaveLength(0);
  });
});

describe("D25: sao lưu và xóa dữ liệu", () => {
  it("bảng tư vấn nằm trong bản sao lưu, bị wipe và khôi phục lại", async () => {
    state.aiKey = undefined;
    await ensureMonthlyReview();
    const planned = await planAllocation({ variant: "balanced" });
    if (!planned.ok) throw new Error("plan failed");
    await applyAllocationPlan({
      moneyEpoch: 0,
      idempotencyKey: crypto.randomUUID(),
      variant: "balanced",
      planHash: planned.data.plan.planHash,
      reviewPeriodStart: "2026-10-25",
    });
    const data = await exportBackupData(t.db);
    expect(data.advisor_reviews).toHaveLength(1);
    expect(data.advisor_applications).toHaveLength(1);
    expect(Object.keys(data.advisor_reviews![0]!)).not.toContain("money_epoch");

    await withWriteTransaction(t.db, (tx) => wipeBusinessData(tx));
    expect(await reviewRows()).toHaveLength(0);
    expect(await t.db.select().from(adv.advisorApplications)).toHaveLength(0);

    await withWriteTransaction(t.db, (tx) => restoreBusinessData(tx, data));
    const rows = await reviewRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("applied");
    expect(await t.db.select().from(adv.advisorApplications)).toHaveLength(1);

    // Tệp sao lưu cũ (thiếu nhóm tư vấn) vẫn khôi phục được.
    const old = { ...data };
    delete old.advisor_reviews;
    delete old.advisor_applications;
    await withWriteTransaction(t.db, (tx) => restoreBusinessData(tx, old));
    expect(await reviewRows()).toHaveLength(0);
  });
});

describe("D25/D24b: request diễn giải gọn (mọi nhà cung cấp)", () => {
  it("narrativeChat ép max_completion_tokens 700, JSON, không suy nghĩ, bỏ công cụ", async () => {
    let sent: ChatCompletionRequest | null = null;
    const base = async (request: ChatCompletionRequest) => {
      sent = request;
      return { content: "{}", toolCalls: [], finishReason: "stop" };
    };
    await narrativeChat(base)({
      messages: [{ role: "user", content: "x" }],
      tools: [{ type: "function", function: { name: "t", description: "d", parameters: {} } }],
      maxCompletionTokens: 4096,
    });
    expect(sent).toEqual({
      messages: [{ role: "user", content: "x" }],
      maxCompletionTokens: 700,
      reasoningEffort: "none",
      responseFormat: "json_object",
      temperature: 0.3,
    });
  });
});
