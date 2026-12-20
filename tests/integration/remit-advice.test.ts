/** D52: gợi ý gửi về nhà trên DB thật + tải bù lịch sử tỷ giá. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addDays, type LocalDate } from "@/domain/dates";
import { buildFixture } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { backfillFx } from "@/server/fx";
import { buildRemitAdvice } from "@/server/repo/remit-advice";
import { readFxStore, writeFxStore, writeRemittanceSettings } from "@/server/repo/tools";
import { DEFAULT_REMIT_PLAN } from "@/domain/remittance/advisor";
import { createTestDb, type TestDb } from "../support/test-db";

const TODAY = "2026-12-15" as LocalDate;
let t: TestDb;

beforeEach(async () => {
  t = await createTestDb();
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

async function seedFx(days: number, todayRate: number) {
  const points = [];
  for (let i = days; i >= 1; i--)
    points.push({ date: addDays(TODAY, -i), rate: 160 + (i % 10), source: "t" });
  points.push({ date: TODAY, rate: todayRate, source: "t" });
  await writeFxStore(t.db, { points, fetchedAt: Date.now() });
}

describe("D52 buildRemitAdvice", () => {
  it("chưa có tỷ giá ⇒ no_data", async () => {
    const a = await buildRemitAdvice(t.db, TODAY);
    expect(a?.verdict).toBe("no_data");
  });

  it("đủ 6 tháng tỷ giá ⇒ có kết luận, số an toàn, so sánh gửi ngay / gom sau lương", async () => {
    await seedFx(185, 175);
    await writeRemittanceSettings(t.db, {
      plan: { ...DEFAULT_REMIT_PLAN, keepMonths: 0, feeFixedJpy: 1_000, feePct: 0.5 },
    });
    const a = (await buildRemitAdvice(t.db, TODAY))!;
    expect(a.fx?.coverageDays).toBeGreaterThanOrEqual(150);
    expect(a.fx?.percentile).toBe(100);
    expect(["send_now", "send_part", "accumulate", "no_money"]).toContain(a.verdict);
    expect(a.minEfficientJpy).toBe(200_000);
    expect(a.batch.nowFeeJpy).toBe(a.maxSendJpy > 0 ? 1_000 + Math.round(a.maxSendJpy * 0.005) : 0);
    expect(a.reasons.length).toBeGreaterThan(2);
    expect(a.headline.length).toBeGreaterThan(10);
  });
});

describe("D52 backfillFx", () => {
  it("tải các ngày còn thiếu, ngày lỗi thì để lần sau", async () => {
    const fetchImpl = (async (url: string) => {
      const m = /(\d{4}-\d{2}-\d{2})/.exec(url);
      if (!m || m[1] === addDays(TODAY, -2)) return new Response("x", { status: 404 });
      return Response.json({ date: m[1], jpy: { vnd: 170.5 } });
    }) as unknown as typeof fetch;
    const out = await backfillFx(t.db, TODAY, { days: 5, fetchImpl });
    expect(out).toEqual({ added: 4, missing: 1 });
    const store = await readFxStore(t.db);
    expect(store.points.map((p) => p.date)).toEqual([5, 4, 3, 1].map((i) => addDays(TODAY, -i)));
    const again = await backfillFx(t.db, TODAY, { days: 5, fetchImpl });
    expect(again).toEqual({ added: 0, missing: 1 });
  });
});
