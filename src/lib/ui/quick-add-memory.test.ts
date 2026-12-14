import { describe, expect, it } from "vitest";
import {
  chipCategories,
  defaultAccountId,
  rememberQuickAdd,
  type QuickAddMemory,
} from "./quick-add-memory";

describe("quick-add memory", () => {
  it("nhớ tài khoản, đưa danh mục vừa dùng lên đầu, không trùng, tối đa 6", () => {
    let m: QuickAddMemory = {
      accountId: null,
      recent: { expense: ["a", "b", "c", "d", "e", "f"], income: [] },
    };
    m = rememberQuickAdd(m, { accountId: "acc", kind: "expense", categoryIds: ["d", "x"] });
    expect(m.accountId).toBe("acc");
    expect(m.recent.expense).toEqual(["d", "x", "a", "b", "c", "e"]);
    expect(m.recent.income).toEqual([]);
  });

  it("chip: gần đây trước, lấp bằng danh mục còn lại, bỏ id không còn", () => {
    const cats = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
    expect(chipCategories(cats, ["c", "gone", "a"], 3).map((c) => c.id)).toEqual(["c", "a", "b"]);
  });

  it("tài khoản mặc định: lần trước nếu còn, không thì tài khoản đầu", () => {
    const accs = [{ id: "cash" }, { id: "bank" }];
    expect(defaultAccountId(accs, "bank")).toBe("bank");
    expect(defaultAccountId(accs, "archived")).toBe("cash");
    expect(defaultAccountId([], null)).toBe("");
  });
});
