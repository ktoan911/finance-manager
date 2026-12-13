/**
 * Ghép nguồn của từng khoản kế hoạch (nhập tay / từ lịch định kỳ / từ lịch thẻ) và mốc trả thẻ từ
 * phần mở rộng Đợt 2 của `getCashflow` (`cardPayments`, `virtualOccurrences`, D19) cùng
 * `getRecurringList` (lần đã ghi thành kế hoạch). Hàm thuần, dùng được ở server và client.
 */
import type { CashflowVM, PlannedItemRef } from "@/contracts";
import type { RecurringListVM, RecurringOccurrenceVM } from "@/contracts/wave2";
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

/** Lần định kỳ ảo (D19): tính khi đọc, chỉ ghi thành kế hoạch khi người dùng thao tác. */
export type VirtualPlan = NonNullable<CashflowVM["virtualOccurrences"]>[number];
/** Khoản trả thẻ ảo (kỳ còn nợ chưa có kế hoạch). */
export type VirtualCardPlan = NonNullable<CashflowVM["cardPayments"]>[number];

export interface PlanContext {
  /** id khoản kế hoạch → nguồn. Thiếu = nhập tay. */
  sources: Record<string, PlanSource>;
  cardPayments: CardPaymentMarker[];
  virtualOccurrences: VirtualPlan[];
  virtualCards: VirtualCardPlan[];
  /** Lần định kỳ ngoài phép tính dự báo (đã khớp, đã bỏ qua, thu chưa xác nhận). */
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

export const cardHref = (cardId: string, closeDate: string) =>
  `/tai-khoan/${encodeURIComponent(cardId)}/the?ky=${closeDate}`;
export const occurrenceHref = (key: string) =>
  `/dong-tien?tab=dinh-ky&lan=${encodeURIComponent(key)}`;

export function buildPlanContext(
  vm: Pick<CashflowVM, "today" | "horizonEndExclusive" | "cardPayments" | "virtualOccurrences">,
  recurring: RecurringListVM | null,
): PlanContext {
  const sources: Record<string, PlanSource> = {};
  const occurrencesOutside: PlanContext["occurrencesOutside"] = [];
  const ruleName = new Map((recurring?.rules ?? []).map((r) => [r.id, r.name]));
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
        (rule.direction === "in" && !o.confirmed && o.plannedItemId !== null);
      if (outside) occurrencesOutside.push({ ...o, ruleName: rule.name });
    }
  }
  const cardPayments: CardPaymentMarker[] = [];
  const matched: PlanContext["matched"] = [];
  const virtualCards: VirtualCardPlan[] = [];
  for (const c of vm.cardPayments ?? []) {
    const href = cardHref(c.card.id, c.statementKey);
    if (c.plannedItemId) {
      sources[c.plannedItemId] = {
        kind: "card",
        cardAccountId: c.card.id,
        cardName: c.card.name,
        closeDate: c.closeDate,
      };
      if (c.settlement === "paid") {
        matched.push({
          plannedItemId: c.plannedItemId,
          label: `Trả thẻ ${c.card.name}`,
          amount: c.due,
          date: c.dueDate,
          transactionId: null,
          href,
        });
      }
    } else if (c.outstanding > 0) virtualCards.push(c);
    if (c.outstanding > 0 && c.dueDate < vm.horizonEndExclusive) {
      cardPayments.push({
        date: c.dueDate < vm.today ? vm.today : c.dueDate,
        label: `Trả thẻ ${c.card.name}`,
        amount: c.outstanding,
        href,
      });
    }
  }
  const virtualOccurrences = (vm.virtualOccurrences ?? []).map((v) => ({
    ...v,
    label: v.label || ruleName.get(v.ruleId) || v.label,
  }));
  return { sources, cardPayments, virtualOccurrences, virtualCards, occurrencesOutside, matched };
}

export function sourceOf(ctx: PlanContext, p: PlannedItemRef): PlanSource {
  return ctx.sources[p.id] ?? { kind: "manual" };
}

export function sourceLabel(s: PlanSource): string {
  if (s.kind === "recurring") return `Từ lịch ${s.ruleName}`;
  if (s.kind === "card") return `Từ lịch thẻ ${s.cardName}`;
  return "Nhập tay";
}
