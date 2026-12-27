import "server-only";
import {
  adjustBudgetInputSchema,
  advanceBudgetInputSchema,
  BUDGET_MODES,
  cancelPlannedItemInputSchema,
  closePeriodInputSchema,
  createPlannedItemInputSchema,
  matchPlannedItemInputSchema,
  reverseMovementInputSchema,
  updatePlannedItemInputSchema,
  updateSettingsInputSchema,
  updateTransferInputSchema,
} from "@/contracts";
import { archiveGoalInputSchema, releaseFromGoalInputSchema } from "@/contracts/wave2/goals";
import {
  modifyOccurrenceInputSchema,
  occurrenceRefInputSchema,
  resumeRecurringRuleInputSchema,
  changeRecurringAmountInputSchema,
  recordOccurrenceInputSchema,
  setRecurringAutoRecordInputSchema,
} from "@/contracts/wave2/recurring";
import { upsertCostShareInputSchema } from "@/contracts/wave3/sharing";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getCashflow } from "@/server/queries/cashflow";
import { getPeopleBalances } from "@/server/queries/sharing";
import { getTransaction } from "@/server/queries/transactions";
import { ToolArgumentError, type ProposeFn } from "./tool-types";
import {
  account,
  assertOccurrence,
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

/**
 * D24a parity (UX #14, báo cáo mục 5): các thao tác ghi thêm cho trợ lý, gộp vào `propose_*` đang
 * có hoặc vài công cụ mới. Mỗi hàm chỉ dựng đề xuất (kiểm bằng đúng schema Zod của action đích);
 * người dùng bấm Xác nhận thì `executeAssistantProposal` mới gọi action.
 */

const int = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) ? v : undefined;

/* ------------------------------------------------------------------ chuyển */

export const updateTransfer: ProposeFn = async (args, ctx) => {
  const current = await getTransaction(str(args.id, "id"));
  if (!current || current.type !== "transfer" || !current.toAccount)
    throw new ToolArgumentError(
      "Không tìm thấy giao dịch chuyển này (lấy id bằng list_transactions)",
    );
  const from = account(ctx, optStr(args.fromAccountId) ?? current.account.id, "fromAccountId");
  const to = account(ctx, optStr(args.toAccountId) ?? current.toAccount.id, "toAccountId");
  const amount = int(args.amount) ?? current.amount;
  const date = optStr(args.date) ?? current.date;
  const input = check(
    updateTransferInputSchema,
    {
      id: current.id,
      expectedUpdatedAt: current.updatedAt,
      moneyEpoch: ctx.moneyEpoch,
      date,
      fromAccountId: from.id,
      toAccountId: to.id,
      amount,
      fee: current.fee
        ? {
            amount: current.fee.amount,
            categoryId: current.fee.category.id,
            accountId: current.fee.account.id,
          }
        : null,
      note: args.note === undefined ? current.note : (optStr(args.note) ?? null),
    },
    false,
  );
  return {
    kind: "updateTransfer",
    title: `Sửa chuyển ${current.date} · ${money(ctx, current.amount)}`,
    details: [`Thành: ngày ${date} · ${from.name} → ${to.name} · ${money(ctx, amount)}`],
    input,
  };
};

/* --------------------------------------------------------------- ngân sách */

export const adjustBudget: ProposeFn = async (args, ctx) => {
  const delta = int(args.amount);
  if (!delta) throw new ToolArgumentError("amount là số điều chỉnh khác 0 (âm = giảm)");
  const cat = optCategory(ctx, args.categoryId, "categoryId");
  const periodStart = await currentPeriodStart(args.anchor);
  const input = check(
    adjustBudgetInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      periodStart,
      categoryId: cat?.id ?? null,
      delta,
      reason: optStr(args.reason) ?? "",
    },
    true,
  );
  return {
    kind: "adjustBudget",
    title: `Điều chỉnh hạn mức ${cat?.name ?? "Chưa phân bổ"} ${delta > 0 ? "+" : "−"}${money(ctx, Math.abs(delta))}`,
    details: [`Kỳ bắt đầu ${periodStart}`, `Lý do: ${String(input.reason)}`],
    input,
  };
};

