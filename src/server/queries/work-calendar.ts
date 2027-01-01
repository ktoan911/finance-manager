import "server-only";
import { getDb } from "@/db/client";
import type { WorkCalendar } from "@/domain/work-calendar";
import { requireOwner } from "@/server/auth/require-owner";
import { readWorkCalendar } from "@/server/repo/work-calendar";

export async function getWorkCalendar(): Promise<WorkCalendar> {
  await requireOwner();
  return readWorkCalendar(await getDb());
}
