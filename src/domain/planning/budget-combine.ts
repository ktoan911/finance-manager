/**
 * Gộp đề xuất của nhiều phương pháp ngân sách trên **một** bộ phân bổ chung của kỳ.
 *
 * Bất biến (có test):
 * 1. Mỗi đích (danh mục hoặc quỹ) có đúng một dòng trong kết quả, dù bao nhiêu phương pháp đề
 *    xuất nó. Đề xuất là giá trị tuyệt đối, nên hai phương pháp cùng giữ cho một quỹ không cộng dồn:
 *    một đồng giữ cho quỹ chỉ tính một lần.
 * 2. Bảo toàn: Σ hạn mức cơ bản sau + Σ giữ quỹ trong kỳ sau + chưa phân bổ sau
 *    = thu nhập cơ sở + tiền khác vào chưa phân bổ (không đổi so với trước).
 * 3. Mỗi đồng chỉ rời "Chưa phân bổ" một lần: chưa phân bổ sau = trước − Σ chênh lệch các dòng.
 *
 * Vượt nguồn (`over_source`) chặn áp dụng khi chưa phân bổ sau < 0 **và** kế hoạch làm nó giảm.
 */
import { sumYen, yen, type Yen } from "../money";
import {
  computeUnassigned,
  currentTargetAmount,
  targetKey,
  type AllocationProposal,
  type AllocationTarget,
  type BudgetMethodId,
  type MethodPreview,
  type PlanningBudgetState,
  type ProposalSource,
  stateMoney,
} from "./budget-methods";
import { ensure, type PlanningIssue } from "./issues";

/** Cách người dùng giải quyết xung đột ở một đích: chọn theo phương pháp hoặc nhập số. */
export type ConflictResolution = { method: BudgetMethodId } | { amount: Yen };

/**
 * - `agreed`: mọi phương pháp đề xuất cùng một giá trị.
 * - `resolved`: các đề xuất khác nhau, người dùng đã chọn.
 * - `conflict`: các đề xuất khác nhau, chưa chọn → giữ giá trị cũ, chặn áp dụng.
 */
export type CombinedRowStatus = "agreed" | "resolved" | "conflict";

export interface CombinedRow {
  key: string;
  target: AllocationTarget;
  /** `base_limit` ghi `budget_allocations`; `goal_hold` ghi movement Chưa phân bổ ↔ quỹ. */
  kind: "base_limit" | "goal_hold";
  before: Yen;
  after: Yen;
  /** after − before. Dương = lấy thêm từ Chưa phân bổ; âm = trả về Chưa phân bổ. */
  delta: Yen;
  status: CombinedRowStatus;
  contributors: { method: BudgetMethodId; amount: Yen; source: ProposalSource }[];
}

export type CombineIssueCode =
  "conflict" | "over_source" | "period_closed" | "invalid_resolution" | "method_issue";

export type PlanOperation =
  | { kind: "set_base_limit"; categoryId: string; from: Yen; to: Yen }
  /** `amount > 0`: giữ thêm từ Chưa phân bổ vào quỹ; `amount < 0`: rút về Chưa phân bổ. */
  | { kind: "goal_hold"; goalId: string; amount: Yen };

export interface CombinedPlan {
  rows: CombinedRow[];
  unassignedBefore: Yen;
  unassignedAfter: Yen;
  /** Số dòng có thay đổi (cho câu "Sẽ cập nhật {n} danh mục hoặc quỹ"). */
  changedCount: number;
  issues: PlanningIssue<CombineIssueCode>[];
  /** Không xung đột, không vượt nguồn, không sửa hạn mức gốc của kỳ đã chốt. */
  canApply: boolean;
  /** Thao tác cần ghi khi áp dụng (chỉ dòng có thay đổi), theo thứ tự dòng. Rỗng nếu `!canApply`. */
  operations: PlanOperation[];
  /** `true` khi kỳ chưa tạo: backend tạo kỳ (D6a) trong cùng transaction trước khi ghi. */
  requiresPeriodCreation: boolean;
}

/**
 * Gộp các bản xem trước. Dòng xếp theo thứ tự đích xuất hiện lần đầu trong `previews`. Issue của
 * từng phương pháp được chuyển tiếp với mã `method_issue` (không chặn áp dụng, trừ khi chính bản
 * gộp phát hiện vấn đề). Không sửa dữ liệu vào.
 */
