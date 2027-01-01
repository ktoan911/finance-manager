import "server-only";
import {
  archiveCategoryInputSchema,
  createCategoryInputSchema,
  createTransactionInputSchema,
  createTransferInputSchema,
  deleteTransactionInputSchema,
  setBaseAllocationsInputSchema,
  SPENDING_GROUPS,
  transferBudgetInputSchema,
  updateCategoryInputSchema,
  updateTransactionInputSchema,
} from "@/contracts";
import {
  createGoalInputSchema,
  holdToGoalInputSchema,
  updateGoalInputSchema,
} from "@/contracts/wave2/goals";
import { RECURRING_KINDS } from "@/contracts/wave2/enums";
import {
  createRecurringRuleInputSchema,
  endRecurringRuleInputSchema,
  pauseRecurringRuleInputSchema,
  recurrenceFrequencySchema,
} from "@/contracts/wave2/recurring";
import { ADVISOR_VARIANTS, applyAllocationPlanInputSchema } from "@/contracts/advisor";
import type { ProposalEditOptions } from "@/contracts/assistant";
import { getLatestMonthlyReview } from "@/server/queries/advisor";
import { frequencyText } from "@/server/repo/recurring-views";
import { getTransaction } from "@/server/queries/transactions";
import { planRequestFrom, runPlan } from "./advice";
import { findCategory } from "./refs";
import {
  proposeAdvisorSettings,
  proposeMonthPlan,
  transferBetweenJars,
  undoAdvisorAction,
  undoJarTransfer,
} from "./write-tools-plan";
import {
  archiveLoan,
  createLoan,
  deleteLoan,
  recordLoanPayment,
  restoreLoan,
  settleLoan,
  updateLoan,
  writeOffLoan,
} from "./write-tools-loans";
import { recordRemitDetails, recordRemittance } from "./write-tools-remit";
import {
  adjustBudget,
  advanceBudget,
  archiveGoal,
  cancelPlannedItem,
  changeRecurring,
  closePeriod,
  createPlannedItem,
  matchPlannedItem,
  modifyOccurrence,
  proposeSettings,
  proposeShare,
  recordOccurrencePaid,
  releaseFromGoal,
  resumeRecurring,
  setAutoRecord,
  reverseMovement,
  skipOccurrence,
  updatePlannedItem,
  updateTransfer,
} from "./write-tools-ext";
import {
  account,
  category,
  check,
  currentPeriodStart,
  goal,
  money,
  optCategory,
  optStr,
  recurringRule,
  str,
} from "./write-helpers";
import {
  ToolArgumentError,
  type AssistantContext,
  type ProposeFn,
  type WriteTool,
} from "./tool-types";

const TYPE_LABEL = { income: "thu", expense: "chi", refund: "hoàn tiền" } as const;
const SPENDING_GROUP_LABEL: Record<(typeof SPENDING_GROUPS)[number], string> = {
  fixed: "Cố định",
  essential: "Thiết yếu",
  flexible: "Linh hoạt",
  one_off: "Một lần",
};

interface SplitArg {
  categoryId: string;
  amount: number;
  note?: string | null;
}

/** Dòng tách: `splits` hoặc rút gọn một `categoryId`. Nhận mã c…, id hoặc tên danh mục. */
function splitsFrom(
  ctx: AssistantContext,
  args: Record<string, unknown>,
  amount: unknown,
): SplitArg[] {
  const resolve = (v: unknown) => findCategory(ctx, v)?.id ?? String(v ?? "");
  if (Array.isArray(args.splits) && args.splits.length > 0) {
    return args.splits.map((raw) => {
      const s = raw as Record<string, unknown>;
      return {
        categoryId: resolve(s.categoryId),
        amount: s.amount as number,
        ...(optStr(s.note) ? { note: optStr(s.note) } : {}),
      };
    });
  }
  if (typeof args.categoryId === "string") {
    return [{ categoryId: resolve(args.categoryId), amount: amount as number }];
  }
  throw new ToolArgumentError("Cần categoryId hoặc splits (danh sách dòng theo danh mục)");
}

function splitLines(
  ctx: AssistantContext,
  splits: SplitArg[],
  kind: "expense" | "income",
): string[] {
  return splits.map((s) => {
    const c = category(ctx, s.categoryId, "splits.categoryId");
    if (c.kind !== kind) {
      throw new ToolArgumentError(
        `"${c.name}" là danh mục ${c.kind === "income" ? "thu" : "chi"}, không dùng cho khoản ${kind === "income" ? "thu" : "chi"} này`,
      );
    }
    return `• ${c.name}: ${money(ctx, s.amount)}${s.note ? ` (${s.note})` : ""}`;
  });
}

