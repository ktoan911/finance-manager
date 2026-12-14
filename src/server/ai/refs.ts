import "server-only";
import type { AccountRef, CategoryRef, GoalRef } from "@/contracts";
import type { AssistantContext } from "./tool-types";

/**
 * D24a: mã ngắn cho tài khoản/danh mục/quỹ (a1, c3, g1) thay cho id UUID trong lời dặn hệ thống.
 * Một dòng "uuid | tên" tốn ~43 token, "c3 tên" ~8 token. Mã theo thứ tự trong ngữ cảnh (gồm cả
 * mục đã lưu trữ) nên ổn định giữa các vòng của một lượt hỏi. Công cụ nhận mã, id thật hoặc tên.
 */
const PREFIX = { account: "a", category: "c", goal: "g" } as const;
type RefKind = keyof typeof PREFIX;

function list(ctx: AssistantContext, kind: RefKind): (AccountRef | CategoryRef | GoalRef)[] {
  return kind === "account" ? ctx.accounts : kind === "category" ? ctx.categories : ctx.goals;
}

export function refAlias(ctx: AssistantContext, kind: RefKind, id: string): string {
  const index = list(ctx, kind).findIndex((r) => r.id === id);
  return index < 0 ? id : `${PREFIX[kind]}${index + 1}`;
}

function find<T extends AccountRef | CategoryRef | GoalRef>(
  items: T[],
  prefix: string,
  value: unknown,
): T | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  if (v === "") return undefined;
  const alias = new RegExp(`^${prefix}(\\d+)$`, "i").exec(v);
  if (alias) return items[Number(alias[1]) - 1];
  const lower = v.toLowerCase();
  return items.find((r) => r.id === v) ?? items.find((r) => r.name.toLowerCase() === lower);
}

export const findAccount = (ctx: AssistantContext, value: unknown) =>
  find(ctx.accounts, PREFIX.account, value);
export const findCategory = (ctx: AssistantContext, value: unknown) =>
  find(ctx.categories, PREFIX.category, value);
export const findGoal = (ctx: AssistantContext, value: unknown) =>
  find(ctx.goals, PREFIX.goal, value);
