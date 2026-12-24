import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import { nextMaturity } from "./book-maturity";

const d = (s: string) => s as LocalDate;

describe("D55: kỳ hạn khi tái tục", () => {
  it("tròn tháng thì cộng tháng, không thì cộng số ngày", () => {
    expect(nextMaturity(d("2025-12-20"), d("2026-12-20"))).toBe("2027-12-20");
    expect(nextMaturity(d("2026-06-20"), d("2026-12-20"))).toBe("2027-06-20");
    expect(nextMaturity(d("2026-12-01"), d("2026-12-31"))).toBe("2027-01-30");
  });
});
