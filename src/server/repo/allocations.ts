/** Hạn mức cơ bản theo (kỳ, danh mục) (D6, D6a). */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import * as s from "@/db/schema";
import { prorateLimit, type TransitionProration } from "@/domain/budget";
import { DomainError } from "@/domain/errors";
import { isYen } from "@/domain/money";
import type { Executor } from "./executor";

/**
 * D6a: sinh hạn mức cơ bản từ `default_limit` của các danh mục chi đang hoạt động cho kỳ vừa tạo.
 * Idempotent nhờ UNIQUE(period, category) + on conflict do nothing.
 */
export async function seedDefaultAllocations(
  ex: Executor,
  periodId: string,
  /** D6b: kỳ chuyển tiếp nhận hạn mức theo tỷ lệ số ngày. */
  proration: TransitionProration | null = null,
): Promise<number> {
  const cats = await ex
    .select({ id: s.categories.id, defaultLimit: s.categories.defaultLimit })
    .from(s.categories)
    .where(
      and(
        eq(s.categories.kind, "expense"),
        isNull(s.categories.archivedAt),
        isNotNull(s.categories.defaultLimit),
      ),
    );
  const values = cats
    .filter((c): c is { id: string; defaultLimit: number } => c.defaultLimit !== null)
    .map((c) => ({ periodId, categoryId: c.id, amount: prorateLimit(c.defaultLimit, proration) }));
  if (values.length === 0) return 0;
  const inserted = await ex
    .insert(s.budgetAllocations)
    .values(values)
    .onConflictDoNothing({ target: [s.budgetAllocations.periodId, s.budgetAllocations.categoryId] })
    .returning({ id: s.budgetAllocations.id });
  return inserted.length;
}

/**
 * Sửa hạn mức cơ bản (ghi đè). Chỉ cho kỳ đang mở (D6a): kỳ đã chốt → PERIOD_CLOSED,
 * người dùng phải dùng movement `adjustment`.
 */
export async function setAllocation(
  ex: Executor,
  input: { periodId: string; categoryId: string; amount: number },
  /** Đường dẫn trường dùng trong `fieldErrors` (action nhiều dòng: `items.0.categoryId`). */
  fieldPath = "categoryId",
): Promise<s.BudgetAllocationRow> {
  if (!isYen(input.amount) || input.amount < 0)
    throw new DomainError("VALIDATION", "Hạn mức không hợp lệ", {
      amount: ["Hạn mức phải là số nguyên ≥ 0"],
    });
  const period = await ex
    .select()
    .from(s.budgetPeriods)
    .where(eq(s.budgetPeriods.id, input.periodId))
    .get();
  if (!period) throw new DomainError("NOT_FOUND", "Không tìm thấy kỳ ngân sách");
  if (period.status === "closed")
    throw new DomainError(
      "PERIOD_CLOSED",
      "Kỳ đã chốt: không sửa hạn mức cơ bản, hãy dùng điều chỉnh hạn mức",
    );
  const cat = await ex
    .select()
    .from(s.categories)
    .where(eq(s.categories.id, input.categoryId))
    .get();
  if (!cat) throw new DomainError("NOT_FOUND", "Không tìm thấy danh mục");
  if (cat.kind !== "expense")
    throw new DomainError("VALIDATION", "Chỉ danh mục chi mới có hạn mức", {
      [fieldPath]: ["Chỉ danh mục chi mới có hạn mức"],
    });
  if (cat.archivedAt !== null)
    throw new DomainError("ARCHIVED", "Danh mục đã lưu trữ: không đặt hạn mức mới", {
      [fieldPath]: ["Danh mục đã lưu trữ"],
    });
  const [row] = await ex
    .insert(s.budgetAllocations)
    .values({ periodId: input.periodId, categoryId: input.categoryId, amount: input.amount })
    .onConflictDoUpdate({
      target: [s.budgetAllocations.periodId, s.budgetAllocations.categoryId],
      set: { amount: input.amount, updatedAt: Date.now() },
    })
    .returning();
  return row!;
}

export async function listAllocations(
  ex: Executor,
  periodId: string,
): Promise<s.BudgetAllocationRow[]> {
  return ex.select().from(s.budgetAllocations).where(eq(s.budgetAllocations.periodId, periodId));
}