export function combineBudgetPreviews(
  state: PlanningBudgetState,
  previews: readonly MethodPreview[],
  resolutions: Readonly<Record<string, ConflictResolution>> = {},
): CombinedPlan {
  const groups = new Map<string, AllocationProposal[]>();
  for (const p of previews) {
    for (const prop of p.proposals) {
      ensure(prop.amount >= 0, "Đề xuất phải ≥ 0");
      const key = targetKey(prop.target);
      const list = groups.get(key);
      if (list) list.push(prop);
      else groups.set(key, [prop]);
    }
  }

  const issues: PlanningIssue<CombineIssueCode>[] = [];
  for (const p of previews) {
    for (const i of p.issues) {
      issues.push({ code: "method_issue", message: i.message, path: i.path ?? p.method });
    }
  }

  const rows: CombinedRow[] = [];
  for (const [key, props] of groups) {
    const target = props[0]!.target;
    const before = currentTargetAmount(state, target);
    const distinct = [...new Set(props.map((p) => p.amount))];
    let status: CombinedRowStatus;
    let after: Yen;
    if (distinct.length === 1) {
      status = "agreed";
      after = distinct[0]!;
    } else {
      const res = resolutions[key];
      const chosen =
        res === undefined
          ? undefined
          : "method" in res
            ? props.find((p) => p.method === res.method)?.amount
            : res.amount >= 0
              ? res.amount
              : undefined;
      if (res !== undefined && chosen === undefined) {
        issues.push({
          code: "invalid_resolution",
          message: "Giá trị đã chọn không hợp lệ. Chọn lại giá trị áp dụng.",
          path: key,
        });
      }
      if (chosen === undefined) {
        status = "conflict";
        after = before;
        issues.push({
          code: "conflict",
          message: "Hai phương pháp đang đề xuất các mức khác nhau. Chọn giá trị áp dụng.",
          path: key,
        });
      } else {
        status = "resolved";
        after = chosen;
      }
    }
    rows.push({
      key,
      target,
      kind: target.kind === "category" ? "base_limit" : "goal_hold",
      before,
      after,
      delta: yen(after - before),
      status,
      contributors: props.map((p) => ({ method: p.method, amount: p.amount, source: p.source })),
    });
  }

  const unassignedBefore = computeUnassigned(state).amount;
  const unassignedAfter = yen(unassignedBefore - sumYen(rows.map((r) => r.delta)));
  // Chỉ chặn khi kế hoạch làm thiếu nguồn thêm: kế hoạch chỉ giảm phân bổ (ví dụ kỳ tương lai
  // chưa có lương) vẫn áp dụng được dù chưa phân bổ còn âm.
  if (unassignedAfter < 0 && unassignedAfter < unassignedBefore) {
    issues.push({
      code: "over_source",
      message: `Nguồn thiếu ${stateMoney(state, -unassignedAfter)}. Giảm số phân bổ hoặc xem lại nguồn thu.`,
    });
  }
  if (
    state.periodStatus === "closed" &&
    rows.some((r) => r.kind === "base_limit" && r.delta !== 0)
  ) {
    issues.push({
      code: "period_closed",
      message: "Kỳ này đã chốt. Mở Ngân sách để tạo điều chỉnh có lý do.",
    });
  }
  const blocking = issues.some((i) => i.code !== "method_issue");
  const changed = rows.filter((r) => r.delta !== 0);
  const operations: PlanOperation[] = blocking
    ? []
    : changed.map((r) =>
        r.target.kind === "category"
          ? { kind: "set_base_limit", categoryId: r.target.categoryId, from: r.before, to: r.after }
          : { kind: "goal_hold", goalId: r.target.goalId, amount: r.delta },
      );
  return {
    rows,
    unassignedBefore,
    unassignedAfter,
    changedCount: changed.length,
    issues,
    canApply: !blocking,
    operations,
    requiresPeriodCreation: state.periodStatus === "not_created",
  };
}

/**
 * Áp kế hoạch đã gộp lên trạng thái (thuần, trả bản mới) để kiểm tra/hiện "sau". Dùng trong test
 * bất biến và cho UI xem trước tiếp một phương pháp khác trên kết quả.
 */
export function applyPlanToState(
  state: PlanningBudgetState,
  plan: Pick<CombinedPlan, "rows">,
): PlanningBudgetState {
  const categories = state.categories.map((c) => ({ ...c }));
  const goals = state.goals.map((g) => ({ ...g }));
  for (const r of plan.rows) {
    if (r.delta === 0) continue;
    if (r.target.kind === "category") {
      const id = r.target.categoryId;
      const c = categories.find((x) => x.categoryId === id);
      if (c) c.base = r.after;
      else categories.push({ categoryId: id, base: r.after });
    } else {
      const id = r.target.goalId;
      const g = goals.find((x) => x.goalId === id);
      if (g) {
        g.heldThisPeriod = r.after;
        g.totalHeld = yen(g.totalHeld + r.delta);
      } else {
        goals.push({ goalId: id, heldThisPeriod: r.after, totalHeld: r.after });
      }
    }
  }
  return { ...state, categories, goals };
}