/** UX #15: lựa chọn để sửa thẻ giao dịch (tài khoản đang dùng, danh mục cùng loại). */
function transactionEditOptions(
  ctx: AssistantContext,
  type: "expense" | "income" | "refund",
): ProposalEditOptions {
  const kind = type === "income" ? "income" : "expense";
  return {
    kind: "transaction",
    accounts: ctx.accounts.filter((a) => !a.archived).map((a) => ({ id: a.id, name: a.name })),
    categories: ctx.categories
      .filter((c) => !c.archived && c.kind === kind)
      .map((c) => ({ id: c.id, name: c.name })),
  };
}

/* ------------------------------------------------------------- giao dịch */

export const proposeCreateTransaction: ProposeFn = async (args, ctx) => {
  // D45: app không ghi hoàn tiền nữa (tiền hoàn về: ghi khoản thu).
  const type = (["expense", "income"] as const).find((t) => t === args.type);
  if (!type) throw new ToolArgumentError("type phải là expense hoặc income");
  const acc = account(ctx, args.accountId);
  const splits = splitsFrom(ctx, args, args.amount);
  const lines = splitLines(ctx, splits, type);
  const input = check(
    createTransactionInputSchema,
    {
      type,
      moneyEpoch: ctx.moneyEpoch,
      date: optStr(args.date) ?? ctx.today,
      accountId: acc.id,
      amount: args.amount,
      splits,
      merchant: optStr(args.merchant) ?? null,
      note: optStr(args.note) ?? null,
    },
    true,
  );
  const merchant = optStr(args.merchant);
  return {
    kind: "createTransaction",
    edit: transactionEditOptions(ctx, type),
    title: `Thêm ${TYPE_LABEL[type]} ${money(ctx, args.amount)}${merchant ? ` · ${merchant}` : ""}`,
    details: [`Ngày ${String(input.date)} · ${acc.name}`, ...lines],
    input,
  };
};

const updateTransaction: ProposeFn = async (args, ctx) => {
  const current = await getTransaction(str(args.id, "id"));
  if (!current) throw new ToolArgumentError("Không tìm thấy giao dịch này");
  if (current.type === "transfer" || current.type === "adjustment") {
    throw new ToolArgumentError("Chỉ sửa được giao dịch thu/chi/hoàn tiền bằng trợ lý");
  }
  const amount = typeof args.amount === "number" ? args.amount : current.amount;
  let splits: { id?: string; categoryId: string; amount: number; note?: string | null }[];
  if (Array.isArray(args.splits) || typeof args.categoryId === "string") {
    splits = splitsFrom(ctx, args, amount).map((s, i) => {
      const old = current.splits[i];
      return old && old.category.id === s.categoryId ? { ...s, id: old.id } : s;
    });
  } else if (current.splits.length === 1 && current.splits[0]) {
    const only = current.splits[0];
    splits = [{ id: only.id, categoryId: only.category.id, amount, note: only.note }];
  } else if (amount === current.amount) {
    splits = current.splits.map((s) => ({
      id: s.id,
      categoryId: s.category.id,
      amount: s.amount,
      note: s.note,
    }));
  } else {
    throw new ToolArgumentError("Giao dịch có nhiều dòng: đổi số tiền thì đưa cả splits");
  }
  const acc = account(ctx, optStr(args.accountId) ?? current.account.id);
  const lines = splitLines(ctx, splits, current.type === "income" ? "income" : "expense");
  const merchant = args.merchant === undefined ? current.merchant : (optStr(args.merchant) ?? null);
  const note = args.note === undefined ? current.note : (optStr(args.note) ?? null);
  const input = check(
    updateTransactionInputSchema,
    {
      id: current.id,
      type: current.type,
      expectedUpdatedAt: current.updatedAt,
      moneyEpoch: ctx.moneyEpoch,
      date: optStr(args.date) ?? current.date,
      accountId: acc.id,
      amount,
      splits,
      merchant,
      note,
    },
    false,
  );
  return {
    kind: "updateTransaction",
    edit: transactionEditOptions(ctx, current.type === "income" ? "income" : "expense"),
    title: `Sửa giao dịch ${current.date} · ${money(ctx, current.amount)}${current.merchant ? ` · ${current.merchant}` : ""}`,
    details: [
      `Thành: ngày ${String(input.date)} · ${acc.name} · ${money(ctx, amount)}`,
      ...lines,
      ...(merchant ? [`Cửa hàng: ${merchant}`] : []),
      ...(current.inClosedPeriod ? ["Thuộc kỳ đã chốt: sẽ tạo cờ xem lại."] : []),
    ],
    input,
  };
};

