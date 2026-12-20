/** D51: số liệu tự động (C1, C4, E2, E3, E1) trên DB thật. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { addDays, type LocalDate } from "@/domain/dates";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { buildAutomationVM, writeAutomationSettings } from "@/server/repo/automation";
import { createPlannedItem } from "@/server/repo/planned";
import { withWriteTransaction } from "@/server/repo/executor";
import { buildMorningDigest } from "@/server/digest";
import { createTestDb, type TestDb } from "../support/test-db";

const TODAY = "2026-12-15" as LocalDate;
let t: TestDb;

beforeEach(async () => {
  t = await createTestDb();
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

describe("D51 buildAutomationVM", () => {
  it("mặc định bật hết; đối soát nhanh tới hạn khi chưa từng làm; không có thẻ tín dụng", async () => {
    const vm = await buildAutomationVM(t.db, TODAY);
    expect(Object.values(vm.enabled).every(Boolean)).toBe(true);
    expect(vm.quickCheck?.due).toBe(true);
    const ids = vm.quickCheck!.accounts.map((a) => a.id);
    expect(ids).toContain(FX.accounts.bank);
    expect(ids).not.toContain(FX.accounts.card);
  });

  it("C1: khoản lớn sắp trừ ở ngân hàng ⇒ cảnh báo đúng tài khoản, ngày; tắt thì không còn", async () => {
    const date = addDays(TODAY, 1);
    await withWriteTransaction(t.db, (tx) =>
      createPlannedItem(tx, {
        date,
        direction: "out",
        amount: 50_000_000,
        accountId: FX.accounts.bank,
        label: "Đặt cọc nhà",
      }),
    );
    const vm = await buildAutomationVM(t.db, TODAY);
    const w = vm.debitWarnings.find((x) => x.accountId === FX.accounts.bank);
    expect(w).toMatchObject({ date, dueLabel: "Đặt cọc nhà", dueAmount: 50_000_000 });
    expect(w!.shortBy).toBeGreaterThan(0);
    expect(vm.dueSoon.some((d) => d.label === "Đặt cọc nhà" && d.date === date)).toBe(true);

    await withWriteTransaction(t.db, (tx) =>
      writeAutomationSettings(tx, { enabled: { debitWarnings: false }, quickCheckLast: TODAY }),
    );
    const off = await buildAutomationVM(t.db, TODAY);
    expect(off.debitWarnings).toEqual([]);
    expect(off.enabled.debitWarnings).toBe(false);
    expect(off.quickCheck?.due).toBe(false);
  });

  it("E3: khoản phí nhỏ trong tháng được cộng", async () => {
    await t.db.insert(s.transactions).values({
      id: "tx_fee_1",
      type: "expense",
      date: TODAY,
      amount: 110,
      accountId: FX.accounts.bank,
      merchant: "ATM手数料",
    });
    await t.db.insert(s.transactionSplits).values({
      transactionId: "tx_fee_1",
      categoryId: FX.categories.groceries,
      amount: 110,
    });
    const vm = await buildAutomationVM(t.db, TODAY);
    expect(vm.fees).toMatchObject({ month: "2026-12" });
    expect(vm.fees!.count).toBeGreaterThanOrEqual(1);
    expect(vm.fees!.total).toBeGreaterThanOrEqual(110);
  });

  it("E1: bản tin sáng có số tiêu được hôm nay; tắt thì không gửi", async () => {
    const msg = await buildMorningDigest(t.db, TODAY);
    expect(msg?.title).toBe("Sổ Tiền · sáng 15/12");
    expect(msg?.body).toMatch(/Hôm nay tiêu được|Ngân sách chi hằng ngày/);
    await withWriteTransaction(t.db, (tx) =>
      writeAutomationSettings(tx, { enabled: { morningBrief: false } }),
    );
    expect(await buildMorningDigest(t.db, TODAY)).toBeNull();
  });
});
