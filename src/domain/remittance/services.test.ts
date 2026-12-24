import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import { bestService, lossPctOf, serviceStats } from "./services";

const d = (s: string) => s as LocalDate;

describe("D55: so sánh dịch vụ gửi", () => {
  it("hao hụt = phần ₫ mất so với tỷ giá thị trường", () => {
    expect(lossPctOf({ jpy: 100_000, marketRate: 170, receivedVnd: 16_660_000 })).toBeCloseTo(2, 5);
    expect(lossPctOf({ jpy: 100_000, marketRate: 170, receivedVnd: 17_000_000 })).toBe(0);
  });

  it("gộp theo tên (không phân biệt hoa thường), trung bình theo số ¥, sắp ít hao hụt trước", () => {
    const stats = serviceStats([
      {
        service: "Wise",
        date: d("2026-10-01"),
        jpy: 100_000,
        marketRate: 170,
        receivedVnd: 16_830_000,
      },
      {
        service: " wise ",
        date: d("2026-11-01"),
        jpy: 100_000,
        marketRate: 170,
        receivedVnd: 16_830_000,
      },
      {
        service: "Ngân hàng",
        date: d("2026-11-05"),
        jpy: 50_000,
        marketRate: 170,
        receivedVnd: 8_160_000,
      },
      { service: "Bỏ qua", date: d("2026-11-05"), jpy: 50_000, marketRate: 170, receivedVnd: 0 },
    ]);
    expect(stats.map((s) => [s.service, s.count, s.avgLossPct])).toEqual([
      ["wise", 2, 1],
      ["Ngân hàng", 1, 4],
    ]);
    expect(stats[0]!.effectiveRate).toBe(168.3);
    expect(stats[0]!.lossPer100k).toBe(1_000);
    expect(bestService(stats)?.service).toBe("wise");
  });

  it("ưu tiên dịch vụ đã dùng từ 2 lần", () => {
    const stats = serviceStats([
      {
        service: "A",
        date: d("2026-10-01"),
        jpy: 100_000,
        marketRate: 170,
        receivedVnd: 16_950_000,
      },
      {
        service: "B",
        date: d("2026-10-01"),
        jpy: 100_000,
        marketRate: 170,
        receivedVnd: 16_830_000,
      },
      {
        service: "B",
        date: d("2026-11-01"),
        jpy: 100_000,
        marketRate: 170,
        receivedVnd: 16_830_000,
      },
    ]);
    expect(stats[0]!.service).toBe("A");
    expect(bestService(stats)?.service).toBe("B");
  });
});
