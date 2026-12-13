import { describe, expect, it } from "vitest";
import type { BalancePointVM } from "@/contracts";
import type { Yen } from "@/domain/money";
import { buildBalanceRows, earliestLowest } from "./balance-series";

const y = (n: number) => n as Yen;
const pt = (
  date: string,
  balance: number,
  kind: "actual" | "forecast",
  events: BalancePointVM["events"] = [],
): BalancePointVM => ({
  date: date as BalancePointVM["date"],
  balance: y(balance),
  kind,
  inflow: y(0),
  outflow: y(0),
  events,
});

describe("buildBalanceRows", () => {
  it("nối thực tế và dự báo ở hôm nay, đánh dấu mốc", () => {
    const rows = buildBalanceRows(
      [
        pt("2026-12-12", 100000, "actual"),
        pt("2026-12-13", 90000, "actual"),
        pt("2026-12-13", 88000, "forecast"),
        pt("2026-12-20", 30000, "forecast", [
          { label: "Tiền nhà", amount: y(-60000), plannedItemId: "p1", overdue: false },
        ]),
        pt("2026-12-25", 30000, "forecast"),
      ],
      { today: "2026-12-13", nextPayday: "2026-12-25", lowestDate: "2026-12-20" },
    );
    expect(rows.map((r) => r.date)).toEqual([
      "2026-12-12",
      "2026-12-13",
      "2026-12-20",
      "2026-12-25",
    ]);
    const today = rows[1]!;
    expect(today.actual).toBe(90000);
    expect(today.forecast).toBe(88000);
    expect(today.isToday).toBe(true);
    expect(rows[2]!.hasDue).toBe(true);
    expect(rows[2]!.isLowest).toBe(true);
    expect(rows[3]!.isPayday).toBe(true);
    expect(rows[0]!.forecast).toBeNull();
  });

  it("chọn ngày thấp nhất sớm nhất khi trùng", () => {
    const rows = buildBalanceRows(
      [
        pt("2026-12-14", 5, "forecast"),
        pt("2026-12-15", 5, "forecast"),
        pt("2026-12-16", 9, "forecast"),
      ],
      { today: "2026-12-13", nextPayday: "2026-12-25", lowestDate: null },
    );
    expect(earliestLowest(rows)?.date).toBe("2026-12-14");
  });
});
