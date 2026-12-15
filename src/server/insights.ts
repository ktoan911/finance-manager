import "server-only";

/**
 * D36: tạo nhận xét định kỳ — dùng chung cho cron 21:00 Tokyo, nút "Tạo ngay" và tạo bù khi mở
 * trang Thông báo. Mỗi (loại, kỳ) chỉ một bản; các kỳ chạy song song để vừa thời gian hàm.
 */
import type { InsightKindKey } from "@/contracts/insights";
import type { LocalDate } from "@/domain/dates";
import { insightPeriod, type InsightPeriod } from "@/domain/insights/periods";
import { analyzeInsight, createInsightChat } from "@/server/ai/insights";
import { resolveAiProvider } from "@/server/ai/provider";
import { getServerEnv } from "@/server/env";
import type { Executor } from "@/server/repo/executor";
import { buildInsightStats, deleteReport, findReport, saveReport } from "@/server/repo/insights";

export interface GenerateOutcome {
  kind: InsightKindKey;
  start: LocalDate;
  status: "created" | "exists";
  source?: "ai" | "rules";
}

function insightChat() {
  const provider = resolveAiProvider(getServerEnv());
  return provider ? createInsightChat(provider) : null;
}

/**
 * Tạo các kỳ còn thiếu. `replace` = tạo lại kỳ đã có (nút "Tạo ngay"); `replaceCreatedBefore`
 * (ms) = chỉ tạo lại bản cũ hơn mốc đó (cron thay bản "tạm tính" tạo tay từ sáng).
 */
export async function generateInsights(
  ex: Executor,
  periods: readonly InsightPeriod[],
  today: LocalDate,
  options: { replace?: boolean; replaceCreatedBefore?: number } = {},
): Promise<GenerateOutcome[]> {
  const chat = insightChat();
  return Promise.all(
    periods.map(async (p): Promise<GenerateOutcome> => {
      const existing = await findReport(ex, p.kind, p.start);
      const stale =
        existing !== undefined &&
        (options.replace === true ||
          (options.replaceCreatedBefore !== undefined &&
            existing.createdAt < options.replaceCreatedBefore));
      if (existing && !stale) return { kind: p.kind, start: p.start, status: "exists" };
      const stats = await buildInsightStats(ex, p, today);
      const { analysis, source } = await analyzeInsight(chat, stats);
      if (existing) await deleteReport(ex, existing.id);
      await saveReport(ex, p, stats, analysis, source);
      return { kind: p.kind, start: p.start, status: "created", source };
    }),
  );
}

/** Kỳ đang chạy (chứa hôm nay) của một loại — cho nút "Tạo ngay". */
export function currentInsightPeriod(kind: InsightKindKey, today: LocalDate): InsightPeriod {
  return insightPeriod(kind, today);
}
