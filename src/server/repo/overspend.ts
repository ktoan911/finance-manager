/**
 * D54 · B2: ngay sau khi ghi khoản chi làm danh mục âm (kỳ đang mở), form hỏi luôn: bù từ danh mục
 * còn dư nhiều nhất, từ Tiết kiệm tự do, hay để âm tới ngày lương.
 */
import { eq } from "drizzle-orm";
import type { OverspendPromptVM } from "@/contracts";
import * as s from "@/db/schema";
import { lineFor } from "@/domain/budget/compute";
import type { LocalDate } from "@/domain/dates";
import { reserveTouch } from "@/domain/savings-pool";
import { computePeriodBudget } from "./budget";
import type { Executor } from "./executor";
import { findPeriodContainingDate } from "./periods";
import { savingsAvailable } from "./savings-pool";

export async function overspendPrompt(
  ex: Executor,
  today: LocalDate,
  date: LocalDate,
  categoryIds: readonly string[],
): Promise<OverspendPromptVM | null> {
  if (categoryIds.length === 0) return null;
  const period = await findPeriodContainingDate(ex, date);
  // Chỉ hỏi cho kỳ đang mở chứa hôm nay (ghi bù khoản cũ của kỳ đã qua thì không hỏi).
  if (!period || period.status !== "open") return null;
  if (!(period.start <= today && today < period.endExclusive)) return null;
  const budget = await computePeriodBudget(ex, period);
  const over = [...new Set(categoryIds)]
    .map((id) => lineFor(budget, id))
    .filter((l) => l.categoryId !== null && l.remaining < 0)
    .sort((a, b) => a.remaining - b.remaining)[0];
  if (!over || over.categoryId === null) return null;

  const cats = await ex.select().from(s.categories).where(eq(s.categories.kind, "expense"));
  const byId = new Map(cats.map((c) => [c.id, c]));
  const target = byId.get(over.categoryId);
  if (!target) return null;
  const donors = budget.lines
    .filter((l) => {
      if (l.categoryId === null || l.categoryId === over.categoryId || l.remaining <= 0)
        return false;
      const c = byId.get(l.categoryId);
      // Khoản cố định hàng tháng (tiền nhà…) không đem đi bù.
      return c !== undefined && c.archivedAt === null && c.spendingGroup !== "fixed";
    })
    .sort((a, b) => b.remaining - a.remaining)
    .slice(0, 3)
    .map((l) => ({
      id: l.categoryId!,
      name: byId.get(l.categoryId!)!.name,
      remaining: l.remaining,
    }));
  const available = await savingsAvailable(ex, today);
  const touch = reserveTouch(available, 0);
  return {
    periodStart: period.start as LocalDate,
    periodEndExclusive: period.endExclusive as LocalDate,
    category: { id: target.id, name: target.name },
    over: -over.remaining,
    donors,
    free: { available, spendable: touch.spendable, reserve: touch.reserve },
  };
}