const deleteTransaction: ProposeFn = async (args, ctx) => {
  const current = await getTransaction(str(args.id, "id"));
  if (!current) throw new ToolArgumentError("Không tìm thấy giao dịch này");
  const input = check(deleteTransactionInputSchema, { id: current.id }, false);
  return {
    kind: "deleteTransaction",
    title: `Xóa giao dịch ${money(ctx, current.amount)}${current.merchant ? ` · ${current.merchant}` : ""}`,
    details: [
      `Ngày ${current.date} · ${current.account.name}`,
      ...current.splits.map((s) => `• ${s.category.name}: ${money(ctx, s.amount)}`),
      ...(current.type === "transfer" ? ["Xóa luôn phí chuyển đi kèm (nếu có)."] : []),
    ],
    input,
  };
};

const createTransfer: ProposeFn = async (args, ctx) => {
  const from = account(ctx, args.fromAccountId, "fromAccountId");
  const to = account(ctx, args.toAccountId, "toAccountId");
  const input = check(
    createTransferInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      date: optStr(args.date) ?? ctx.today,
      fromAccountId: from.id,
      toAccountId: to.id,
      amount: args.amount,
      fee: null,
      note: optStr(args.note) ?? null,
    },
    true,
  );
  return {
    kind: "createTransfer",
    title: `Chuyển ${money(ctx, args.amount)} · ${from.name} → ${to.name}`,
    details: [`Ngày ${String(input.date)}`],
    input,
  };
};

/* -------------------------------------------------------------- danh mục */

const createCategory: ProposeFn = async (args, ctx) => {
  const kind = args.kind === "income" ? "income" : "expense";
  const group = SPENDING_GROUPS.find((g) => g === args.spendingGroup);
  const input = check(
    createCategoryInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      name: str(args.name, "name"),
      kind,
      spendingGroup: kind === "expense" ? (group ?? null) : null,
      rolloverPolicy: "carry",
      defaultLimit:
        kind === "expense" && typeof args.defaultLimit === "number" ? args.defaultLimit : null,
    },
    true,
  );
  return {
    kind: "createCategory",
    title: `Tạo danh mục ${kind === "income" ? "thu" : "chi"} "${String(input.name)}"`,
    details: [
      ...(group ? [`Nhóm: ${SPENDING_GROUP_LABEL[group]}`] : []),
      ...(typeof input.defaultLimit === "number"
        ? [`Hạn mức mặc định: ${money(ctx, input.defaultLimit)}`]
        : []),
    ],
    input,
  };
};

const updateCategory: ProposeFn = async (args, ctx) => {
  const c = category(ctx, args.id, "id");
  const group = SPENDING_GROUPS.find((g) => g === args.spendingGroup);
  const input = check(
    updateCategoryInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      id: c.id,
      ...(optStr(args.name) ? { name: optStr(args.name) } : {}),
      ...(group ? { spendingGroup: group } : {}),
      ...(args.defaultLimit === null || typeof args.defaultLimit === "number"
        ? { defaultLimit: args.defaultLimit }
        : {}),
    },
    false,
  );
  return {
    kind: "updateCategory",
    title: `Sửa danh mục "${c.name}"`,
    details: [
      ...(input.name ? [`Tên mới: ${String(input.name)}`] : []),
      ...(group ? [`Nhóm: ${SPENDING_GROUP_LABEL[group]}`] : []),
      ...(input.defaultLimit === null ? ["Bỏ hạn mức mặc định"] : []),
      ...(typeof input.defaultLimit === "number"
        ? [`Hạn mức mặc định: ${money(ctx, input.defaultLimit)} (áp dụng từ kỳ tạo sau)`]
        : []),
    ],
    input,
  };
};

const archiveCategory: ProposeFn = async (args, ctx) => {
  const c = category(ctx, args.id, "id");
  const input = check(archiveCategoryInputSchema, { id: c.id, archived: true }, false);
  return {
    kind: "archiveCategory",
    title: `Lưu trữ danh mục "${c.name}"`,
    details: ["Giao dịch cũ giữ nguyên; danh mục không hiện trong lựa chọn mới."],
    input,
  };
};

/* -------------------------------------------------------------- ngân sách */

