/**
 * D32: "Đặt lại về ban đầu" trên DB đã migrate + fixture đầy đủ. Kiểm: cổng chủ sở hữu, cụm xác nhận,
 * xóa sạch mọi bảng nghiệp vụ (kể cả bảng phụ không sao lưu), giữ bảng đăng nhập, app về màn thiết lập.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKUP_TABLES } from "@/contracts/wave3/backup";
import { isResetConfirmed, normalizeConfirmPhrase } from "@/contracts";
import type { Db } from "@/db/create-client";
import { buildFixture } from "@/fixtures/build-fixture";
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

import { resetAllData } from "@/server/actions/reset";
import { getAppStatus } from "@/server/queries/settings";

const TODAY = "2026-12-13";
const EXTRA_TABLES = ["alert_events", "import_rows", "currency_changes", "ledger_reset_guard"];
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;

async function count(table: string): Promise<number> {
  const res = await t.db.$client.execute(`SELECT count(*) AS n FROM "${table}"`);
  return Number(res.rows[0]?.n);
}

async function totalBusinessRows(): Promise<number> {
  let total = 0;
  for (const table of [...BACKUP_TABLES, ...EXTRA_TABLES]) total += await count(table);
  return total;
}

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
  const now = Date.now();
  await t.db.$client.execute({
    sql: `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
          VALUES ('u1', 'Chủ', 'owner@example.com', 1, ?, ?)`,
    args: [now, now],
  });
});
afterEach(() => t?.cleanup());

describe("D32: cụm xác nhận", () => {
  it("chấp nhận có/không dấu, hoa/thường, khoảng trắng thừa", () => {
    for (const ok of ["XÓA HẾT", "xóa hết", "XOÁ HẾT", "xoa het", "  Xoa   Het "]) {
      expect(isResetConfirmed(ok), ok).toBe(true);
    }
    for (const bad of ["", "XÓA", "xóa hết đi", "RESET", "XOA HE"]) {
      expect(isResetConfirmed(bad), bad).toBe(false);
    }
    expect(normalizeConfirmPhrase("đặt lại")).toBe("DAT LAI");
  });
});

describe("D32: resetAllData", () => {
  it("chưa đăng nhập → UNAUTHORIZED, không chạm DB", async () => {
    state.authorized = false;
    expect(await resetAllData({ confirm: "XÓA HẾT" })).toMatchObject({
      ok: false,
      error: { code: "UNAUTHORIZED" },
    });
    expect(state.getDbCalls).toBe(0);
  });

  it("sai cụm xác nhận → VALIDATION, dữ liệu giữ nguyên", async () => {
    const before = await totalBusinessRows();
    expect(before).toBeGreaterThan(50);
    expect(await resetAllData({ confirm: "xóa" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(await totalBusinessRows()).toBe(before);
  });

  it("xóa sạch dữ liệu nghiệp vụ, giữ user đăng nhập, app về màn thiết lập; chạy lại vẫn ổn", async () => {
    expect((await getAppStatus()).onboardingCompleted).toBe(true);

    expect(await resetAllData({ confirm: "xoá hết" })).toEqual({
      ok: true,
      data: { redirectTo: "/chao-mung" },
    });
    for (const table of [...BACKUP_TABLES, ...EXTRA_TABLES]) {
      expect(await count(table), table).toBe(0);
    }
    expect(await count("user")).toBe(1);
    expect((await getAppStatus()).onboardingCompleted).toBe(false);

    // Bấm lại trên sổ đã trống: không lỗi.
    expect((await resetAllData({ confirm: "XÓA HẾT" })).ok).toBe(true);
    const integrity = await t.db.$client.execute("PRAGMA integrity_check");
    expect(integrity.rows[0]?.[0]).toBe("ok");
  });
});
