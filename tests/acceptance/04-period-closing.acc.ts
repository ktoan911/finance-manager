/**
 * Kịch bản 9 · Chốt kỳ, chuyển dư theo chính sách, chạy lại không trùng, sửa sau chốt sinh cờ
 * (spec §4 "Khi chốt kỳ…", D6).
 */
import { describe, expect, it } from "vitest";
import { closePeriod } from "@/server/actions/budget";
import { updateTransaction } from "@/server/actions/transactions";
import { getBudgetPeriod } from "@/server/queries/budget";
import {
  addExpense,
  CATEGORIES,
  expectOk,
  line,
  onboard,
  setToday,
  withFreshDb,
} from "./support/app";

withFreshDb();

const A = "2026-11-25";
const B = "2026-12-25";

describe("9 · Chốt kỳ", () => {
  it("rollover theo chính sách; remaining ≤ 0 không chuyển; chạy lại không sinh trùng; sửa sau chốt sinh cờ, snapshot giữ nguyên", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    // Ăn ngoài (carry) 30.000: chi 25.000 → dư 5.000 sang Ăn ngoài kỳ B.
    const dining = await addExpense({
      date: "2026-12-01",
      accountId: ids.acc.bank,
      categoryId: ids.cat.dining,
      amount: 25_000,
    });
    // Siêu thị (return_unassigned) 40.000: chi 30.000 → dư 10.000 về "Chưa phân bổ" kỳ B.
    await addExpense({
      date: "2026-12-02",
      accountId: ids.acc.bank,
      categoryId: ids.cat.groceries,
      amount: 30_000,
    });
    // Mua sắm (carry) 20.000: chi 25.000 → âm 5.000, không tự chuyển.
    await addExpense({
      date: "2026-12-03",
      accountId: ids.acc.bank,
      categoryId: ids.cat.shopping,
      amount: 25_000,
    });
    // Tiền nhà 80.000: chi đủ → 0, không chuyển. Tàu điện (carry) 10.000: không chi → dư 10.000.
    await addExpense({
      date: "2026-11-27",
      accountId: ids.acc.bank,
      categoryId: ids.cat.rent,
      amount: 80_000,
    });

    // Chưa hết kỳ thì chưa chốt được.
    const early = await getBudgetPeriod({ anchor: A });
    expect(early.closing.canClose).toBe(false);

    setToday("2026-12-26"); // kỳ A đã kết thúc
    const before = await getBudgetPeriod({ anchor: A });
    expect(before.closing.canClose).toBe(true);
    const rolloverPreview = Object.fromEntries(
      before.closing.rolloverPreview.map((r) => [r.category.name, r.amount]),
    );
    expect(rolloverPreview).toEqual({
      [CATEGORIES.dining]: 5_000,
      [CATEGORIES.groceries]: 10_000,
      [CATEGORIES.train]: 10_000,
    });

    const first = expectOk(await closePeriod({ periodStart: A }), "closePeriod");
    expect(first.dryRun).toBe(false);
    const rolled = Object.fromEntries(first.rollovers.map((r) => [r.categoryId, r.amount]));
    expect(rolled).toEqual({
      [ids.cat.dining]: 5_000,
      [ids.cat.groceries]: 10_000,
      [ids.cat.train]: 10_000,
    });
    expect(first.overspent).toEqual([{ categoryId: ids.cat.shopping, remaining: -5_000 }]);
    const snapDining = first.snapshot.find((s) => s.categoryId === ids.cat.dining);
    // Snapshot là trạng thái SAU khi chốt (đã gồm rollover): adjustedLimit = 30.000 − 5.000 = 25.000,
    // remaining = 25.000 − 25.000 = 0 (D6, phân xử của điều phối, xem w1-acceptance-plan.md).
    expect(snapDining).toMatchObject({
      spent: 25_000,
      rolloverOut: 5_000,
      adjustedLimit: 25_000,
      remaining: 0,
    });

    const b1 = await getBudgetPeriod({ anchor: B });
    expect(line(b1.lines, CATEGORIES.dining)).toMatchObject({
      base: 30_000,
      rolloverIn: 5_000,
      adjustedLimit: 35_000,
    });
    expect(line(b1.lines, CATEGORIES.train)).toMatchObject({
      rolloverIn: 10_000,
      adjustedLimit: 20_000,
    });
    expect(line(b1.lines, CATEGORIES.groceries).rolloverIn).toBe(0);
    expect(line(b1.lines, CATEGORIES.shopping).rolloverIn).toBe(0);
    expect(b1.unassigned.rolloverIn).toBe(10_000);

    // Chạy lại: replayed, không sinh rollover trùng.
    const again = await closePeriod({ periodStart: A });
    expect(again.ok && again.replayed).toBe(true);
    const b2 = await getBudgetPeriod({ anchor: B });
    expect(line(b2.lines, CATEGORIES.dining).rolloverIn).toBe(5_000);
    expect(b2.unassigned.rolloverIn).toBe(10_000);
    expect(b2.movements.filter((m) => m.kind === "rollover")).toHaveLength(3);

    // Sửa giao dịch cũ thuộc kỳ đã chốt: ok + cảnh báo, sinh cờ xem lại, không tự sửa snapshot/rollover.
    const edited = await updateTransaction({
      moneyEpoch: 0,
      id: dining.id,
      type: "expense",
      date: "2026-12-01",
      accountId: ids.acc.bank,
      amount: 27_000,
      splits: [{ categoryId: ids.cat.dining, amount: 27_000 }],
    });
    expectOk(edited, "updateTransaction (kỳ đã chốt)");
    expect(edited.ok && edited.warnings?.some((w) => w.code === "CLOSED_PERIOD_FLAGGED")).toBe(
      true,
    );

    const a = await getBudgetPeriod({ anchor: A });
    expect(a.closing.status).toBe("closed");
    expect(a.reviewFlags.filter((f) => f.resolvedAt === null).length).toBeGreaterThanOrEqual(1);
    const replay = expectOk(await closePeriod({ periodStart: A }), "closePeriod (sau khi sửa)");
    expect(replay.snapshot.find((s) => s.categoryId === ids.cat.dining)).toMatchObject({
      spent: 25_000,
      rolloverOut: 5_000,
      remaining: 0,
    });
    const b3 = await getBudgetPeriod({ anchor: B });
    expect(line(b3.lines, CATEGORIES.dining).rolloverIn).toBe(5_000);
  });
});
