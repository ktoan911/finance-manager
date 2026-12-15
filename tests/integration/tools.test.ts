/**
 * D38: công cụ trên DB thật đã migrate + fixture — báo về điện thoại (khóa VAPID tự sinh, không lộ
 * qua tùy chọn giao diện, đăng ký/hủy, gửi + xóa thiết bị đã hủy), サブスク, gửi tiền về nhà + tỷ
 * giá, thử thách không chi tiêu, tin tóm tắt hằng tối, đặt lại dữ liệu.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import { asLocalDate } from "@/domain/dates";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db, authorized: true }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/env", () => ({ getServerEnv: () => ({}) }));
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

import { subscribePush, unsubscribePush } from "@/server/actions/push";
import { resetAllData } from "@/server/actions/reset";
import {
  createChallenge,
  deleteChallenge,
  dismissSubscription,
  endChallenge,
  updateRemittanceSettings,
} from "@/server/actions/tools";
import { buildDailyDigest } from "@/server/digest";
import { refreshFx } from "@/server/fx";
import { broadcast, listSubscriptions } from "@/server/push/store";
import { getPushStatus } from "@/server/queries/push";
import { getChallenges, getRemittance, getSubscriptions } from "@/server/queries/tools";
import { readPreferences } from "@/server/repo/preferences";
import { readServerValue, SERVER_KEYS } from "@/server/repo/server-kv";

const TODAY = asLocalDate("2026-12-15");
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;
const SUB = {
  endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
  keys: {
    p256dh:
      "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    auth: "BTBZMqHH6r4Tts7J_aSIgg",
  },
  device: "iPhone",
};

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
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

async function addExpense(date: string, amount: number, category: string, merchant: string) {
  const id = `tx_${date}_${merchant}_${amount}`.replace(/[^a-z0-9_]/gi, "_");
  await t.db.insert(s.transactions).values({
    id,
    type: "expense",
    date: asLocalDate(date),
    amount,
    accountId: FX.accounts.card,
    merchant,
  });
  await t.db
    .insert(s.transactionSplits)
    .values({ transactionId: id, categoryId: category, amount });
}

describe("D38: báo về điện thoại", () => {
  it("khóa VAPID tự sinh một lần, không lộ qua tùy chọn giao diện", async () => {
    const a = await getPushStatus();
    const b = await getPushStatus();
    expect(a.publicKey).toBe(b.publicKey);
    expect(a.publicKey.length).toBeGreaterThan(80);
    const prefs = await readPreferences(t.db);
    expect(JSON.stringify(prefs)).not.toContain("server:");
    expect(Object.keys(prefs).some((k) => k.startsWith("server"))).toBe(false);
  });

  it("đăng ký, chặn endpoint lạ, gửi và xóa thiết bị đã hủy, hủy đăng ký", async () => {
    expect(await subscribePush(SUB)).toMatchObject({ ok: true });
    expect(
      await subscribePush({ ...SUB, endpoint: "https://evil.example.com/collect" }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect((await getPushStatus()).devices).toEqual([
      expect.objectContaining({ device: "iPhone" }),
    ]);

    const calls: string[] = [];
    const out = await broadcast(
      t.db,
      { title: "Sổ Tiền", body: "x", url: "/" },
      {
        subject: "https://example.test",
        fetchImpl: (async (url: string) => {
          calls.push(url);
          return new Response(null, { status: 410 });
        }) as unknown as typeof fetch,
      },
    );
    expect(calls).toEqual([SUB.endpoint]);
    expect(out).toEqual({ sent: 0, gone: 1, failed: 0 });
    expect(await listSubscriptions(t.db)).toEqual([]);

    await subscribePush(SUB);
    expect(await unsubscribePush({ endpoint: SUB.endpoint })).toMatchObject({ ok: true });
    expect(await listSubscriptions(t.db)).toEqual([]);
  });

  it("cổng chủ sở hữu", async () => {
    state.authorized = false;
    expect(await subscribePush(SUB)).toMatchObject({ ok: false });
    await expect(getPushStatus()).rejects.toThrow(/login/);
  });
});

describe("D38: サブスク", () => {
  it("phát hiện khoản tháng, ẩn/hiện lại", async () => {
    for (const d of ["2026-09-05", "2026-10-05", "2026-11-05", "2026-12-05"]) {
      await addExpense(d, 1_490, FX.categories.shopping, "Netflix");
    }
    let vm = await getSubscriptions();
    const netflix = vm.items.find((x) => x.name === "Netflix");
    expect(netflix).toMatchObject({ cadence: "monthly", amount: 1_490, nextDate: "2027-01-05" });
    expect(vm.monthlyTotal).toBeGreaterThanOrEqual(1_490);
    await dismissSubscription({ key: netflix!.key, dismissed: true });
    vm = await getSubscriptions();
    expect(vm.items.some((x) => x.name === "Netflix")).toBe(false);
    expect(vm.dismissed.map((x) => x.name)).toContain("Netflix");
    await dismissSubscription({ key: netflix!.key, dismissed: false });
    expect((await getSubscriptions()).items.some((x) => x.name === "Netflix")).toBe(true);
  });
});

describe("D38: gửi tiền về nhà + tỷ giá", () => {
  it("tổng theo danh mục đã chọn, tỷ giá lưu theo ngày, báo khi chạm ngưỡng một lần", async () => {
    await t.db.insert(s.categories).values({
      id: "cat_remit",
      name: "Gửi tiền về nhà",
      kind: "expense",
      spendingGroup: "fixed",
    });
    await addExpense("2026-12-10", 50_000, "cat_remit", "Gửi mẹ");
    await addExpense("2026-11-10", 40_000, "cat_remit", "Gửi mẹ");
    await updateRemittanceSettings({ alertRate: 160 });

    const fetchImpl = (async () =>
      new Response(JSON.stringify({ date: "2026-12-15", jpy: { vnd: 161.5 } }), {
        status: 200,
      })) as unknown as typeof fetch;
    expect((await refreshFx(t.db, { fetchImpl, force: true })).updated).toBe(true);
    // Chưa quá 6 giờ: không gọi lại.
    expect((await refreshFx(t.db, { fetchImpl })).updated).toBe(false);

    const vm = await getRemittance();
    expect(vm.autoDetected).toBe(true);
    expect(vm.categoryIds).toEqual(["cat_remit"]);
    expect(vm.thisYear).toBe(90_000);
    expect(vm.last12).toBe(90_000);
    expect(vm.avgPerMonth).toBe(45_000);
    expect(vm.months).toHaveLength(12);
    expect(vm.fx?.latest.rate).toBe(161.5);
    expect(vm.recent[0]).toMatchObject({ amount: 50_000, label: "Gửi mẹ", vndNow: 8_075_000 });

    const digest = await buildDailyDigest(t.db, TODAY);
    expect(digest?.body).toContain("Tỷ giá 1 ¥ = 161,50 ₫");
    const again = await buildDailyDigest(t.db, TODAY);
    expect(again?.body ?? "").not.toContain("Tỷ giá");
  });
});

describe("D38: thử thách không chi tiêu", () => {
  it("tạo, đếm ngày, dừng, xóa; báo trong tin tối", async () => {
    const r = await createChallenge({
      kind: "categories",
      categoryIds: [FX.categories.dining],
      days: 7,
      start: asLocalDate("2026-12-13"),
    });
    expect(r.ok).toBe(true);
    expect(await createChallenge({ kind: "categories", categoryIds: [], days: 7 })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });

    let vm = await getChallenges();
    const c = vm.items[0]!;
    expect(c.name).toBe("7 ngày không chi");
    expect(c.categoryNames).toEqual(["Ăn ngoài"]);
    expect(c.progress.state).toBe("active");
    expect(c.progress.dayNumber).toBe(3);

    const digest = await buildDailyDigest(t.db, TODAY);
    expect(digest?.body).toContain("7 ngày không chi");

    await endChallenge({ id: c.id });
    vm = await getChallenges();
    expect(vm.items[0]!.progress.state).toBe("ended");
    await deleteChallenge({ id: c.id });
    expect((await getChallenges()).items).toEqual([]);
  });

  it("đặt lại dữ liệu xóa thử thách và cài đặt gửi tiền, giữ thiết bị", async () => {
    await createChallenge({ kind: "no_spend", days: 3 });
    await updateRemittanceSettings({ alertRate: 170 });
    await subscribePush(SUB);
    expect(await resetAllData({ confirm: "XÓA HẾT" })).toMatchObject({ ok: true });
    expect(await readServerValue(t.db, SERVER_KEYS.challenges)).toBeNull();
    expect(await readServerValue(t.db, SERVER_KEYS.remittance)).toBeNull();
    expect(await listSubscriptions(t.db)).toHaveLength(1);
  });
});
