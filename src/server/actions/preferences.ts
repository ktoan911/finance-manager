"use server";
/** D34: lưu một tùy chọn giao diện lên Turso (không làm mới trang: client đã cập nhật sẵn). */
import { ok, type Result } from "@/contracts";
import { setPreferenceInputSchema, type SetPreferenceInput } from "@/contracts/preferences";
import { getDb } from "@/db/client";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { writePreference } from "@/server/repo/preferences";

export async function setPreference(input: SetPreferenceInput): Promise<Result<{ saved: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(setPreferenceInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    await writePreference(await getDb(), parsed.data.key, parsed.data.value);
    return ok({ saved: true as const });
  } catch (error) {
    return toErr(error);
  }
}
