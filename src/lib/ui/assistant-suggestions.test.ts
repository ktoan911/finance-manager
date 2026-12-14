import { describe, expect, it } from "vitest";
import { formatMoney } from "@/domain/money";
import { assistantContextFor } from "./assistant-suggestions";

const jpy = (n: number) => formatMoney(n, "JPY");
const vnd = (n: number) => formatMoney(n, "VND");

describe("assistantContextFor", () => {
  it("gợi ý theo trang, kể cả trang con", () => {
    expect(assistantContextFor("/ngan-sach", jpy, "JPY").page).toBe("Ngân sách");
    expect(assistantContextFor("/ngan-sach/kakeibo", jpy, "JPY").page).toBe("Ngân sách");
    expect(assistantContextFor("/quy-muc-tieu/abc", jpy, "JPY").suggestions[0]).toMatch(/kịp hạn/);
    expect(assistantContextFor("/tong-quan", jpy, "JPY").page).toBe("Tổng quan");
    expect(assistantContextFor("/", jpy, "JPY").page).toBe("Trang chủ");
    expect(assistantContextFor("/cai-dat", jpy, "JPY").page).toBe("Trang chủ");
  });
  it("không nhầm tiền tố (/ngan-sachx không phải Ngân sách)", () => {
    expect(assistantContextFor("/ngan-sachx", jpy, "JPY").page).toBe("Trang chủ");
  });
  it("số ví dụ theo đơn vị sổ", () => {
    expect(assistantContextFor("/", jpy, "JPY").suggestions.join(" ")).toContain(jpy(50_000));
    expect(assistantContextFor("/", vnd, "VND").suggestions.join(" ")).toContain(vnd(5_000_000));
  });
});
