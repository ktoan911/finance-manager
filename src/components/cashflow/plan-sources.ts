/**
 * Ghép nguồn của từng khoản kế hoạch (nhập tay / từ lịch định kỳ / từ lịch thẻ) và mốc trả thẻ từ
 * các query Đợt 2 (`getRecurringList`, `getCardOverview`), để Dòng tiền không cần trường mới trên
 * `CashflowVM`. Hàm thuần, dùng được ở server và client.
 */
import type { CashflowVM, PlannedItemRef } from "@/contracts";
import type { CardOverviewVM, RecurringListVM, RecurringOccurrenceVM } from "@/contracts/wave2";
import type { LocalDate } from "@/domain/dates";
import type { CardPaymentMarker } from "./forecast-chart";

export type PlanSource =
  | { kind: "manual" }
  | { kind: "recurring"; ruleId: string; ruleName: string; originalDate: LocalDate }
  | { kind: "card"; cardAccountId: string; cardName: string; closeDate: LocalDate };

export type PlanSourceFilter = "all" | PlanSource["kind"];

export const PLAN_SOURCE_LABEL: Record<PlanSource["kind"], string> = {
  manual: "Nhập tay",
  recurring: "Từ lịch định kỳ",
  card: "Từ lịch thẻ",
};

export interface PlanContext {
  /** id khoản kế hoạch → nguồn. Thiếu = nhập tay. */
  sources: Record<string, PlanSource>;
  cardPayments: CardPaymentMarker[];
  /** Lần định kỳ ngoài phép tính dự báo (đã khớp, đã bỏ qua, thu chưa xác nhận, xem trước). */
  occurrencesOutside: (RecurringOccurrenceVM & { ruleName: string })[];
  /** Khoản kế hoạch đã khớp (rời dự báo), có thể bỏ khớp. */
  matched: {
    plannedItemId: string;
    label: string;
    amount: number;
    date: LocalDate;
    transactionId: string | null;
    href: string | null;
  }[];
}

export function buildPlanContext(
  cashflow: Pick<CashflowVM, "today" | "horizonEndExclusive" | "plannedItems">,
  recurring: RecurringListVM | null,
  cards: CardOverviewVM[],
): PlanContext {
  const sources: Record<string, PlanSource> = {};
  const occurrencesOutside: PlanContext["occurrencesOutside"] = [];
  for (const rule of recurring?.rules ?? []) {
    for (const o of rule.upcoming) {
      if (o.plannedItemId) {
        sources[o.plannedItemId] = {
          kind: "recurring",
          ruleId: rule.id,
          ruleName: rule.name,
          originalDate: o.originalDate,
        };
      }
      const outside =
        o.status === "matched" ||
        o.status === "skipped" ||
        (rule.direction === "in" && !o.confirmed) ||
        (o.plannedItemId === null && o.status !== "paused");
      if (outside) occurrencesOutside.push({ ...o, ruleName: rule.name });
    }
  }
  const cardPayments: CardPaymentMarker[] = [];
  const matched: PlanContext["matched"] = [];
  for (const card of cards) {
    for (const s of card.statements) {
      if (!s.closeDate) continue;
      if (s.plannedItem && s.settlement === "paid") {
        matched.push({
          plannedItemId: s.plannedItem.id,
          label: s.plannedItem.label,
          amount: s.plannedItem.amount,
          date: s.plannedItem.date,
          transactionId: s.allocations.find((a) => !a.paymentId.startsWith("credit:"))?.paymentId ?? null,
          href: `/tai-khoan/${encodeURIComponent(card.card.id)}/the?ky=${s.closeDate}`,
        });
      }
      if (s.plannedItem) {
        sources[s.plannedItem.id] = {
          kind: "card",
          cardAccountId: card.card.id,
          cardName: card.card.name,
          closeDate: s.closeDate,
        };
      }
      if (
        s.paymentDate &&
        s.outstanding > 0 &&
        s.paymentDate < cashflow.horizonEndExclusive &&
        (s.paymentDate >= cashflow.today || s.overdue)
      ) {
        cardPayments.push({
          date: s.paymentDate < cashflow.today ? cashflow.today : s.paymentDate,
          label: `Trả thẻ ${card.card.name}`,
          amount: s.outstanding,
          href: `/tai-khoan/${encodeURIComponent(card.card.id)}/the?ky=${s.closeDate}`,
        });
      }
    }
  }
  return { sources, cardPayments, occurrencesOutside, matched };
}

export function sourceOf(ctx: PlanContext, p: PlannedItemRef): PlanSource {
  return ctx.sources[p.id] ?? { kind: "manual" };
}

export function sourceLabel(s: PlanSource): string {
  if (s.kind === "recurring") return `Từ lịch ${s.ruleName}`;
  if (s.kind === "card") return `Từ lịch thẻ ${s.cardName}`;
  return "Nhập tay";
}
