/**
 * Kakeibo (Đợt 2): câu hỏi phản tư + ghi chú cuối kỳ (`period_reflections`, một bản mỗi kỳ).
 * Ghi được cả kỳ đã chốt vì không chạm số liệu. Ghi chú không tạo phân bổ.
 */
import { and, eq, gte, isNull, lt, sql } from "drizzle-orm";
import type { KakeiboReflectionVM, SaveReflectionData } from "@/contracts/wave2";
import * as s from "@/db/schema";
import * as p from "@/db/planning-schema";
import { goalNetForPeriod } from "@/domain/budget";
import { tokyoDateOf, type DateRange, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { yen } from "@/domain/money";
import { KAKEIBO_QUESTIONS, kakeiboSummary, type KakeiboQuestionId } from "@/domain/planning";
import type { Executor } from "./executor";
import { findPeriodContainingDate } from "./periods";
import { budgetPeriodRefVM, budgetSpan, computeBudget, loadDataSet, resolvePeriod } from "./views";

async function incomeOf(ex: Executor, range: DateRange) {
  const row = await ex
    .select({ n: sql<number>`coalesce(sum(${s.transactions.amount}), 0)` })
    .from(s.transactions)
    .where(
      and(
        eq(s.transactions.type, "income"),
        isNull(s.transactions.deletedAt),
        gte(s.transactions.date, range.start),
        lt(s.transactions.date, range.endExclusive),
      ),
    )
    .get();
  return yen(row?.n ?? 0);
}

function parseAnswers(json: string): Partial<Record<KakeiboQuestionId, string>> {
  try {
    const v: unknown = JSON.parse(json);
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const out: Partial<Record<KakeiboQuestionId, string>> = {};
      for (const q of KAKEIBO_QUESTIONS) {
        const a = (v as Record<string, unknown>)[q.id];
        if (typeof a === "string") out[q.id] = a;
      }
      return out;
    }
  } catch {
    // JSON hỏng: coi như chưa trả lời.
  }
  return {};
}

/** VM Kakeibo của kỳ chứa `anchor` (kỳ chưa tạo: chưa có ghi chú, số liệu xem trước). */
export async function reflectionVM(
  ex: Executor,
  anchor: LocalDate,
  today: LocalDate,
): Promise<KakeiboReflectionVM> {
  // BE-3: chỉ nạp giao dịch của kỳ đang xem (và kỳ kế).
  const ds = await loadDataSet(ex, today, (c) => budgetSpan(c, anchor), { planning: false });
  const period = resolvePeriod(ds, anchor);
  const range = { start: period.shape.start, endExclusive: period.shape.endExclusive };
  const comp = computeBudget(ds, period);
  const row = period.row
    ? await ex
        .select()
        .from(p.periodReflections)
        .where(eq(p.periodReflections.periodId, period.row.id))
        .get()
    : undefined;
  const answers = row ? parseAnswers(row.answers) : {};
  let saved = 0;
  if (period.row) {
    for (const v of goalNetForPeriod(period.row.id, ds.movements).values()) saved += Math.max(0, v);
  }
  const summary = kakeiboSummary({
    income: await incomeOf(ex, range),
    spent: comp.totals.spent,
    saved: yen(saved),
  });
  return {
    period: budgetPeriodRefVM(ds, period, today),
    questions: KAKEIBO_QUESTIONS.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      answer: answers[q.id] ?? "",
    })),
    closingNote: row?.note ?? "",
    status: row?.status ?? null,
    savingsTarget:
      row?.savingsTarget === null || row?.savingsTarget === undefined
        ? null
        : yen(row.savingsTarget),
    figures: { income: summary.income, spent: summary.spent, saved: summary.saved },
    updatedAt: row?.updatedAt ?? null,
    lastEditedOn: row ? tokyoDateOf(row.updatedAt) : null,
  };
}

/**
 * Lưu nháp/ghi chú. Kỳ phải đã được tạo (NOT_FOUND nếu chưa). `expectedUpdatedAt` khác bản
 * hiện có → CONFLICT (người dùng sửa ở nơi khác).
 */
export async function saveReflection(ex: Executor, d: SaveReflectionData) {
  const period = await findPeriodContainingDate(ex, d.periodStart);
  if (!period) throw new DomainError("NOT_FOUND", "Kỳ chưa được thiết lập ngân sách");
  const existing = await ex
    .select()
    .from(p.periodReflections)
    .where(eq(p.periodReflections.periodId, period.id))
    .get();
  if (existing && d.expectedUpdatedAt !== undefined && existing.updatedAt !== d.expectedUpdatedAt) {
    throw new DomainError("CONFLICT", "Ghi chú vừa được sửa ở nơi khác. Tải lại để xem bản mới.");
  }
  const answers: Record<string, string> = {};
  for (const q of KAKEIBO_QUESTIONS) {
    const a = d.answers[q.id];
    if (a) answers[q.id] = a;
  }
  const values = {
    answers: JSON.stringify(answers),
    note: d.closingNote === "" ? null : d.closingNote,
    status: d.status,
    savingsTarget: d.savingsTarget ?? null,
  };
  const now = Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1);
  const [row] = await ex
    .insert(p.periodReflections)
    .values({ periodId: period.id, ...values, updatedAt: now })
    .onConflictDoUpdate({
      target: p.periodReflections.periodId,
      set: { ...values, updatedAt: now },
    })
    .returning();
  return { period, row: row! };
}