const setBudgetLimits: ProposeFn = async (args, ctx) => {
  if (!Array.isArray(args.items) || args.items.length === 0) {
    throw new ToolArgumentError("Cần items");
  }
  const items = args.items.map((raw) => {
    const it = raw as Record<string, unknown>;
    return { categoryId: category(ctx, it.categoryId, "items.categoryId").id, amount: it.amount };
  });
  const periodStart = await currentPeriodStart(args.anchor);
  const input = check(
    setBaseAllocationsInputSchema,
    { moneyEpoch: ctx.moneyEpoch, periodStart, items },
    false,
  );
  return {
    kind: "setBaseAllocations",
    title: `Đặt hạn mức ngân sách kỳ bắt đầu ${periodStart}`,
    details: items.map((it) => `• ${category(ctx, it.categoryId).name}: ${money(ctx, it.amount)}`),
    input,
  };
};

const transferBudget: ProposeFn = async (args, ctx) => {
  const from = optCategory(ctx, args.fromCategoryId, "fromCategoryId");
  const to = optCategory(ctx, args.toCategoryId, "toCategoryId");
  const periodStart = await currentPeriodStart(args.anchor);
  const input = check(
    transferBudgetInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      periodStart,
      fromCategoryId: from?.id ?? null,
      toCategoryId: to?.id ?? null,
      amount: args.amount,
      reason: optStr(args.reason) ?? "",
      dryRun: false,
    },
    true,
  );
  return {
    kind: "transferBudget",
    title: `Chuyển hạn mức ${money(ctx, args.amount)}`,
    details: [
      `${from?.name ?? "Chưa phân bổ"} → ${to?.name ?? "Chưa phân bổ"}`,
      `Kỳ bắt đầu ${periodStart}`,
    ],
    input,
  };
};

/**
 * D24a (đợt 3): áp dụng cả phương án phân bổ của bộ tính D25. Lập lại đúng phương án (cùng tham số)
 * để lấy `planHash`; khi xác nhận, `applyAllocationPlan` tính lại và so hash (lệch → CONFLICT).
 */
const applyPlan: ProposeFn = async (args, ctx) => {
  const request = await planRequestFrom(args, ctx);
  const { plan } = await runPlan(request);
  if (!plan.canApply) {
    const why = plan.targetPeriod.closed
      ? "kỳ đích đã chốt"
      : plan.income.amount <= 0
        ? "kỳ đích chưa có thu nhập"
        : (plan.notes[0] ?? "phương án không có dòng nào");
    throw new ToolArgumentError(`Không áp dụng được phương án: ${why}`);
  }
  const review = await getLatestMonthlyReview();
  const reviewPeriodStart =
    review?.status === "pending" &&
    review.plans.some(
      (p) => p.variant === plan.variant && p.targetPeriod.start === plan.targetPeriod.start,
    )
      ? review.period.start
      : undefined;
  const input = check(
    applyAllocationPlanInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      targetPeriodStart: plan.targetPeriod.start,
      variant: plan.variant,
      ...(request.desiredSavings !== undefined ? { desiredSavings: request.desiredSavings } : {}),
      priorityGoalIds: request.priorityGoalIds,
      planHash: plan.planHash,
      ...(reviewPeriodStart ? { reviewPeriodStart } : {}),
    },
    true,
  );
  const changed = plan.categories
    .filter((c) => c.deltaVsCurrent !== 0)
    .sort((a, b) => Math.abs(b.deltaVsCurrent) - Math.abs(a.deltaVsCurrent));
  const shown = changed.slice(0, 6);
  return {
    kind: "applyAllocationPlan",
    title: `Áp dụng phương án ${plan.label} · kỳ ${plan.targetPeriod.label}`,
    details: [
      `Thu nhập ${money(ctx, plan.income.amount)} · tiết kiệm ${money(ctx, plan.achievedSavings)}`,
      ...shown.map(
        (c) =>
          `• ${c.category.name}: ${c.currentLimit === null ? "chưa đặt" : money(ctx, c.currentLimit)} → ${money(ctx, c.proposed)}`,
      ),
      ...(changed.length > shown.length
        ? [`… và ${changed.length - shown.length} danh mục khác`]
        : []),
      ...plan.goals
        .filter((g) => g.proposed > 0)
        .map((g) => `• Nạp quỹ ${g.goal.name}: ${money(ctx, g.proposed)}`),
      ...(plan.feasible ? [] : plan.notes.slice(0, 1)),
    ],
    input,
  };
};

/* ------------------------------------------------------------- quỹ mục tiêu */