export const advanceBudget: ProposeFn = async (args, ctx) => {
  const cat = category(ctx, args.categoryId);
  const vm = await getBudgetPeriod({ anchor: optStr(args.anchor) });
  if (vm.period.status === "not_created")
    throw new ToolArgumentError(`Kỳ ${vm.period.label} chưa thiết lập ngân sách`);
  const input = check(
    advanceBudgetInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      toPeriodStart: vm.period.start,
      toCategoryId: cat.id,
      fromPeriodStart: vm.nextPeriod.start,
      fromCategoryId: cat.id,
      amount: args.amount,
      reason: optStr(args.reason) ?? "",
      dryRun: false,
    },
    true,
  );
  return {
    kind: "advanceBudget",
    title: `Ứng ${money(ctx, args.amount)} cho ${cat.name} từ kỳ sau`,
    details: [`Kỳ này ${vm.period.label} · trừ vào kỳ ${vm.nextPeriod.label}`],
    input,
  };
};

export const closePeriod: ProposeFn = async (args, ctx) => {
  const vm = await getBudgetPeriod({ anchor: optStr(args.anchor) });
  if (vm.period.status === "not_created")
    throw new ToolArgumentError(`Kỳ ${vm.period.label} chưa thiết lập ngân sách`);
  if (!vm.closing.canClose)
    throw new ToolArgumentError(
      `Chưa chốt được kỳ: ${vm.closing.blockers.join("; ") || "đã chốt"}`,
    );
  const input = check(
    closePeriodInputSchema,
    { periodStart: vm.period.start, dryRun: false },
    false,
  );
  return {
    kind: "closePeriod",
    title: `Chốt kỳ ${vm.period.label}`,
    details: vm.closing.rolloverPreview
      .slice(0, 6)
      .map((r) => `• ${r.category.name}: ${money(ctx, r.amount)} → ${r.destinationLabel}`),
    input,
  };
};

export const reverseMovement: ProposeFn = async (args, ctx) => {
  const id = str(args.id, "id");
  const vm = await getBudgetPeriod({ anchor: optStr(args.anchor) });
  const m = vm.movements.find((x) => x.id === id);
  if (!m) throw new ToolArgumentError("Không tìm thấy khoản phân bổ này (lấy id bằng get_budget)");
  if (!m.canReverse) throw new ToolArgumentError("Khoản này đã đảo hoặc không đảo được");
  const input = check(
    reverseMovementInputSchema,
    { movementId: m.id, reason: optStr(args.reason) ?? "" },
    true,
  );
  const side = (s: typeof m.from) => s?.category?.name ?? s?.goal?.name ?? "Chưa phân bổ";
  return {
    kind: "reverseMovement",
    title: `Đảo khoản ${money(ctx, m.amount)} · ${side(m.from)} → ${side(m.to)}`,
    details: [m.reason ? `Lý do gốc: ${m.reason}` : "Tạo khoản đảo ngược, giữ lịch sử"],
    input,
  };
};

/* -------------------------------------------------------------- quỹ mục tiêu */

export const releaseFromGoal: ProposeFn = async (args, ctx) => {
  const g = goal(ctx, args.id ?? args.goalId);
  const periodStart = await currentPeriodStart(args.anchor);
  const input = check(
    releaseFromGoalInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      goalId: g.id,
      periodStart,
      amount: args.amount,
      reason: optStr(args.reason) ?? "",
      dryRun: false,
    },
    true,
  );
  return {
    kind: "releaseFromGoal",
    title: `Rút ${money(ctx, args.amount)} từ quỹ "${g.name}"`,
    details: [`Về Chưa phân bổ của kỳ bắt đầu ${periodStart}`],
    input,
  };
};

export const archiveGoal: ProposeFn = async (args, ctx) => {
  const g = goal(ctx, args.id);
  const input = check(archiveGoalInputSchema, { id: g.id, archived: true }, false);
  return {
    kind: "archiveGoal",
    title: `Lưu trữ quỹ "${g.name}"`,
    details: ["Quỹ ẩn khỏi danh sách đang dùng; lịch sử giữ nguyên."],
    input,
  };
};

/* --------------------------------------------------------------- định kỳ */

export const resumeRecurring: ProposeFn = async (args, ctx) => {
  const rule = await recurringRule(args.id ?? args.ruleId);
  const input = check(
    resumeRecurringRuleInputSchema,
    { ruleId: rule.id, from: optStr(args.date) ?? ctx.today },
    false,
  );
  return {
    kind: "resumeRecurringRule",
    title: `Tiếp tục lịch "${rule.name}"`,
    details: [`Từ ngày ${String(input.from)}`],
    input,
  };
};

