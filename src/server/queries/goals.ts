import "server-only";
import type { GoalDetailVM, GoalsListVM } from "@/contracts/wave2";
import { getDb } from "@/db/client";
import { DomainError } from "@/domain/errors";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { loadTemplateContext } from "@/server/repo/budget-methods";
import * as goalsRepo from "@/server/repo/goals";
import { goalDetailVM, goalsListVM, type GoalViewInput } from "@/server/repo/goals-views";

async function viewInput(): Promise<GoalViewInput> {
  const db = await getDb();
  const today = getToday();
  const [ctx, spendings, templateMovementIds] = await Promise.all([
    loadTemplateContext(db, today),
    goalsRepo.loadGoalSpendings(db),
    goalsRepo.templateMovementIds(db),
  ]);
  return { ctx, spendings, templateMovementIds, today };
}

export interface GetGoalsListParams {
  /** "Đang dùng" (mặc định) hoặc "Đã lưu trữ". Giá trị lạ → `active`. */
  filter?: "active" | "archived" | string;
}

/** Danh sách quỹ: số đang giữ, tiến độ, hạn, lịch góp; `totalHeld` = Σ quỹ đang dùng. */
export async function getGoalsList(params: GetGoalsListParams = {}): Promise<GoalsListVM> {
  await requireOwner();
  return goalsListVM(await viewInput(), params.filter === "archived" ? "archived" : "active");
}

/** Chi tiết quỹ + lịch sử (nạp/rút/chuyển dư/chi bằng quỹ/đảo/áp dụng mẫu). Không có → NOT_FOUND. */
export async function getGoalDetail(params: { goalId: string }): Promise<GoalDetailVM> {
  await requireOwner();
  const input = await viewInput();
  const goal = input.ctx.ds.goalById.get(String(params.goalId ?? ""));
  if (!goal) throw new DomainError("NOT_FOUND", "Không tìm thấy quỹ mục tiêu");
  const sources = await goalsRepo.rolloverSourceCategories(await getDb(), goal.id);
  return goalDetailVM(input, goal, sources);
}
