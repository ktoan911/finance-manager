import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import { buildReminders } from "./reminders";

const d = (s: string) => s as LocalDate;
const today = d("2026-12-13");

describe("buildReminders (D30)", () => {
  it("rỗng khi không có gì đến hạn", () => {
    expect(buildReminders({ today })).toEqual({ items: [], hidden: 0 });
  });

  it("chọn trả thẻ, hóa đơn trong 7 ngày, bỏ khoản thu và khoản trả thẻ trùng kế hoạch", () => {
    const { items } = buildReminders({
      today,
      cardPayments: [
        {
          card: { id: "c1", name: "Rakuten" },
          statementKey: "2026-11-15",
          dueDate: d("2026-12-15"),
          outstanding: 15_000,
          overdue: false,
          plannedItemId: "p-card",
        },
        {
          card: { id: "c2", name: "Đã trả" },
          statementKey: "2026-11-15",
          dueDate: d("2026-12-14"),
          outstanding: 0,
          overdue: false,
          plannedItemId: null,
        },
      ],
      plannedItems: [
        {
          id: "p-card",
          date: d("2026-12-15"),
          label: "Trả thẻ",
          direction: "out",
          amount: 15_000,
          overdue: false,
        },
        {
          id: "p1",
          date: d("2026-12-18"),
          label: "Tiền điện",
          direction: "out",
          amount: 4_000,
          overdue: false,
        },
        {
          id: "p2",
          date: d("2026-12-30"),
          label: "Xa quá",
          direction: "out",
          amount: 1,
          overdue: false,
        },
        {
          id: "p3",
          date: d("2026-12-14"),
          label: "Lương",
          direction: "in",
          amount: 1,
          overdue: false,
        },
      ],
      virtualOccurrences: [
        {
          occurrenceKey: "r1:2026-12-20",
          label: "Tiền nhà",
          date: d("2026-12-19"),
          direction: "out",
          amount: 60_000,
        },
      ],
    });
    expect(items.map((i) => i.key)).toEqual(["card:c1:2026-11-15", "plan:p1", "occ:r1:2026-12-20"]);
    expect(items[0]).toMatchObject({ label: "Trả thẻ Rakuten", amount: 15_000, overdue: false });
  });

  it("quá hạn lên đầu, giới hạn 4 mục và đếm phần ẩn", () => {
    const { items, hidden } = buildReminders({
      today,
      plannedItems: [1, 2, 3, 4].map((n) => ({
        id: `p${n}`,
        date: d(`2026-12-1${4 + n}`),
        label: `Hóa đơn ${n}`,
        direction: "out" as const,
        amount: n,
        overdue: false,
      })),
      unclosedPeriods: [
        { start: d("2026-10-25"), endExclusive: d("2026-11-25"), label: "25/10–24/11" },
      ],
    });
    expect(items).toHaveLength(4);
    expect(hidden).toBe(1);
    expect(items[0]).toMatchObject({ kind: "close", label: "Chốt kỳ 25/10–24/11", overdue: true });
  });

  it("quỹ quá hạn hoặc sắp hạn còn thiếu; bỏ quỹ đã đạt, lưu trữ, không hạn hoặc còn xa", () => {
    const base = {
      remainingToTarget: 10_000,
      achieved: false,
      overdueShortfall: null,
      archived: false,
    };
    const { items } = buildReminders({
      today,
      goals: [
        { ...base, id: "g1", name: "Du lịch", targetDate: d("2027-01-10") },
        { ...base, id: "g2", name: "Trễ", targetDate: d("2026-12-01"), overdueShortfall: 5_000 },
        { ...base, id: "g3", name: "Xa", targetDate: d("2027-06-01") },
        { ...base, id: "g4", name: "Đạt", targetDate: d("2026-12-20"), achieved: true },
        { ...base, id: "g5", name: "Không hạn", targetDate: null },
      ],
    });
    expect(items.map((i) => [i.label, i.amount, i.overdue])).toEqual([
      ["Quỹ Trễ", 5_000, true],
      ["Quỹ Du lịch", 10_000, false],
    ]);
  });

  it("vay & nợ đến hạn (dữ liệu từ worker loans) dùng đường dẫn được truyền vào", () => {
    const { items } = buildReminders({
      today,
      loansHref: "/vay-no",
      loans: [
        {
          loanId: "l1",
          direction: "borrowed",
          label: "Vay mua xe",
          counterpartyName: "Anh Nam",
          date: d("2026-12-16"),
          amount: 20_000,
          overdue: false,
        },
        {
          loanId: "l2",
          direction: "lent",
          label: "Cho vay",
          counterpartyName: "Lan",
          date: d("2027-02-01"),
          amount: 1,
          overdue: false,
        },
      ],
    });
    expect(items).toEqual([
      expect.objectContaining({ label: "Trả nợ Anh Nam", href: "/vay-no", amount: 20_000 }),
    ]);
  });
});
