/**
 * Kiểm định vòng 6: đổi đơn vị tiền D18 (docs/reviews/w3-backend-d18.md). `it.fails` = đang lỗi.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { ChangeCurrencyInput } from "@/contracts";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import { convertGroupHalfEven } from "@/domain/money";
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
    requireOwnerForRoute: vi.fn(async () => ({ ok: true, session })),
  };
});
import * as budgetActions from "@/server/actions/budget";
import * as goalsActions from "@/server/actions/goals";
import * as settingsActions from "@/server/actions/settings";
import * as txActions from "@/server/actions/transactions";
import { getAppStatus } from "@/server/queries/settings";
import * as goalsRepo from "@/server/repo/goals";

const key = () => crypto.randomUUID();
const A = "2026-11-25";
let t: TestDb;
beforeEach(async () => {
  process.env.APP_FIXED_NOW = "2026-12-13T03:00:00Z";
  t = await createTestDb();
  state.db = t.db;
  await insertFixture(t.db, buildFixture("2026-12-13"));
});
afterEach(() => t?.cleanup());

function okData<T>(r: { ok: true; data: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.data;
}
async function confirmFresh(input: ChangeCurrencyInput) {
  const preview = await settingsActions.changeCurrency({ ...input, dryRun: true });
  return preview.ok
    ? settingsActions.changeCurrency({
        ...input,
        previewFingerprint: preview.data.previewFingerprint!,
      })
    : preview;
}
const relabelToVnd = async () =>
  okData(await confirmFresh({ idempotencyKey: key(), to: "VND", mode: "relabel" }));
const vndToJpy = () =>
  confirmFresh({
    idempotencyKey: key(),
    to: "JPY",
    mode: "convert",
    rateNum: 1,
    rateDen: 170,
  });

describe("R6-1: dồn phần chênh làm tròn vào phần tử cuối có thể làm phần tử đó âm", () => {
  it("đo ở hàm thuần: [2.000.000, 1.500.000, 85.000, 0] ₫ ÷ 170 → không phần tử nào âm (đã sửa)", () => {
    expect(convertGroupHalfEven([2_000_000, 1_500_000, 85_000, 0], 1, 170)).toEqual([
      11765, 8823, 500, 0,
    ]);
  });

  it("R6-1: hạn mức cơ bản có một danh mục 0 ₫ vẫn quy đổi được, không mục nào âm", async () => {
    await relabelToVnd();
    const { moneyEpoch } = await getAppStatus();
    okData(
      await budgetActions.setBaseAllocations({
        moneyEpoch,
        // D53: tăng hạn mức lớn lấn quỹ khẩn cấp 20 % ⇒ cần lý do.
        emergencyReason: "Test quy đổi tiền",
        periodStart: A,
        items: [
          { categoryId: FX.categories.rent, amount: 2_000_000 },
          { categoryId: FX.categories.dining, amount: 1_500_000 },
          { categoryId: FX.categories.groceries, amount: 85_000 },
          { categoryId: FX.categories.train, amount: 0 },
          { categoryId: FX.categories.shopping, amount: 0 },
          { categoryId: FX.categories.utilities, amount: 0 },
        ],
      }),
    );
    const res = await vndToJpy();
    expect(res.ok ? "ok" : res.error).toBe("ok");
    const allocs = await t.db.select().from(s.budgetAllocations);
    expect(allocs.every((a) => a.amount >= 0)).toBe(true);
  });
});

describe("R6-2: quy đổi làm số giữ của quỹ âm", () => {
  it("R6-2: nạp 1.000 ₫, chi bằng quỹ 3×255 + 235 ₫ → sau ÷170 số giữ không âm", async () => {
    await relabelToVnd();
    const { moneyEpoch } = await getAppStatus();
    const GOAL = FX.goals.travel;
    okData(
      await goalsActions.holdToGoal({
        moneyEpoch,
        idempotencyKey: key(),
        goalId: GOAL,
        periodStart: A,
        amount: 1_000,
      }),
    );
    for (const amount of [255, 255, 255, 235]) {
      const tx = okData(
        await txActions.createTransaction({
          moneyEpoch,
          type: "expense",
          idempotencyKey: key(),
          date: "2026-12-12",
          accountId: FX.accounts.bank,
          amount,
          splits: [{ categoryId: FX.categories.shopping, amount }],
        }),
      ).transaction;
      okData(
        await goalsActions.linkGoalSpending({
          moneyEpoch,
          goalId: GOAL,
          transactionId: tx.id,
          amount,
        }),
      );
    }
    expect(await goalsRepo.heldOf(t.db, GOAL)).toBe(0);
    const res = await vndToJpy();
    expect(res.ok).toBe(true);
    // 1.000/170 = 5,88 → 6; 255/170 = 1,5 → 2 (×3); 235/170 = 1,38 → 1 ⇒ 6 − 7 = −1.
    expect(await goalsRepo.heldOf(t.db, GOAL)).toBeGreaterThanOrEqual(0);
  });
});

describe("đạt: JPY → VND (×170) rồi VND → JPY (÷170) trở về đúng số cũ", () => {
  it("số tiền giao dịch và hạn mức giữ nguyên sau khứ hồi", async () => {
    const before = await t.db
      .select({ id: s.transactions.id, a: s.transactions.amount })
      .from(s.transactions);
    okData(
      await confirmFresh({
        idempotencyKey: key(),
        to: "VND",
        mode: "convert",
        rateNum: 170,
        rateDen: 1,
      }),
    );
    okData(await vndToJpy());
    const after = await t.db
      .select({ id: s.transactions.id, a: s.transactions.amount })
      .from(s.transactions);
    expect(after.sort((x, y) => x.id.localeCompare(y.id))).toEqual(
      before.sort((x, y) => x.id.localeCompare(y.id)),
    );
    const settings = await t.db.select().from(s.settings).where(eq(s.settings.id, 1)).get();
    expect(settings?.currency).toBe("JPY");
  });
});

describe("đạt: sao lưu giữ đơn vị tiền", () => {
  it("relabel sang VND → tải bản sao lưu → khôi phục vào DB mới → vẫn VND", async () => {
    const backupActions = await import("@/server/actions/backup");
    const { GET } = await import("@/app/api/backup/route");
    await relabelToVnd();
    const content = await (await GET(new Request("http://x/api/backup"))).text();
    const other = await createTestDb();
    try {
      state.db = other.db;
      const preview = okData(await backupActions.previewRestore({ fileName: "b.json", content }));
      okData(
        await backupActions.confirmRestore({
          idempotencyKey: key(),
          previewHash: preview.previewHash,
          previewToken: preview.previewToken,
          confirmReplaceAll: true,
          content,
        }),
      );
      const st = await other.db.select().from(s.settings).where(eq(s.settings.id, 1)).get();
      expect(st?.currency).toBe("VND");
    } finally {
      state.db = t.db;
      other.cleanup();
    }
  });
});
