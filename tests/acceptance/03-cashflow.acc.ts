/**
 * Kịch bản 7–8: "Còn tiêu được đến kỳ lương" và dự báo số dư cuối ngày (spec §4 "Dòng tiền", D7).
 * Hôm nay 13/12/2026, ngày lương 25 → ngày lương kế 25/12 (bị loại, nửa mở).
 * Số dư thanh khoản ban đầu 320.000 (tiền mặt 20.000 + ngân hàng 300.000 + PASMO 0; thẻ không tính).
 */
import { describe, expect, it } from "vitest";
import { cancelPlannedItem, matchPlannedItem } from "@/server/actions/planned";
import { updateSettings } from "@/server/actions/settings";
import { getCashflow } from "@/server/queries/cashflow";
import { getOverview } from "@/server/queries/overview";
import {
  addExpense,
  addPlanned,
  expectOk,
  onboard,
  setToday,
  withFreshDb,
  type Ids,
} from "./support/app";

withFreshDb();

async function arrangePlan(ids: Ids) {
  expectOk(
    await updateSettings({ moneyEpoch: 0, reserveAmount: 30_000 }),
    "updateSettings(reserve)",
  );
  const bank = ids.acc.bank;
  const salary = await addPlanned({
    date: "2026-12-20",
    direction: "in",
    amount: 50_000,
    accountId: bank,
    label: "Thưởng đã xác nhận",
    confirmed: true,
  });
  const unconfirmed = await addPlanned({
    date: "2026-12-21",
    direction: "in",
    amount: 9_999,
    accountId: bank,
    label: "Tiền chưa chắc về",
  });
  const rent = await addPlanned({
    date: "2026-12-15",
    direction: "out",
    amount: 80_000,
    accountId: bank,
    label: "Tiền nhà",
  });
  const onPayday = await addPlanned({
    date: "2026-12-25",
    direction: "out",
    amount: 70_000,
    accountId: bank,
    label: "Khoản đúng ngày lương",
  });
  const overdue = await addPlanned({
    date: "2026-12-10",
    direction: "out",
    amount: 5_000,
    accountId: bank,
    label: "Phí quá hạn",
  });
  const matched = await addPlanned({
    date: "2026-12-18",
    direction: "out",
    amount: 12_000,
    accountId: bank,
    label: "Điện (đã trả)",
  });
  const cancelled = await addPlanned({
    date: "2026-12-16",
    direction: "out",
    amount: 7_000,
    accountId: bank,
    label: "Đã hủy",
  });

  // Khoản điện đã trả sớm bằng giao dịch thật rồi khớp kế hoạch → kế hoạch bị loại khỏi dự báo.
  const paid = await addExpense({
    date: "2026-12-12",
    accountId: bank,
    categoryId: ids.cat.rent,
    amount: 12_000,
  });
  expectOk(
    await matchPlannedItem({ moneyEpoch: 0, plannedItemId: matched.id, transactionId: paid.id }),
    "matchPlannedItem",
  );
  expectOk(await cancelPlannedItem({ id: cancelled.id }), "cancelPlannedItem");
  return { salary, unconfirmed, rent, onPayday, overdue, matched, cancelled };
}