const createGoal: ProposeFn = async (args, ctx) => {
  const input = check(
    createGoalInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      name: str(args.name, "name"),
      targetAmount: args.targetAmount,
      targetDate: optStr(args.targetDate) ?? null,
      note: optStr(args.note) ?? null,
    },
    false,
  );
  return {
    kind: "createGoal",
    title: `Tạo quỹ "${String(input.name)}" · mục tiêu ${money(ctx, args.targetAmount)}`,
    details: input.targetDate ? [`Hạn: ${String(input.targetDate)}`] : [],
    input,
  };
};

const updateGoal: ProposeFn = async (args, ctx) => {
  const g = goal(ctx, args.id);
  const input = check(
    updateGoalInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      id: g.id,
      ...(optStr(args.name) ? { name: optStr(args.name) } : {}),
      ...(typeof args.targetAmount === "number" ? { targetAmount: args.targetAmount } : {}),
      ...(args.targetDate === null || typeof args.targetDate === "string"
        ? { targetDate: args.targetDate === "" ? null : args.targetDate }
        : {}),
      ...(optStr(args.note) ? { note: optStr(args.note) } : {}),
    },
    false,
  );
  return {
    kind: "updateGoal",
    title: `Sửa quỹ "${g.name}"`,
    details: [
      ...(input.name ? [`Tên mới: ${String(input.name)}`] : []),
      ...(typeof input.targetAmount === "number"
        ? [`Mục tiêu: ${money(ctx, input.targetAmount)}`]
        : []),
      ...(input.targetDate === null ? ["Bỏ hạn"] : []),
      ...(typeof input.targetDate === "string" ? [`Hạn: ${input.targetDate}`] : []),
    ],
    input,
  };
};

const holdToGoal: ProposeFn = async (args, ctx) => {
  const g = goal(ctx, args.id ?? args.goalId);
  const from = optCategory(ctx, args.fromCategoryId, "fromCategoryId");
  const periodStart = await currentPeriodStart(args.anchor);
  const input = check(
    holdToGoalInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      goalId: g.id,
      periodStart,
      fromCategoryId: from?.id ?? null,
      amount: args.amount,
      reason: optStr(args.reason) ?? "",
      dryRun: false,
    },
    true,
  );
  return {
    kind: "holdToGoal",
    title: `Nạp ${money(ctx, args.amount)} vào quỹ "${g.name}"`,
    details: [`Từ: ${from?.name ?? "Chưa phân bổ"} · kỳ bắt đầu ${periodStart}`],
    input,
  };
};

/* -------------------------------------------------------------- định kỳ */

const createRecurring: ProposeFn = async (args, ctx) => {
  const acc = account(ctx, args.accountId);
  const cat = args.categoryId ? category(ctx, args.categoryId) : null;
  const input = check(
    createRecurringRuleInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      kind: args.kind,
      name: str(args.name, "name"),
      amount: args.amount,
      accountId: acc.id,
      categoryId: cat?.id ?? null,
      frequency: args.frequency,
      startDate: optStr(args.startDate) ?? optStr(args.date) ?? ctx.today,
      endDate: optStr(args.endDate) ?? null,
      autoConfirm: false,
      note: optStr(args.note) ?? null,
    },
    true,
  );
  return {
    kind: "createRecurringRule",
    title: `Tạo lịch định kỳ "${String(input.name)}" · ${money(ctx, args.amount)}`,
    details: [
      `${acc.name}${cat ? ` · ${cat.name}` : ""}`,
      `Lặp: ${frequencyText(recurrenceFrequencySchema.parse(args.frequency))} · từ ${String(input.startDate)}`,
      ...(cat?.kind === "expense" ? ["Đến hạn app tự ghi khoản chi và trừ ngân sách."] : []),
    ],
    input,
  };
};

const pauseRecurring: ProposeFn = async (args, ctx) => {
  const rule = await recurringRule(args.id ?? args.ruleId);
  const input = check(
    pauseRecurringRuleInputSchema,
    { ruleId: rule.id, from: optStr(args.date) ?? optStr(args.from) ?? ctx.today },
    false,
  );
  return {
    kind: "pauseRecurringRule",
    title: `Tạm dừng lịch "${rule.name}"`,
    details: [`Từ ngày ${String(input.from)}`],
    input,
  };
};

const endRecurring: ProposeFn = async (args) => {
  const rule = await recurringRule(args.id ?? args.ruleId);
  const input = check(
    endRecurringRuleInputSchema,
    { ruleId: rule.id, endDate: str(optStr(args.endDate) ?? args.date, "endDate") },
    false,
  );
  return {
    kind: "endRecurringRule",
    title: `Kết thúc lịch "${rule.name}"`,
    details: [`Ngày cuối: ${String(input.endDate)}`],
    input,
  };
};

/* ---------------------------------------------------------------- công cụ */

