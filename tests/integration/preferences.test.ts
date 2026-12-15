/**
 * D34: tùy chọn giao diện lưu trên Turso (thay localStorage): cổng chủ sở hữu, ghi/đọc/xóa, chặn
 * khóa lạ, giá trị quá lớn, không nằm trong sao lưu, đặt lại dữ liệu chỉ xóa lịch sử chat + thêm nhanh.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db, authorized: true }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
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

import { setPreference } from "@/server/actions/preferences";
import { resetAllData } from "@/server/actions/reset";
import { getPreferences } from "@/server/queries/preferences";
import { exportBackupData } from "@/server/repo/backup";

let t: TestDb;
beforeEach(async () => {
  t = await createTestDb();
  state.db = t.db;
  state.authorized = true;
});
afterEach(() => t?.cleanup());

describe("D34: tùy chọn giao diện trên Turso", () => {
  it("cổng chủ sở hữu", async () => {
    state.authorized = false;
    expect(await setPreference({ key: "dismissed", value: ["a"] })).toMatchObject({
      ok: false,
      error: { code: "UNAUTHORIZED" },
    });
    await expect(getPreferences()).rejects.toThrow(/NEXT_REDIRECT/);
  });

  it("ghi, đọc lại, ghi đè và xóa", async () => {
    expect(await getPreferences()).toEqual({});
    expect(
      await setPreference({ key: "approx-vnd", value: { enabled: true, num: 170, den: 1 } }),
    ).toMatchObject({ ok: true });
    await setPreference({ key: "dismissed", value: ["partial-2026-12"] });
    await setPreference({ key: "dismissed", value: ["partial-2026-12", "x"] });
    expect(await getPreferences()).toEqual({
      "approx-vnd": { enabled: true, num: 170, den: 1 },
      dismissed: ["partial-2026-12", "x"],
    });
    await setPreference({ key: "approx-vnd", value: null });
    expect(await getPreferences()).toEqual({ dismissed: ["partial-2026-12", "x"] });
  });

  it("chặn khóa lạ và giá trị quá lớn", async () => {
    expect(await setPreference({ key: "khac" as never, value: 1 })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(
      await setPreference({ key: "assistant-chat", value: "x".repeat(400_001) }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });

  it("không nằm trong sao lưu", async () => {
    await setPreference({ key: "dismissed", value: ["a"] });
    const data = await exportBackupData(t.db);
    expect(Object.keys(data)).not.toContain("app_preferences");
  });

  it("đặt lại dữ liệu xóa lịch sử chat và thêm nhanh, giữ tùy chọn hiển thị", async () => {
    await setPreference({ key: "assistant-chat", value: [{ id: "1", role: "user", text: "hi" }] });
    await setPreference({ key: "quick-add", value: { accountId: "a1", recent: {} } });
    await setPreference({ key: "dismissed", value: ["a"] });
    const res = await resetAllData({ confirm: "XÓA HẾT" });
    expect(res.ok).toBe(true);
    expect(await getPreferences()).toEqual({ dismissed: ["a"] });
  });
});