describe("7 · availableUntilPayday", () => {
  it("= thanh khoản + thu confirmed − chi planned trong [hôm nay, ngày lương kế) − dự phòng", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const p = await arrangePlan(ids);
    const cf = await getCashflow();

    expect(cf.today).toBe("2026-12-13");
    expect(cf.nextPayday).toBe("2026-12-25");
    expect(cf.currentBalance).toBe(308_000); // 320.000 − 12.000 đã trả
    // 308.000 + 50.000 − 80.000 − 5.000 (quá hạn vẫn tính) − 30.000 dự phòng
    expect(cf.availableUntilPayday).toBe(243_000);
    expect(cf.shortfall).toBeNull();

    // Dòng cấu thành cộng lại đúng con số, và có đủ các khoản (D7: luôn cho bấm xem).
    expect(cf.components.reduce((s, c) => s + c.amount, 0)).toBe(cf.availableUntilPayday);
    const byPlan = (id: string) => cf.components.find((c) => c.plannedItemId === id);
    expect(byPlan(p.salary.id)?.amount).toBe(50_000);
    expect(byPlan(p.rent.id)?.amount).toBe(-80_000);
    expect(byPlan(p.overdue.id)).toMatchObject({ amount: -5_000, overdue: true });
    for (const excluded of [p.unconfirmed, p.onPayday, p.matched, p.cancelled]) {
      expect(byPlan(excluded.id), excluded.label).toBeUndefined();
    }
    expect(cf.components.find((c) => c.kind === "current_balance")?.amount).toBe(308_000);
    expect(cf.components.find((c) => c.kind === "reserve")?.amount).toBe(-30_000);

    // Tổng quan dùng cùng con số.
    const ov = await getOverview();
    expect(ov.headline.availableUntilPayday).toBe(243_000);
    expect(ov.headline.currentBalance).toBe(308_000);
  });

  it("âm → shortfall kèm ngày và khoản gây ra", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    await arrangePlan(ids);
    const big = await addPlanned({
      date: "2026-12-20",
      direction: "out",
      amount: 400_000,
      accountId: ids.acc.bank,
      label: "Đặt cọc nhà",
    });
    const cf = await getCashflow();
    expect(cf.availableUntilPayday).toBe(243_000 - 400_000);
    expect(cf.shortfall).not.toBeNull();
    expect(cf.shortfall!.amount).toBe(157_000);
    expect(cf.shortfall!.date >= "2026-12-13" && cf.shortfall!.date < "2026-12-25").toBe(true);
    expect(cf.shortfall!.causes.some((c) => c.plannedItemId === big.id)).toBe(true);
    expect((await getOverview()).shortfall?.amount).toBe(157_000);
  });
});

describe("8 · Dự báo số dư cuối ngày", () => {
  it("nhiều dòng cùng ngày: điểm của ngày là số dư sau khi áp dụng hết; điểm thấp nhất đúng ngày", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const bank = ids.acc.bank;
    // 17/12: chi 300.000 và thu 100.000 cùng ngày → cuối ngày 120.000 (không phải 20.000 giữa ngày).
    await addPlanned({
      date: "2026-12-17",
      direction: "out",
      amount: 300_000,
      accountId: bank,
      label: "Học phí",
    });
    await addPlanned({
      date: "2026-12-17",
      direction: "in",
      amount: 100_000,
      accountId: bank,
      label: "Hoàn cọc",
      confirmed: true,
    });
    await addPlanned({
      date: "2026-12-20",
      direction: "out",
      amount: 110_000,
      accountId: bank,
      label: "Sửa xe",
    });
    await addPlanned({
      date: "2026-12-22",
      direction: "in",
      amount: 200_000,
      accountId: bank,
      label: "Bán đồ cũ",
      confirmed: true,
    });

    const cf = await getCashflow();
    const forecast = (d: string) => cf.series.find((p) => p.kind === "forecast" && p.date === d);
    expect(forecast("2026-12-16")?.balance).toBe(320_000);
    expect(forecast("2026-12-17")).toMatchObject({
      balance: 120_000,
      inflow: 100_000,
      outflow: 300_000,
    });
    expect(forecast("2026-12-20")?.balance).toBe(10_000);
    expect(forecast("2026-12-22")?.balance).toBe(210_000);
    // Không có điểm nào ghi số dư giữa ngày (20.000).
    expect(cf.series.some((p) => p.balance === 20_000)).toBe(false);
    expect(cf.lowestPoint).toEqual({ date: "2026-12-20", balance: 10_000 });
    expect(cf.milestones.some((m) => m.kind === "lowest" && m.date === "2026-12-20")).toBe(true);
    expect(cf.milestones.some((m) => m.kind === "payday" && m.date === "2026-12-25")).toBe(true);
    expect(cf.projectedBalanceBeforePayday).toBe(210_000);
    expect((await getOverview()).headline.lowestProjected).toEqual({
      date: "2026-12-20",
      balance: 10_000,
    });
  });
});
