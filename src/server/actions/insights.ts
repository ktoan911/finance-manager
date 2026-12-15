"use server";
/** D36: tạo bù / tạo ngay / đánh dấu đã đọc nhận xét định kỳ. */
import { revalidatePath } from "next/cache";
import { ok, type Result } from "@/contracts";
import {
  generateInsightNowInputSchema,
  markInsightsReadInputSchema,
  type GenerateInsightNowInput,
  type MarkInsightsReadInput,
} from "@/contracts/insights";
import { getDb } from "@/db/client";
import { latestDueInsights, tokyoHourOf } from "@/domain/insights/periods";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getClock, getToday } from "@/server/clock";
import { currentInsightPeriod, generateInsights } from "@/server/insights";
import { markRead, missingPeriods } from "@/server/repo/insights";

/** Tạo bù kỳ mới nhất đã đến hạn của mỗi loại nếu cron lỡ lần chạy. */
export async function catchUpInsights(): Promise<Result<{ created: number }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  try {
    const db = await getDb();
    const today = getToday();
    const missing = await missingPeriods(
      db,
      latestDueInsights(today, tokyoHourOf(getClock().now())),
    );
    const out = await generateInsights(db, missing, today);
    const created = out.filter((o) => o.status === "created").length;
    if (created > 0) revalidatePath("/", "layout");
    return ok({ created });
  } catch (error) {
    return toErr(error);
  }
}

/** Nút "Tạo ngay": phân tích kỳ đang chạy (tạm tính đến hôm nay), thay bản cũ của kỳ đó. */
export async function generateInsightNow(
  input: GenerateInsightNowInput,
): Promise<Result<{ source: "ai" | "rules" }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(generateInsightNowInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const [out] = await generateInsights(
      await getDb(),
      [currentInsightPeriod(parsed.data.kind, today)],
      today,
      { replace: true },
    );
    revalidatePath("/", "layout");
    return ok({ source: out?.source ?? "rules" });
  } catch (error) {
    return toErr(error);
  }
}

export async function markInsightsRead(
  input: MarkInsightsReadInput,
): Promise<Result<{ marked: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(markInsightsReadInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    await markRead(await getDb(), parsed.data.ids);
    revalidatePath("/", "layout");
    return ok({ marked: true as const });
  } catch (error) {
    return toErr(error);
  }
}
