import { describe, expect, it } from "vitest";
import { axisMoney, moneyErrorText, readMoney } from "./money";

describe("money UI helpers (D18)", () => {
  it("đọc theo đơn vị", () => {
    expect(readMoney("36.000 ₫", "VND")).toBe(36000);
    expect(readMoney("36.000đ", "VND")).toBe(36000);
    expect(readMoney("¥36.000", "JPY")).toBe(36000);
    expect(readMoney("¥36.000", "VND")).toBeNull();
  });
  it("lỗi theo đơn vị", () => {
    expect(moneyErrorText("", "VND")).toBe("Nhập số tiền.");
    expect(moneyErrorText("0", "VND")).toBe("Nhập số nguyên đồng lớn hơn 0.");
    expect(moneyErrorText("¥500", "VND")).toBe("Sổ đang dùng VND. Nhập số tiền theo đơn vị này.");
    expect(moneyErrorText("36,5", "JPY")).toBe("Nhập số tiền nguyên theo JPY.");
  });
  it("trục rút gọn", () => {
    expect(axisMoney(36000, true, "VND")).toBe("36 nghìn ₫");
    expect(axisMoney(1_200_000, true, "VND")).toBe("1,2 triệu ₫");
    expect(axisMoney(1_200_000, true, "JPY")).toBe("¥1,2 triệu");
    expect(axisMoney(36000, false, "VND")).toBe("36.000 ₫");
  });
});