export const skipOccurrence: ProposeFn = async (args) => {
  const rule = await recurringRule(args.id ?? args.ruleId);
  const input = check(
    occurrenceRefInputSchema,
    { ruleId: rule.id, originalDate: str(args.date, "date (ngày gốc của lần đó)") },
    false,
  );
  await assertOccurrence(rule, input.originalDate);
  return {
    kind: "skipOccurrence",
    title: `Bỏ qua lần ${String(input.originalDate)} của lịch "${rule.name}"`,
    details: ["Khoản kế hoạch lần này bị hủy; các lần khác giữ nguyên."],
    input,
  };
};

export const modifyOccurrence: ProposeFn = async (args, ctx) => {
  const rule = await recurringRule(args.id ?? args.ruleId);
  const originalDate = str(args.date, "date (ngày gốc của lần đó)");
  const changes = {
    ...(optStr(args.newDate) ? { date: optStr(args.newDate) } : {}),
    ...(int(args.amount) ? { amount: int(args.amount) } : {}),
    ...(optStr(args.accountId) ? { accountId: account(ctx, args.accountId).id } : {}),
    ...(optStr(args.note) ? { note: optStr(args.note) } : {}),
  };
  if (Object.keys(changes).length === 0)
    throw new ToolArgumentError("Cần ít nhất một thay đổi: newDate, amount, accountId hoặc note");
  const input = check(
    modifyOccurrenceInputSchema,
    { moneyEpoch: ctx.moneyEpoch, ruleId: rule.id, originalDate, ...changes },
    false,
  );
  await assertOccurrence(rule, originalDate);
  return {
    kind: "modifyOccurrence",
    title: `Sửa lần ${originalDate} của lịch "${rule.name}"`,
    details: [
      ...(changes.date ? [`Ngày mới: ${changes.date}`] : []),
      ...(changes.amount ? [`Số tiền: ${money(ctx, changes.amount)}`] : []),
      ...(changes.accountId ? [`Tài khoản: ${account(ctx, changes.accountId).name}`] : []),
      ...(changes.note ? [`Ghi chú: ${changes.note}`] : []),
    ],
    input,
  };
};

/** D54 "Đã trả": ghi giao dịch chi của một lần đến hạn và khớp luôn kế hoạch. */
export const recordOccurrencePaid: ProposeFn = async (args, ctx) => {
  const rule = await recurringRule(args.id ?? args.ruleId);
  if (rule.direction !== "out") throw new ToolArgumentError("Chỉ ghi được khoản chi định kỳ");
  const wanted = optStr(args.date);
  const open = rule.upcoming.filter((u) => u.status === "scheduled" || u.status === "modified");
  const occ = wanted
    ? rule.upcoming.find((u) => u.originalDate === wanted || u.date === wanted)
    : open[0];
  if (occ?.status === "matched") throw new ToolArgumentError("Lần này đã ghi rồi");
  const originalDate = occ?.originalDate ?? wanted;
  if (!originalDate) throw new ToolArgumentError("Cần date (ngày gốc của lần đã trả)");
  const amount = int(args.amount);
  const input = check(
    recordOccurrenceInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      ruleId: rule.id,
      originalDate,
      ...(amount ? { amount } : {}),
      note: optStr(args.note) ?? "",
    },
    false,
  );
  await assertOccurrence(rule, originalDate);
  return {
    kind: "recordRecurringOccurrence",
    title: `Đã trả "${rule.name}" · ${money(ctx, amount ?? occ?.amount ?? rule.amount)}`,
    details: [
      `Lần đến hạn ${originalDate} · từ ${occ?.account.name ?? rule.account.name}`,
      "Ghi giao dịch chi và khớp với lịch, dự báo không tính hai lần.",
    ],
    input,
  };
};

export const setAutoRecord: ProposeFn = async (args) => {
  const rule = await recurringRule(args.id ?? args.ruleId);
  if (typeof args.on !== "boolean") throw new ToolArgumentError("Cần on: true hoặc false");
  if (args.on && (rule.direction !== "out" || !rule.category))
    throw new ToolArgumentError("Chỉ lịch chi đã có danh mục mới tự ghi được");
  const input = check(setRecurringAutoRecordInputSchema, { ruleId: rule.id, on: args.on }, false);
  return {
    kind: "setRecurringAutoRecord",
    title: `${args.on ? "Bật" : "Tắt"} tự ghi lịch "${rule.name}"`,
    details: [
      args.on
        ? "8:00 sáng ngày đến hạn app tự ghi khoản chi và báo về điện thoại."
        : "App chỉ nhắc, không tự ghi khoản chi nữa.",
    ],
    input,
  };
};

