import "server-only";
import type { z } from "zod";
import type { AccountRef, CategoryRef } from "@/contracts";
import type { LocalDate } from "@/domain/dates";
import { formatMoney } from "@/domain/money";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getRecurringList, isRuleOccurrence } from "@/server/queries/recurring";
import { findAccount, findCategory, findGoal } from "./refs";
import { ToolArgumentError, type AssistantContext } from "./tool-types";

/** Tiện ích chung của các công cụ ghi `propose_*` (D24, D24a). */
/** Chỉ để kiểm schema lúc đề xuất; khóa thật được tạo khi người dùng bấm xác nhận. */
export const VALIDATION_KEY = "00000000-0000-4000-8000-000000000000";

export function issuesText(error: z.ZodError): string {
  return error.issues
    .slice(0, 6)
    .map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`)
    .join("; ");
}

/** Kiểm bằng đúng schema của action (kèm khóa giả nếu schema cần), trả input KHÔNG có khóa. */
export function check(
  schema: z.ZodType,
  input: Record<string, unknown>,
  withKey: boolean,
): Record<string, unknown> {
  const parsed = schema.safeParse(withKey ? { ...input, idempotencyKey: VALIDATION_KEY } : input);
  if (!parsed.success)
    throw new ToolArgumentError(`Dữ liệu chưa hợp lệ: ${issuesText(parsed.error)}`);
  return input;
}

export function str(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ToolArgumentError(`Thiếu ${field}`);
  }
  return value.trim();
}

export function optStr(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

export function money(ctx: AssistantContext, amount: unknown): string {
  return typeof amount === "number" ? formatMoney(amount, ctx.currency) : String(amount);
}

export function account(ctx: AssistantContext, id: unknown, field = "accountId"): AccountRef {
  const found = findAccount(ctx, id);
  if (!found)
    throw new ToolArgumentError(`${field} không có trong danh sách tài khoản (dùng mã a…)`);
  if (found.archived) throw new ToolArgumentError(`Tài khoản "${found.name}" đã lưu trữ`);
  return found;
}

export function category(ctx: AssistantContext, id: unknown, field = "categoryId"): CategoryRef {
  const found = findCategory(ctx, id);
  if (!found)
    throw new ToolArgumentError(`${field} không có trong danh sách danh mục (dùng mã c…)`);
  if (found.archived) throw new ToolArgumentError(`Danh mục "${found.name}" đã lưu trữ`);
  return found;
}

type Rule = Awaited<ReturnType<typeof recurringRule>>;
/** Chặn ngày không phải một lần của lịch ngay lúc đề xuất, kèm các ngày đúng để AI chọn lại. */
export async function assertOccurrence(rule: Rule, date: unknown): Promise<void> {
  if (await isRuleOccurrence(rule.id, date as LocalDate)) return;
  const next = rule.upcoming.map((u) => u.originalDate).join(", ");
  throw new ToolArgumentError(
    `${String(date)} không phải một lần của lịch "${rule.name}"${next ? `; các lần sắp tới: ${next}` : ""}`,
  );
}

/** Danh mục tùy chọn: bỏ trống/null = "Chưa phân bổ". */
export function optCategory(ctx: AssistantContext, id: unknown, field: string): CategoryRef | null {
  return id === null || id === undefined || id === "" ? null : category(ctx, id, field);
}

export function goal(ctx: AssistantContext, id: unknown): { id: string; name: string } {
  const found = findGoal(ctx, id);
  if (!found) throw new ToolArgumentError("id quỹ không có trong danh sách quỹ (dùng mã g…)");
  return found;
}

export async function currentPeriodStart(anchor: unknown): Promise<string> {
  const vm = await getBudgetPeriod({ anchor: optStr(anchor) });
  if (vm.period.status === "not_created") {
    throw new ToolArgumentError(
      `Kỳ ${vm.period.label} chưa thiết lập ngân sách. Hãy bảo người dùng mở trang Ngân sách và bấm ` +
        `"Thiết lập ngân sách" trước.`,
    );
  }
  return vm.period.start;
}

export async function recurringRule(id: unknown) {
  const rule = (await getRecurringList()).rules.find((r) => r.id === id);
  if (!rule) throw new ToolArgumentError("Không tìm thấy lịch định kỳ này (lấy id bằng lookup)");
  return rule;
}
