/** D68: lịch nghỉ làm, lưu ở KV `server:work-calendar` (không migration). */
import { workCalendarSchema } from "@/contracts/work-calendar";
import { addDays, type LocalDate } from "@/domain/dates";
import { DEFAULT_WORK_CALENDAR, type WorkCalendar } from "@/domain/work-calendar";
import type { Executor } from "./executor";
import { readServerValue, SERVER_KEYS, writeServerValue } from "./server-kv";

export async function readWorkCalendar(ex: Executor): Promise<WorkCalendar> {
  const parsed = workCalendarSchema.safeParse(
    await readServerValue<unknown>(ex, SERVER_KEYS.workCalendar),
  );
  return parsed.success ? (parsed.data as WorkCalendar) : DEFAULT_WORK_CALENDAR;
}

export async function writeWorkCalendar(
  ex: Executor,
  cal: WorkCalendar,
  today: LocalDate,
): Promise<WorkCalendar> {
  const next: WorkCalendar = {
    ...cal,
    restWeekdays: [...new Set(cal.restWeekdays)].sort((a, b) => a - b),
    // Khoảng đã qua lâu không còn ảnh hưởng kỳ nào đang chạy.
    ranges: cal.ranges.filter((r) => r.end >= addDays(today, -60)),
  };
  await writeServerValue(ex, SERVER_KEYS.workCalendar, next);
  return next;
}