export const changeRecurring: ProposeFn = async (args, ctx) => {
  const rule = await recurringRule(args.id ?? args.ruleId);
  const input = check(
    changeRecurringAmountInputSchema,
    { moneyEpoch: ctx.moneyEpoch, ruleId: rule.id, amount: args.amount },
    true,
  );
  return {
    kind: "changeRecurringAmount",
    title: `Đổi số tiền lịch "${rule.name}"`,
    details: [
      `${money(ctx, rule.amount)} → ${money(ctx, args.amount)} từ lần đến hạn kế tiếp`,
      "Các lần đã qua giữ nguyên.",
    ],
    input,
  };
};

/* ------------------------------------------------------ kế hoạch dòng tiền */

async function plannedLabel(id: string): Promise<string | null> {
  const item = (await getCashflow({})).plannedItems.find((p) => p.id === id);
  return item ? `${item.label} ${item.date}` : null;
}

export const createPlannedItem: ProposeFn = async (args, ctx) => {
  const direction = args.direction === "in" ? "in" : "out";
  const acc = account(ctx, args.accountId);
  const cat = args.categoryId ? category(ctx, args.categoryId) : null;
  const input = check(
    createPlannedItemInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      date: str(args.date, "date"),
      direction,
      amount: args.amount,
      accountId: acc.id,
      categoryId: cat?.id ?? null,
      label: str(args.label, "label"),
      note: optStr(args.note) ?? null,
      confirmed: direction === "in" && args.confirmed === true,
    },
    true,
  );
  return {
    kind: "createPlannedItem",
    title: `Kế hoạch ${direction === "in" ? "thu" : "chi"} ${money(ctx, args.amount)} · ${String(input.label)}`,
    details: [`Ngày ${String(input.date)} · ${acc.name}${cat ? ` · ${cat.name}` : ""}`],
    input,
  };
};

export const updatePlannedItem: ProposeFn = async (args, ctx) => {
  const id = str(args.id, "id");
  const changes = {
    ...(optStr(args.date) ? { date: optStr(args.date) } : {}),
    ...(args.direction === "in" || args.direction === "out" ? { direction: args.direction } : {}),
    ...(int(args.amount) ? { amount: int(args.amount) } : {}),
    ...(optStr(args.accountId) ? { accountId: account(ctx, args.accountId).id } : {}),
    ...(optStr(args.categoryId) ? { categoryId: category(ctx, args.categoryId).id } : {}),
    ...(optStr(args.label) ? { label: optStr(args.label) } : {}),
    ...(optStr(args.note) ? { note: optStr(args.note) } : {}),
    ...(typeof args.confirmed === "boolean" ? { confirmed: args.confirmed } : {}),
  };
  if (Object.keys(changes).length === 0) throw new ToolArgumentError("Cần ít nhất một thay đổi");
  const input = check(
    updatePlannedItemInputSchema,
    { moneyEpoch: ctx.moneyEpoch, id, ...changes },
    false,
  );
  return {
    kind: "updatePlannedItem",
    title: `Sửa khoản kế hoạch ${(await plannedLabel(id)) ?? ""}`.trim(),
    details: Object.entries(changes).map(([k, v]) =>
      k === "amount" ? `Số tiền: ${money(ctx, v)}` : `${k}: ${String(v)}`,
    ),
    input,
  };
};

export const cancelPlannedItem: ProposeFn = async (args) => {
  const id = str(args.id, "id");
  const input = check(cancelPlannedItemInputSchema, { id }, false);
  return {
    kind: "cancelPlannedItem",
    title: `Hủy khoản kế hoạch ${(await plannedLabel(id)) ?? ""}`.trim(),
    details: ["Bỏ khỏi dự báo dòng tiền."],
    input,
  };
};

export const matchPlannedItem: ProposeFn = async (args, ctx) => {
  const id = str(args.id, "id");
  const tx = await getTransaction(str(args.transactionId, "transactionId"));
  if (!tx) throw new ToolArgumentError("Không tìm thấy giao dịch (lấy id bằng list_transactions)");
  const remainder =
    args.remainder === "keep" || args.remainder === "close" ? args.remainder : undefined;
  const input = check(
    matchPlannedItemInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      plannedItemId: id,
      transactionId: tx.id,
      ...(remainder ? { remainder } : {}),
    },
    false,
  );
  return {
    kind: "matchPlannedItem",
    title:
      `Khớp kế hoạch ${(await plannedLabel(id)) ?? ""} với giao dịch ${tx.date} · ${money(ctx, tx.amount)}`.replace(
        /\s+/g,
        " ",
      ),
    details: remainder
      ? [remainder === "keep" ? "Phần còn thiếu vẫn dự kiến" : "Đã xong, bỏ phần còn lại"]
      : [],
    input,
  };
};

