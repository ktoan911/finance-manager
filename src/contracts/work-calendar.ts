/** D68: lịch nghỉ làm (Cài đặt → Lịch nghỉ làm). Query `getWorkCalendar`, action `updateWorkCalendar`. */
import { z } from "zod";
import { diffDays, type LocalDate } from "@/domain/dates";
import type { WorkCalendarRange } from "@/domain/work-calendar";
import { localDateSchema } from "./primitives";

export const WORK_CALENDAR_MAX_RANGES = 60;
export const OFF_RATIOS = [1, 1.5, 2, 2.5, 3] as const;

export const workCalendarSchema = z.object({
  restWeekdays: z.array(z.number().int().min(1).max(7)).max(7),
  holidays: z.boolean(),
  offRatio: z.number().min(1).max(5),
  ranges: z
    .array(
      z
        .object({ start: localDateSchema, end: localDateSchema, kind: z.enum(["work", "off"]) })
        .refine((r) => r.end >= r.start, {
          path: ["end"],
          message: "Ngày cuối phải từ ngày đầu trở đi",
        })
        .refine((r) => diffDays(r.start as LocalDate, r.end as LocalDate) <= 366, {
          path: ["end"],
          message: "Mỗi khoảng tối đa một năm",
        }),
    )
    .max(WORK_CALENDAR_MAX_RANGES),
});
export type UpdateWorkCalendarInput = z.input<typeof workCalendarSchema>;

/** D69: ảnh lịch nghỉ để AI đọc (không lưu ảnh). */
export const readWorkCalendarSheetInputSchema = z.object({
  image: z
    .string()
    .max(6_000_000, "Ảnh quá lớn")
    .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/, "Ảnh không hợp lệ"),
});
export type ReadWorkCalendarSheetInput = z.input<typeof readWorkCalendarSheetInputSchema>;

/** Kết quả đọc ảnh, để người dùng xem lại trước khi lưu. */
export interface WorkCalendarSheetVM {
  year: number;
  months: number[];
  /** Tổng ngày nghỉ đọc được. */
  offDays: number;
  /** Mọi tháng có số in trên lịch và đều khớp. */
  checked: boolean;
  mismatches: { month: number; read: number; printed: number }[];
  /** Khoảng khác lịch hằng tuần + ngày lễ đang đặt. */
  ranges: WorkCalendarRange[];
}
