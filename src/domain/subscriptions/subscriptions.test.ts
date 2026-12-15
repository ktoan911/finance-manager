import { describe, expect, it } from "vitest";
import { asLocalDate as d, type LocalDate } from "@/domain/dates";
import { detectSubscriptions, renewingSoon, subscriptionKey, type SubscriptionTxn } from "./index";

const tx = (date: string, amount: number, merchant: string | null, note: string | null = null) =>
  ({
    date: d(date),
    amount,
    merchant,
    note,
    category: "Giải trí",
    account: "Thẻ",
  }) satisfies SubscriptionTxn;

const TODAY: LocalDate = d("2026-12-15");

describe("D38: phát hiện サブスク", () => {
  it("chuẩn hóa tên", () => {
    expect(subscriptionKey("Amazon Prime 12月")).toBe("amazon prime 月");
    expect(subscriptionKey("NETFLIX.COM")).toBe("netflix com");
    expect(subscriptionKey("  Ｎｅｔｆｌｉｘ ")).toBe("netflix");
  });

  it("tháng: ≥ 3 lần, đều, số tiền ổn định; lần tới = cùng ngày tháng sau", () => {
    const subs = detectSubscriptions(
      [
        tx("2026-09-10", 1_490, "Netflix"),
        tx("2026-10-10", 1_490, "Netflix"),
        tx("2026-11-10", 1_490, "NETFLIX"),
        tx("2026-12-10", 1_590, "Netflix"),
        tx("2026-12-01", 3_000, "Siêu thị"),
      ],
      TODAY,
    );
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({
      key: "netflix",
      name: "Netflix",
      cadence: "monthly",
      amount: 1_590,
      yearlyCost: 19_080,
      monthlyCost: 1_590,
      count: 4,
      lastDate: "2026-12-10",
      nextDate: "2027-01-10",
      active: true,
    });
  });

  it("bỏ nhóm số tiền thất thường hoặc khoảng cách lộn xộn", () => {
    const shop = ["2026-09-01", "2026-10-02", "2026-11-01", "2026-12-01"].map((x, i) =>
      tx(x, [800, 4_000, 1_500, 9_000][i]!, "Lawson"),
    );
    const irregular = ["2026-08-01", "2026-08-05", "2026-10-20", "2026-11-01"].map((x) =>
      tx(x, 500, "Gym"),
    );
    expect(detectSubscriptions([...shop, ...irregular], TODAY)).toEqual([]);
  });

  it("năm: 2 lần cách ~1 năm; tuần: ≥ 4 lần; đã dừng thì không còn active", () => {
    const subs = detectSubscriptions(
      [
        tx("2025-12-20", 5_900, null, "Amazon Prime"),
        tx("2026-12-20", 5_900, null, "Amazon Prime"),
        ...["2026-11-17", "2026-11-24", "2026-12-01", "2026-12-08", "2026-12-15"].map((x) =>
          tx(x, 300, "Báo tuần"),
        ),
        ...["2026-03-05", "2026-04-05", "2026-05-05", "2026-06-05"].map((x) =>
          tx(x, 980, "Spotify"),
        ),
      ],
      TODAY,
    );
    const by = Object.fromEntries(subs.map((s) => [s.name, s]));
    expect(by["Amazon Prime"]).toMatchObject({ cadence: "yearly", yearlyCost: 5_900 });
    expect(by["Báo tuần"]).toMatchObject({
      cadence: "weekly",
      nextDate: "2026-12-22",
      active: true,
    });
    expect(by["Spotify"]).toMatchObject({ cadence: "monthly", active: false });
    expect(subs[subs.length - 1]!.name).toBe("Spotify");
  });

  it("sắp gia hạn trong N ngày", () => {
    const subs = detectSubscriptions(
      ["2026-09-17", "2026-10-17", "2026-11-17"].map((x) => tx(x, 1_000, "iCloud")),
      TODAY,
    );
    expect(renewingSoon(subs, TODAY, 3).map((s) => s.nextDate)).toEqual(["2026-12-17"]);
    expect(renewingSoon(subs, TODAY, 1)).toEqual([]);
  });
});