const S = { type: "string" } as const;
const I = { type: "integer" } as const;
const NULLABLE_S = { type: ["string", "null"] } as const;
const action = (values: string[]) => ({ type: "string", enum: values });

export const WRITE_TOOLS: WriteTool[] = [
  {
    kind: "write",
    name: "propose_transaction",
    description:
      "Thêm/sửa/xóa giao dịch thu, chi (không có hoàn tiền). Hóa đơn nhiều loại món: splits theo danh mục. " +
      "update: chỉ trường cần đổi.",
    parameters: {
      type: "object",
      properties: {
        action: action(["create", "update", "delete"]),
        id: { type: "string", description: "update/delete" },
        type: { type: "string", enum: ["expense", "income"] },
        date: S,
        accountId: S,
        amount: I,
        categoryId: S,
        splits: {
          type: "array",
          items: {
            type: "object",
            properties: { categoryId: S, amount: I, note: S },
            required: ["categoryId", "amount"],
          },
        },
        merchant: S,
        note: S,
      },
      required: ["action"],
    },
    actions: {
      create: { proposalKind: "createTransaction", propose: proposeCreateTransaction },
      update: { proposalKind: "updateTransaction", propose: updateTransaction },
      delete: { proposalKind: "deleteTransaction", propose: deleteTransaction },
    },
  },
  {
    kind: "write",
    name: "propose_transfer",
    description: "Chuyển tiền giữa hai tài khoản (rút tiền mặt, nạp ví, trả thẻ…). update: cần id.",
    parameters: {
      type: "object",
      properties: {
        action: action(["create", "update"]),
        id: S,
        fromAccountId: S,
        toAccountId: S,
        amount: I,
        date: S,
        note: S,
      },
    },
    defaultAction: "create",
    actions: {
      create: { proposalKind: "createTransfer", propose: createTransfer },
      update: { proposalKind: "updateTransfer", propose: updateTransfer },
    },
  },
  {
    kind: "write",
    name: "propose_category",
    description: "Tạo/sửa/lưu trữ danh mục. defaultLimit: hạn mức mỗi kỳ, null = bỏ.",
    parameters: {
      type: "object",
      properties: {
        action: action(["create", "update", "archive"]),
        id: S,
        name: S,
        kind: { type: "string", enum: ["expense", "income"] },
        spendingGroup: { type: "string", enum: [...SPENDING_GROUPS] },
        defaultLimit: { type: ["integer", "null"] },
      },
      required: ["action"],
    },
    actions: {
      create: { proposalKind: "createCategory", propose: createCategory },
      update: { proposalKind: "updateCategory", propose: updateCategory },
      archive: { proposalKind: "archiveCategory", propose: archiveCategory },
    },
  },
  {
    kind: "write",
    name: "propose_budget",
    description:
      "Ngân sách kỳ của anchor. set_limits: items; transfer: from→to (null = Chưa phân bổ); " +
      "apply_plan: như get_advice; adjust: ±amount; advance: ứng kỳ sau; close; reverse: id; " +
      "month_plan: khoản cần dùng items (amount tối đa), anchor this/next = tháng này/sau.",
    parameters: {
      type: "object",
      properties: {
        action: action([
          "set_limits",
          "transfer",
          "apply_plan",
          "adjust",
          "advance",
          "close",
          "reverse",
          "month_plan",
          "undo_ai",
        ]),
        anchor: S,
        id: S,
        categoryId: NULLABLE_S,
        items: {
          type: "array",
          items: {
            type: "object",
            properties: { name: S, categoryId: S, amount: I },
            required: ["amount"],
          },
        },
        fromCategoryId: NULLABLE_S,
        toCategoryId: NULLABLE_S,
        amount: I,
        reason: S,
        variant: { type: "string", enum: [...ADVISOR_VARIANTS] },
        savings: I,
        goalIds: { type: "array", items: S },
      },
      required: ["action"],
    },
    actions: {
      set_limits: { proposalKind: "setBaseAllocations", propose: setBudgetLimits },
      transfer: { proposalKind: "transferBudget", propose: transferBudget },
      apply_plan: { proposalKind: "applyAllocationPlan", propose: applyPlan },
      adjust: { proposalKind: "adjustBudget", propose: adjustBudget },
      advance: { proposalKind: "advanceBudget", propose: advanceBudget },
      close: { proposalKind: "closePeriod", propose: closePeriod },
      reverse: { proposalKind: "reverseMovement", propose: reverseMovement },
      month_plan: { proposalKind: "savePeriodPlan", propose: proposeMonthPlan },
      undo_ai: { proposalKind: "undoAdvisorAction", propose: undoAdvisorAction },
    },
  },
  {
    kind: "write",
    name: "propose_goal",
    description:
      "Quỹ mục tiêu. create/update (targetDate null = bỏ hạn); hold: nạp amount vào quỹ id " +
      "(mặc định từ Chưa phân bổ); release: rút về Chưa phân bổ; archive.",
    parameters: {
      type: "object",
      properties: {
        action: action(["create", "update", "hold", "release", "archive"]),
        id: S,
        name: S,
        targetAmount: I,
        targetDate: NULLABLE_S,
        note: S,
        amount: I,
        fromCategoryId: NULLABLE_S,
        anchor: S,
        reason: S,
      },
      required: ["action"],
    },
    actions: {
      create: { proposalKind: "createGoal", propose: createGoal },
      update: { proposalKind: "updateGoal", propose: updateGoal },
      hold: { proposalKind: "holdToGoal", propose: holdToGoal },
      release: { proposalKind: "releaseFromGoal", propose: releaseFromGoal },
      archive: { proposalKind: "archiveGoal", propose: archiveGoal },
    },
  },
  {
    kind: "write",
    name: "propose_recurring",
    description:
      "Lịch định kỳ (id từ lookup). create: frequency kind monthly(dayOfMonth)|weekly(weekday " +
      "1-7)|yearly(month,dayOfMonth)|payday. pause/resume từ date; end: endDate; skip/modify_once/" +
      "paid (đã trả): date = ngày gốc; auto_record: on; change_amount: từ lần tới.",
    parameters: {
      type: "object",
      properties: {
        action: action([
          "create",
          "pause",
          "resume",
          "end",
          "skip",
          "modify_once",
          "paid",
          "auto_record",
          "change_amount",
        ]),
        id: S,
        kind: { type: "string", enum: [...RECURRING_KINDS] },
        name: S,
        amount: I,
        accountId: S,
        categoryId: S,
        frequency: { type: "object" },
        startDate: S,
        endDate: S,
        date: S,
        newDate: S,
        on: { type: "boolean" },
        note: S,
      },
      required: ["action"],
    },
    actions: {
      create: { proposalKind: "createRecurringRule", propose: createRecurring },
      pause: { proposalKind: "pauseRecurringRule", propose: pauseRecurring },
      resume: { proposalKind: "resumeRecurringRule", propose: resumeRecurring },
      end: { proposalKind: "endRecurringRule", propose: endRecurring },
      skip: { proposalKind: "skipOccurrence", propose: skipOccurrence },
      modify_once: { proposalKind: "modifyOccurrence", propose: modifyOccurrence },
      paid: { proposalKind: "recordRecurringOccurrence", propose: recordOccurrencePaid },
      auto_record: { proposalKind: "setRecurringAutoRecord", propose: setAutoRecord },
      change_amount: { proposalKind: "changeRecurringAmount", propose: changeRecurring },
    },
  },
  {
    kind: "write",
    name: "propose_plan_item",
    description:
      "Thu/chi dự kiến CÓ NGÀY cụ thể (dòng tiền; không ngày → month_plan). update/cancel: id " +
      "từ get_cashflow; match: id với transactionId.",
    parameters: {
      type: "object",
      properties: {
        action: action(["create", "update", "cancel", "match"]),
        id: S,
        date: S,
        direction: { type: "string", enum: ["in", "out"] },
        amount: I,
        accountId: S,
        categoryId: S,
        label: S,
        note: S,
        confirmed: { type: "boolean" },
        transactionId: S,
        remainder: { type: "string", enum: ["keep", "close"] },
      },
      required: ["action"],
    },
    actions: {
      create: { proposalKind: "createPlannedItem", propose: createPlannedItem },
      update: { proposalKind: "updatePlannedItem", propose: updatePlannedItem },
      cancel: { proposalKind: "cancelPlannedItem", propose: cancelPlannedItem },
      match: { proposalKind: "matchPlannedItem", propose: matchPlannedItem },
    },
  },
  {
    kind: "write",
    name: "propose_share",
    description:
      "Chia tiền hoặc chi hộ một giao dịch chi; people bỏ amount thì chia đều; nhiều dòng thì " +
      "nêu categoryId.",
    parameters: {
      type: "object",
      properties: {
        transactionId: S,
        categoryId: S,
        kind: { type: "string", enum: ["split", "paid_for_others"] },
        myShare: I,
        people: {
          type: "array",
          items: { type: "object", properties: { name: S, amount: I }, required: ["name"] },
        },
        note: S,
      },
      required: ["transactionId", "people"],
    },
    actions: { create: { proposalKind: "upsertCostShare", propose: proposeShare } },
  },
  {
    kind: "write",
    name: "propose_settings",
    description:
      "Đổi cài đặt (ngày lương, kiểu kỳ, dự phòng, dự báo); ai: bật/tắt AI tự phân bổ/tự bù, " +
      "danh mục giữ chuyển dư.",
    parameters: {
      type: "object",
      properties: {
        action: action(["update", "ai"]),
        payDay: I,
        budgetMode: { type: "string", enum: ["pay_period", "calendar_month"] },
        reserveAmount: I,
        forecastExtraDays: I,
        autoEnabled: { type: "boolean" },
        keepCarryCategoryIds: { type: "array", items: S },
      },
    },
    defaultAction: "update",
    actions: {
      update: { proposalKind: "updateSettings", propose: proposeSettings },
      ai: { proposalKind: "updateAdvisorSettings", propose: proposeAdvisorSettings },
    },
  },
  {
    kind: "write",
    name: "propose_jar_transfer",
    description:
      "Chuyển giữa các hũ (lookup jars): from/to = unassigned, c… hoặc g…. " +
      "undo: id = mã chuyển.",
    parameters: {
      type: "object",
      properties: {
        action: action(["transfer", "undo"]),
        from: S,
        to: S,
        amount: I,
        anchor: S,
        reason: S,
        id: S,
      },
    },
    defaultAction: "transfer",
    actions: {
      transfer: { proposalKind: "transferBetweenJars", propose: transferBetweenJars },
      undo: { proposalKind: "undoJarTransfer", propose: undoJarTransfer },
    },
  },
  {
    kind: "write",
    name: "propose_loan",
    description:
      "Vay/nợ (lent: cho mượn, borrowed: mình vay; opening: có từ trước, hoặc cho mượn bằng tiền ngoài app; chưa rõ thì hỏi). pay; settle: trả hết; " +
      "write_off: không đòi được/được miễn; delete: nhập nhầm. Khoản: id/person.",
    parameters: {
      type: "object",
      properties: {
        action: action([
          "create",
          "pay",
          "settle",
          "update",
          "archive",
          "write_off",
          "delete",
          "restore",
        ]),
        id: S,
        direction: { type: "string", enum: ["lent", "borrowed"] },
        person: S,
        org: { type: "boolean" },
        amount: I,
        interest: I,
        date: S,
        dueDate: NULLABLE_S,
        accountId: S,
        opening: { type: "boolean" },
        note: S,
      },
      required: ["action"],
    },
    actions: {
      create: { proposalKind: "createLoan", propose: createLoan },
      pay: { proposalKind: "recordLoanPayment", propose: recordLoanPayment },
      settle: { proposalKind: "settleLoan", propose: settleLoan },
      update: { proposalKind: "updateLoan", propose: updateLoan },
      archive: { proposalKind: "archiveLoan", propose: archiveLoan },
      write_off: { proposalKind: "writeOffLoan", propose: writeOffLoan },
      delete: { proposalKind: "deleteLoan", propose: deleteLoan },
      restore: { proposalKind: "restoreLoan", propose: restoreLoan },
    },
  },
  {
    kind: "write",
    name: "propose_remit",
    description:
      "Gửi tiền về nhà. record: ghi lần ĐÃ chuyển (serviceRate = ₫/¥ lúc gửi, hoặc receivedVnd); " +
      "details: bổ sung cho lần đã ghi (id từ lookup remit). recipient = tên người nhận.",
    parameters: {
      type: "object",
      properties: {
        action: action(["record", "details"]),
        id: S,
        amount: I,
        date: S,
        accountId: S,
        recipient: S,
        service: S,
        serviceRate: { type: "number" },
        receivedVnd: I,
        receiptOk: { type: "boolean" },
        withFee: { type: "boolean" },
      },
    },
    defaultAction: "record",
    actions: {
      record: { proposalKind: "recordRemittance", propose: recordRemittance },
      details: { proposalKind: "recordRemitDetails", propose: recordRemitDetails },
    },
  },
];

/** Chọn action của công cụ ghi; công cụ một action thì bỏ trống được. */
export function resolveWriteAction(tool: WriteTool, args: Record<string, unknown>) {
  const names = Object.keys(tool.actions);
  const name =
    typeof args.action === "string"
      ? args.action
      : names.length === 1
        ? names[0]
        : tool.defaultAction;
  const found = name ? tool.actions[name] : undefined;
  if (!found) throw new ToolArgumentError(`action phải là: ${names.join(", ")}`);
  return found;
}
