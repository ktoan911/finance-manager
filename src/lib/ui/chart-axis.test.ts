import { describe, expect, it } from "vitest";
import { estimateTextWidth, moneyTicks, niceStep, pickDateTicks } from "./chart-axis";

describe("niceStep", () => {
  it("làm tròn lên bước 1/2/2,5/5 × 10ⁿ", () => {
    expect(niceStep(180_000)).toBe(200_000);
    expect(niceStep(250_000)).toBe(250_000);
    expect(niceStep(260_000)).toBe(500_000);
    expect(niceStep(7)).toBe(10);
    expect(niceStep(0)).toBe(1);
  });
});

describe("moneyTicks", () => {
  it("gồm 0 và bao trọn giá trị lớn nhất", () => {
    const t = moneyTicks([645_616, 920_000, 820_000], 5);
    expect(t[0]).toBe(0);
    expect(t.at(-1)!).toBeGreaterThanOrEqual(920_000);
    expect(t.length).toBeLessThanOrEqual(6);
    expect(t).toEqual([0, 250_000, 500_000, 750_000, 1_000_000]);
  });
  it("cho phép số âm", () => {
    const t = moneyTicks([-30_000, 120_000], 4);
    expect(t[0]).toBeLessThan(0);
    expect(t).toContain(0);
    expect(t.at(-1)!).toBeGreaterThanOrEqual(120_000);
  });
  it("dữ liệu rỗng hoặc phẳng vẫn có trục", () => {
    expect(moneyTicks([], 4)).toEqual([0, 1]);
    expect(moneyTicks([0, 0], 4)).toEqual([0, 1]);
  });
  it("ổn định: cùng dữ liệu cùng kết quả", () => {
    expect(moneyTicks([5, 900], 5)).toEqual(moneyTicks([900, 5], 5));
  });
});

describe("pickDateTicks", () => {
  const days = Array.from({ length: 44 }, (_, i) => i);
  const label = (i: number) => (i === 43 ? "07/01/2027" : "25/11");

  it("tick đầu neo trái, tick cuối neo phải, không cắt mép", () => {
    const t = pickDateTicks(days, 620, label);
    expect(t[0]).toMatchObject({ index: 0, anchor: "start" });
    expect(t.at(-1)).toMatchObject({ index: 43, anchor: "end" });
  });

  it("nhãn không chạm nhau ở bề rộng mobile và desktop", () => {
    for (const width of [240, 260, 620, 1000]) {
      const t = pickDateTicks(days, width, label);
      const x = (i: number) => (width * i) / 43;
      const spans = t.map((k): [number, number] => {
        const w = estimateTextWidth(k.label);
        const c = x(k.index);
        return k.anchor === "start"
          ? [c, c + w]
          : k.anchor === "end"
            ? [c - w, c]
            : [c - w / 2, c + w / 2];
      });
      for (let i = 1; i < spans.length; i++) {
        expect(spans[i - 1]![1] + 14).toBeLessThanOrEqual(spans[i]![0]);
      }
      expect(t.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("desktop có nhiều tick hơn mobile", () => {
    expect(pickDateTicks(days, 1000, label).length).toBeGreaterThan(
      pickDateTicks(days, 250, label).length,
    );
  });

  it("một điểm hoặc rỗng", () => {
    expect(pickDateTicks([1], 300, () => "x")).toHaveLength(1);
    expect(pickDateTicks([], 300, () => "x")).toEqual([]);
  });
});
