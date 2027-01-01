/** D69: đọc ảnh lịch nghỉ — model giả lập, kiểm tra action và cách báo lỗi. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const chat = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn() }));
vi.mock("@/server/auth/require-owner", () => ({
  requireOwnerForAction: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/server/repo/work-calendar", async () => {
  const { DEFAULT_WORK_CALENDAR } = await import("@/domain/work-calendar");
  return { readWorkCalendar: vi.fn(async () => DEFAULT_WORK_CALENDAR), writeWorkCalendar: vi.fn() };
});
vi.mock("@/server/ai/provider", async (original) => ({
  ...(await original<object>()),
  resolveAiProvider: vi.fn(() => ({})),
  createProviderChat: vi.fn(() => chat),
}));

import { readWorkCalendarSheet } from "@/server/actions/work-calendar";
import { writeWorkCalendar } from "@/server/repo/work-calendar";

const IMAGE = "data:image/png;base64,AAAA";
beforeEach(() => chat.mockReset());

describe("D69: readWorkCalendarSheet", () => {
  it("trả các khoảng khác mặc định và tháng lệch số, không tự lưu", async () => {
    chat.mockResolvedValue({
      content: JSON.stringify({
        year: 2027,
        months: [
          { month: 1, off: [1, 2, 3, 4, 5, 9, 10, 11, 16, 17, 23, 24, 30, 31], printedOff: 14 },
        ],
      }),
    });
    expect(await readWorkCalendarSheet({ image: IMAGE })).toMatchObject({
      ok: true,
      data: {
        year: 2027,
        offDays: 14,
        checked: true,
        mismatches: [],
        ranges: [{ start: "2027-01-04", end: "2027-01-05", kind: "off" }],
      },
    });
    expect(writeWorkCalendar).not.toHaveBeenCalled();
  });

  it("ảnh sai kiểu, model trả chữ, hoặc lệch quá nhiều thì báo lỗi", async () => {
    expect((await readWorkCalendarSheet({ image: "http://x/y.png" })).ok).toBe(false);
    expect(chat).not.toHaveBeenCalled();
    chat.mockResolvedValue({ content: "Tôi không thấy lịch." });
    expect((await readWorkCalendarSheet({ image: IMAGE })).ok).toBe(false);
    chat.mockResolvedValue({
      content: JSON.stringify({
        year: 2027,
        months: Array.from({ length: 12 }, (_, i) => ({
          month: i + 1,
          off: [2, 4, 6, 8, 10, 12, 14],
          printedOff: null,
        })),
      }),
    });
    expect((await readWorkCalendarSheet({ image: IMAGE })).ok).toBe(false);
  });
});