/* ---------------------------------------------------------------- chia tiền */

export const proposeShare: ProposeFn = async (args, ctx) => {
  const tx = await getTransaction(str(args.transactionId, "transactionId"));
  if (!tx || tx.type !== "expense")
    throw new ToolArgumentError("Chỉ chia được giao dịch chi (lấy id bằng list_transactions)");
  const wanted = optStr(args.categoryId) ? category(ctx, args.categoryId).id : null;
  const split = wanted
    ? tx.splits.find((s) => s.category.id === wanted)
    : tx.splits.length === 1
      ? tx.splits[0]
      : undefined;
  if (!split)
    throw new ToolArgumentError("Giao dịch có nhiều dòng: nêu categoryId của dòng cần chia");
  const kind = args.kind === "paid_for_others" ? "paid_for_others" : "split";
  const raw = Array.isArray(args.people) ? (args.people as Record<string, unknown>[]) : [];
  if (raw.length === 0) throw new ToolArgumentError("Cần people: [{name, amount?}]");
  const known = (await getPeopleBalances()).people.filter((p) => !p.archived);
  const total = split.amount;
  const given = raw.map((p) => int(p.amount));
  let amounts: number[];
  let myShare: number;
  if (given.every((a) => a !== undefined)) {
    amounts = given as number[];
    myShare = int(args.myShare) ?? total - amounts.reduce((n, a) => n + a, 0);
  } else {
    // Chia đều; phần lẻ dồn vào phần của bạn (chia tiền) hoặc người cuối (chi hộ).
    const n = raw.length + (kind === "split" ? 1 : 0);
    const each = Math.floor(total / n);
    amounts = raw.map(() => each);
    myShare = kind === "split" ? total - each * raw.length : 0;
    if (kind === "paid_for_others") amounts[amounts.length - 1]! += total - each * n;
  }
  const participants = raw.map((p, i) => {
    const name = str(p.name, "people.name");
    const person = known.find((k) => k.name.toLowerCase() === name.toLowerCase());
    return { ...(person ? { personId: person.id } : { newPersonName: name }), amount: amounts[i] };
  });
  const input = check(
    upsertCostShareInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      splitId: split.id,
      kind,
      myShare,
      participants,
      note: optStr(args.note) ?? null,
    },
    false,
  );
  return {
    kind: "upsertCostShare",
    title: `${kind === "split" ? "Chia" : "Chi hộ"} ${money(ctx, total)} · ${tx.merchant ?? split.category.name}`,
    details: [
      ...(kind === "split" ? [`Phần của bạn: ${money(ctx, myShare)}`] : []),
      ...participants.map(
        (p, i) =>
          `• ${raw[i]!.name as string}${"newPersonName" in p ? " (người mới)" : ""}: ${money(ctx, amounts[i])}`,
      ),
    ],
    input,
  };
};

/* ----------------------------------------------------------------- cài đặt */

export const proposeSettings: ProposeFn = async (args, ctx) => {
  const budgetMode = BUDGET_MODES.find((m) => m === args.budgetMode);
  const changes = {
    ...(int(args.payDay) ? { payDay: int(args.payDay) } : {}),
    ...(budgetMode ? { budgetMode } : {}),
    ...(int(args.reserveAmount) !== undefined ? { reserveAmount: int(args.reserveAmount) } : {}),
    ...(int(args.forecastExtraDays) !== undefined
      ? { forecastExtraDays: int(args.forecastExtraDays) }
      : {}),
  };
  const input = check(updateSettingsInputSchema, { moneyEpoch: ctx.moneyEpoch, ...changes }, false);
  const MODE = { pay_period: "theo kỳ lương", calendar_month: "theo tháng lịch" } as const;
  return {
    kind: "updateSettings",
    title: "Đổi cài đặt",
    details: [
      ...(changes.payDay ? [`Ngày lương: ${changes.payDay}`] : []),
      ...(changes.budgetMode ? [`Kỳ ngân sách: ${MODE[changes.budgetMode]}`] : []),
      ...(changes.reserveAmount !== undefined
        ? [`Dự phòng cần giữ: ${money(ctx, changes.reserveAmount)}`]
        : []),
      ...(changes.forecastExtraDays !== undefined
        ? [`Dự báo thêm: ${changes.forecastExtraDays} ngày`]
        : []),
    ],
    input,
  };
};
