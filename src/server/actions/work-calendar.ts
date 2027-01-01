"use server";
import { ok, type Result } from "@/contracts";
import {
  readWorkCalendarSheetInputSchema,
  workCalendarSchema,
  type ReadWorkCalendarSheetInput,
  type UpdateWorkCalendarInput,
  type WorkCalendarSheetVM,
} from "@/contracts/work-calendar";
import { getDb } from "@/db/client";
import type { WorkCalendar } from "@/domain/work-calendar";
import { DomainError } from "@/domain/errors";
import { sheetMismatches, sheetRanges } from "@/domain/work-calendar/from-sheet";
import { readWorkCalendarImage } from "@/server/ai/work-calendar";
import { revalidateFinancialPages } from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo";
import { readWorkCalendar, writeWorkCalendar } from "@/server/repo/work-calendar";

/** D68: lưu lịch nghỉ làm; mức tiêu hằng ngày tính lại ngay. */
export async function updateWorkCalendar(
  input: UpdateWorkCalendarInput,
): Promise<Result<WorkCalendar>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(workCalendarSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const next = await withWriteTransaction(await getDb(), (tx) =>
      writeWorkCalendar(tx, parsed.data as WorkCalendar, getToday()),
    );
    revalidateFinancialPages();
    return ok(next);
  } catch (error) {
    return toErr(error);
  }
}

/** Lệch nhiều hơn chừng này khoảng thì gần như chắc là đọc sai cột, không đưa ra để lưu. */
const MAX_SHEET_RANGES = 30;

/** D69: đọc ảnh lịch nghỉ bằng AI; KHÔNG lưu (người dùng xem lại rồi mới bấm lưu). */
export async function readWorkCalendarSheet(
  input: ReadWorkCalendarSheetInput,
): Promise<Result<WorkCalendarSheetVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(readWorkCalendarSheetInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const r = await readWorkCalendarImage(parsed.data.image);
    if (!r.ok) throw new DomainError("VALIDATION", r.message);
    const ranges = sheetRanges(await readWorkCalendar(await getDb()), r.sheet);
    if (ranges.length > MAX_SHEET_RANGES)
      throw new DomainError(
        "VALIDATION",
        "App đọc ảnh chưa đúng (lệch quá nhiều ngày). Thử ảnh rõ hơn, hoặc thêm tay.",
      );
    const mismatches = sheetMismatches(r.sheet);
    return ok({
      year: r.sheet.year,
      months: r.sheet.months.map((m) => m.month),
      offDays: r.sheet.months.reduce((t, m) => t + m.off.length, 0),
      checked: mismatches.length === 0 && r.sheet.months.every((m) => m.printedOff !== null),
      mismatches,
      ranges,
    });
  } catch (error) {
    return toErr(error);
  }
}
