/**
 * D54: thêm một khoản サブスク app tự phát hiện vào Dòng tiền → Định kỳ một chạm (điền sẵn tên, số
 * tiền, chu kỳ, ngày, tài khoản, danh mục), có thể bật tự ghi luôn.
 */
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { addDays, parseLocalDate, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { yen } from "@/domain/money";
import type { RecurrenceFrequencyData } from "@/contracts/wave2";
import type { Executor } from "./executor";
import { createRule } from "./recurring-ops";
import { setRuleAutoRecord } from "./recurring-auto";
import { buildSubscriptionsVM } from "./tools";

export async function addSubscriptionToRecurring(
  ex: Executor,
  d: { key: string; autoRecord: boolean; idempotencyKey: string; moneyEpoch: number },
  today: LocalDate,
): Promise<{ ruleId: string; replayed: boolean }> {
  const vm = await buildSubscriptionsVM(ex, today);
  const sub = [...vm.items, ...vm.dismissed].find((x) => x.key === d.key);
  if (!sub) throw new DomainError("NOT_FOUND", "Không tìm thấy khoản サブスク này");
  if (sub.rule) return { ruleId: sub.rule.id, replayed: true };

  const [accounts, categories] = await Promise.all([
    ex.select().from(s.accounts),
    ex.select().from(s.categories).where(eq(s.categories.kind, "expense")),
  ]);
  const account =
    accounts.find((a) => a.archivedAt === null && a.name === sub.account) ??
    accounts.find(
      (a) => a.archivedAt === null && a.type !== "loan_receivable" && a.type !== "loan_payable",
    );
  if (!account) throw new DomainError("VALIDATION", "Chưa có tài khoản để gắn lịch");
  const category = categories.find((c) => c.archivedAt === null && c.name === sub.category) ?? null;

  const last = parseLocalDate(sub.lastDate);
  const frequency: RecurrenceFrequencyData =
    sub.cadence === "monthly"
      ? { kind: "monthly", dayOfMonth: last.day }
      : sub.cadence === "yearly"
        ? { kind: "yearly", month: last.month, dayOfMonth: last.day }
        : {
            kind: "weekly",
            weekday:
              ((new Date(Date.UTC(last.year, last.month - 1, last.day)).getUTCDay() + 6) % 7) + 1,
          };
  const created = await createRule(
    ex,
    {
      moneyEpoch: d.moneyEpoch,
      idempotencyKey: d.idempotencyKey,
      kind: "bill",
      name: sub.name.slice(0, 80),
      amount: yen(sub.amount),
      accountId: account.id,
      categoryId: category?.id ?? null,
      frequency,
      // Lần đã trả (lastDate) không sinh lại; lịch bắt đầu từ hôm sau.
      startDate: addDays(sub.lastDate, 1),
      endDate: null,
      autoConfirm: false,
      note: "Thêm từ サブスク",
    },
    today,
  );
  if (d.autoRecord && category && !created.replayed)
    await setRuleAutoRecord(ex, created.ruleId, true, today);
  return { ruleId: created.ruleId, replayed: created.replayed };
}
