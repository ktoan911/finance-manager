"use server";
import { ok, type Result } from "@/contracts";
import { workCalendarSchema, type UpdateWorkCalendarInput } from "@/contracts/work-calendar";
import { getDb } from "@/db/client";
import type { WorkCalendar } from "@/domain/work-calendar";
import { revalidateFinancialPages } from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo";
import { writeWorkCalendar } from "@/server/repo/work-calendar";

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
