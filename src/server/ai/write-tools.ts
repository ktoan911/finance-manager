import "server-only";
import type { z } from "zod";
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
  type AccountRef,
  type CategoryRef,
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
} from "@/contracts/wave2/recurring";
import { formatMoney } from "@/domain/money";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getRecurringList } from "@/server/queries/recurring";
import { getTransaction } from "@/server/queries/transactions";
import { ToolArgumentError, type AssistantContext, type WriteTool } from "./tool-types";

/** Chỉ để kiểm schema lúc đề xuất; khóa thật được tạo khi người dùng bấm xác nhận. */
const VALIDATION_KEY = "00000000-0000-4000-8000-000000000000";

const TYPE_LABEL = { income: "thu", expense: "chi", refund: "hoàn tiền" } as const;
const SPENDING_GROUP_LABEL: Record<(typeof SPENDING_GROUPS)[number], string> = {
  fixed: "Cố định",
  essential: "Thiết yếu",
  flexible: "Linh hoạt",
  one_off: "Một lần",
};

function issuesText(error: z.ZodError): string {
  return error.issues
    .slice(0, 6)
    .map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`)
    .join("; ");
}

/** Kiểm bằng đúng schema của action (kèm khóa giả nếu schema cần), trả input KHÔNG có khóa. */
function check(
  schema: z.ZodType,
  input: Record<string, unknown>,
  withKey: boolean,
): Record<string, unknown> {
  const parsed = schema.safeParse(withKey ? { ...input, idempotencyKey: VALIDATION_KEY } : input);
  if (!parsed.success)
    throw new ToolArgumentError(`Dữ liệu chưa hợp lệ: ${issuesText(parsed.error)}`);
  return input;
}

function str(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ToolArgumentError(`Thiếu ${field}`);
  }
  return value.trim();
}

function optStr(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function money(ctx: AssistantContext, amount: unknown): string {
  return typeof amount === "number" ? formatMoney(amount, ctx.currency) : String(amount);
}

function account(ctx: AssistantContext, id: unknown, field = "accountId"): AccountRef {
  const found = ctx.accounts.find((a) => a.id === id);
  if (!found) {
    throw new ToolArgumentError(`${field} không có trong danh sách tài khoản (dùng đúng id)`);
  }
  if (found.archived) throw new ToolArgumentError(`Tài khoản "${found.name}" đã lưu trữ`);
  return found;
}

function category(ctx: AssistantContext, id: unknown, field = "categoryId"): CategoryRef {
  const found = ctx.categories.find((c) => c.id === id);
  if (!found) {
    throw new ToolArgumentError(`${field} không có trong danh sách danh mục (dùng đúng id)`);
  }
  if (found.archived) throw new ToolArgumentError(`Danh mục "${found.name}" đã lưu trữ`);
  return found;
}

function goalName(ctx: AssistantContext, id: unknown): string {
  const found = ctx.goals.find((g) => g.id === id);
  if (!found) throw new ToolArgumentError("goalId không có trong danh sách quỹ (dùng đúng id)");
  return found.name;
}

interface SplitArg {
  categoryId: string;
  amount: number;
  note?: string | null;
}

/** Dòng tách: `splits` hoặc rút gọn một `categoryId`. */
function splitsFrom(args: Record<string, unknown>, amount: unknown): SplitArg[] {
  if (Array.isArray(args.splits) && args.splits.length > 0) {
    return args.splits.map((raw) => {
      const s = raw as Record<string, unknown>;
      return {
        categoryId: String(s.categoryId ?? ""),
        amount: s.amount as number,
        ...(optStr(s.note) ? { note: optStr(s.note) } : {}),
      };
    });
  }
  if (typeof args.categoryId === "string") {
    return [{ categoryId: args.categoryId, amount: amount as number }];
  }
  throw new ToolArgumentError("Cần categoryId hoặc splits (danh sách dòng theo danh mục)");
}

function splitLines(ctx: AssistantContext, splits: SplitArg[]): string[] {
  return splits.map((s) => {
    const c = category(ctx, s.categoryId, "splits.categoryId");
    return `• ${c.name}: ${money(ctx, s.amount)}${s.note ? ` (${s.note})` : ""}`;
  });
}

async function currentPeriodStart(anchor: unknown): Promise<string> {
  const vm = await getBudgetPeriod({ anchor: optStr(anchor) });
  if (vm.period.status === "not_created") {
    throw new ToolArgumentError(
      `Kỳ ${vm.period.label} chưa thiết lập ngân sách. Hãy bảo người dùng mở trang Ngân sách và bấm ` +
        `"Thiết lập ngân sách" trước.`,
    );
  }
  return vm.period.start;
}

const SPLITS_PARAM = {
  type: "array",
  description:
    "Các dòng theo danh mục; tổng phải bằng amount. Dùng khi một hóa đơn có nhiều danh mục.",
  items: {
    type: "object",
    properties: {
      categoryId: { type: "string" },
      amount: { type: "integer", minimum: 1 },
      note: { type: "string" },
    },
    required: ["categoryId", "amount"],
  },
} as const;

const DATE = { type: "string", description: "YYYY-MM-DD" } as const;
const AMOUNT = { type: "integer", minimum: 1, description: "Số nguyên, theo đơn vị tiền của app" };

export const WRITE_TOOLS: WriteTool[] = [
  {
    kind: "write",
    proposalKind: "createTransaction",
    name: "propose_create_transaction",
    description:
      "Đề xuất thêm một giao dịch thu/chi/hoàn tiền (người dùng sẽ xác nhận). Hóa đơn nhiều loại món " +
      "thì dùng splits theo danh mục. Bỏ trống date = hôm nay.",
    parameters: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["expense", "income", "refund"] },
        date: DATE,
        accountId: { type: "string" },
        amount: AMOUNT,
        categoryId: { type: "string", description: "Khi chỉ có một danh mục" },
        splits: SPLITS_PARAM,
        merchant: { type: "string", description: "Cửa hàng / người trả" },
        note: { type: "string" },
      },
      required: ["type", "accountId", "amount"],
    },
    propose: async (args, ctx) => {
      const type = (["expense", "income", "refund"] as const).find((t) => t === args.type);
      if (!type) throw new ToolArgumentError("type phải là expense, income hoặc refund");
      const acc = account(ctx, args.accountId);
      const splits = splitsFrom(args, args.amount);
      const lines = splitLines(ctx, splits);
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
        title: `Thêm ${TYPE_LABEL[type]} ${money(ctx, args.amount)}${merchant ? ` · ${merchant}` : ""}`,
        details: [`Ngày ${String(input.date)} · ${acc.name}`, ...lines],
        input,
      };
    },
  },
  {
    kind: "write",
    proposalKind: "createTransfer",
    name: "propose_create_transfer",
    description:
      "Đề xuất chuyển tiền giữa hai tài khoản của người dùng (rút tiền mặt, nạp ví, trả thẻ…).",
    parameters: {
      type: "object",
      properties: {
        date: DATE,
        fromAccountId: { type: "string" },
        toAccountId: { type: "string" },
        amount: AMOUNT,
        note: { type: "string" },
      },
      required: ["fromAccountId", "toAccountId", "amount"],
    },
    propose: async (args, ctx) => {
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
    },
  },
  {
    kind: "write",
    proposalKind: "updateTransaction",
    name: "propose_update_transaction",
    description:
      "Đề xuất sửa một giao dịch thu/chi/hoàn tiền đã có (gọi get_transaction trước để có id). " +
      "Chỉ đưa trường cần đổi; đổi danh mục thì đưa categoryId (một danh mục) hoặc splits.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        date: DATE,
        accountId: { type: "string" },
        amount: AMOUNT,
        categoryId: { type: "string" },
        splits: SPLITS_PARAM,
        merchant: { type: "string" },
        note: { type: "string" },
      },
      required: ["id"],
    },
    propose: async (args, ctx) => {
      const current = await getTransaction(str(args.id, "id"));
      if (!current) throw new ToolArgumentError("Không tìm thấy giao dịch này");
      if (current.type === "transfer" || current.type === "adjustment") {
        throw new ToolArgumentError("Chỉ sửa được giao dịch thu/chi/hoàn tiền bằng trợ lý");
      }
      const amount = typeof args.amount === "number" ? args.amount : current.amount;
      let splits: { id?: string; categoryId: string; amount: number; note?: string | null }[];
      if (Array.isArray(args.splits) || typeof args.categoryId === "string") {
        splits = splitsFrom(args, amount).map((s, i) => {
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
      const lines = splitLines(ctx, splits);
      const merchant =
        args.merchant === undefined ? current.merchant : (optStr(args.merchant) ?? null);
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
        title: `Sửa giao dịch ${current.date} · ${money(ctx, current.amount)}${current.merchant ? ` · ${current.merchant}` : ""}`,
        details: [
          `Thành: ngày ${String(input.date)} · ${acc.name} · ${money(ctx, amount)}`,
          ...lines,
          ...(merchant ? [`Cửa hàng: ${merchant}`] : []),
          ...(current.inClosedPeriod ? ["Thuộc kỳ đã chốt: sẽ tạo cờ xem lại."] : []),
        ],
        input,
      };
    },
  },
  {
    kind: "write",
    proposalKind: "deleteTransaction",
    name: "propose_delete_transaction",
    description:
      "Đề xuất xóa một giao dịch (gọi get_transaction trước để xác định đúng giao dịch).",
    parameters: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
    propose: async (args, ctx) => {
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
    },
  },
  {
    kind: "write",
    proposalKind: "createCategory",
    name: "propose_create_category",
    description:
      "Đề xuất tạo danh mục mới. Danh mục chi cần spendingGroup (fixed, essential, flexible, one_off).",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        kind: { type: "string", enum: ["expense", "income"] },
        spendingGroup: { type: "string", enum: [...SPENDING_GROUPS] },
        defaultLimit: { type: "integer", minimum: 0, description: "Hạn mức mặc định mỗi kỳ" },
      },
      required: ["name", "kind"],
    },
    propose: async (args, ctx) => {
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
    },
  },
  {
    kind: "write",
    proposalKind: "updateCategory",
    name: "propose_update_category",
    description:
      "Đề xuất sửa danh mục: đổi tên, nhóm chi tiêu, hạn mức mặc định (null = bỏ hạn mức).",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        spendingGroup: { type: "string", enum: [...SPENDING_GROUPS] },
        defaultLimit: { type: ["integer", "null"], minimum: 0 },
      },
      required: ["id"],
    },
    propose: async (args, ctx) => {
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
    },
  },
  {
    kind: "write",
    proposalKind: "archiveCategory",
    name: "propose_archive_category",
    description: "Đề xuất lưu trữ (ẩn) một danh mục không dùng nữa.",
    parameters: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
    propose: async (args, ctx) => {
      const c = category(ctx, args.id, "id");
      const input = check(archiveCategoryInputSchema, { id: c.id, archived: true }, false);
      return {
        kind: "archiveCategory",
        title: `Lưu trữ danh mục "${c.name}"`,
        details: ["Giao dịch cũ giữ nguyên; danh mục không hiện trong lựa chọn mới."],
        input,
      };
    },
  },
  {
    kind: "write",
    proposalKind: "setBaseAllocations",
    name: "propose_set_budget_limits",
    description:
      "Đề xuất đặt hạn mức ngân sách của kỳ (mặc định kỳ hiện tại) cho một hay nhiều danh mục chi.",
    parameters: {
      type: "object",
      properties: {
        anchor: {
          type: "string",
          description: "Ngày trong kỳ cần đặt (YYYY-MM-DD), bỏ trống = hôm nay",
        },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              categoryId: { type: "string" },
              amount: { type: "integer", minimum: 0 },
            },
            required: ["categoryId", "amount"],
          },
        },
      },
      required: ["items"],
    },
    propose: async (args, ctx) => {
      if (!Array.isArray(args.items) || args.items.length === 0) {
        throw new ToolArgumentError("Cần items");
      }
      const items = args.items.map((raw) => {
        const it = raw as Record<string, unknown>;
        return {
          categoryId: category(ctx, it.categoryId, "items.categoryId").id,
          amount: it.amount,
        };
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
        details: items.map((it) => {
          const c = category(ctx, it.categoryId);
          return `• ${c.name}: ${money(ctx, it.amount)}`;
        }),
        input,
      };
    },
  },
  {
    kind: "write",
    proposalKind: "transferBudget",
    name: "propose_transfer_budget",
    description: "Đề xuất chuyển hạn mức giữa hai danh mục trong cùng kỳ (null = Chưa phân bổ).",
    parameters: {
      type: "object",
      properties: {
        anchor: { type: "string", description: "Ngày trong kỳ (YYYY-MM-DD), bỏ trống = hôm nay" },
        fromCategoryId: { type: ["string", "null"] },
        toCategoryId: { type: ["string", "null"] },
        amount: AMOUNT,
        reason: { type: "string" },
      },
      required: ["fromCategoryId", "toCategoryId", "amount"],
    },
    propose: async (args, ctx) => {
      const from = args.fromCategoryId
        ? category(ctx, args.fromCategoryId, "fromCategoryId")
        : null;
      const to = args.toCategoryId ? category(ctx, args.toCategoryId, "toCategoryId") : null;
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
    },
  },
  {
    kind: "write",
    proposalKind: "createGoal",
    name: "propose_create_goal",
    description: "Đề xuất tạo quỹ mục tiêu (ví dụ du lịch, mua máy).",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        targetAmount: AMOUNT,
        targetDate: DATE,
        note: { type: "string" },
      },
      required: ["name", "targetAmount"],
    },
    propose: async (args, ctx) => {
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
    },
  },
  {
    kind: "write",
    proposalKind: "updateGoal",
    name: "propose_update_goal",
    description: "Đề xuất sửa quỹ mục tiêu: tên, số mục tiêu, hạn, ghi chú.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        targetAmount: AMOUNT,
        targetDate: { type: ["string", "null"], description: "YYYY-MM-DD, null = bỏ hạn" },
        note: { type: "string" },
      },
      required: ["id"],
    },
    propose: async (args, ctx) => {
      const name = goalName(ctx, args.id);
      const input = check(
        updateGoalInputSchema,
        {
          moneyEpoch: ctx.moneyEpoch,
          id: args.id,
          ...(optStr(args.name) ? { name: optStr(args.name) } : {}),
          ...(typeof args.targetAmount === "number" ? { targetAmount: args.targetAmount } : {}),
          ...(args.targetDate === null || typeof args.targetDate === "string"
            ? { targetDate: args.targetDate }
            : {}),
          ...(optStr(args.note) ? { note: optStr(args.note) } : {}),
        },
        false,
      );
      return {
        kind: "updateGoal",
        title: `Sửa quỹ "${name}"`,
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
    },
  },
  {
    kind: "write",
    proposalKind: "holdToGoal",
    name: "propose_hold_to_goal",
    description:
      "Đề xuất nạp tiền vào quỹ mục tiêu từ ngân sách kỳ (fromCategoryId null = Chưa phân bổ).",
    parameters: {
      type: "object",
      properties: {
        goalId: { type: "string" },
        amount: AMOUNT,
        fromCategoryId: { type: ["string", "null"] },
        anchor: { type: "string", description: "Ngày trong kỳ (YYYY-MM-DD), bỏ trống = hôm nay" },
        reason: { type: "string" },
      },
      required: ["goalId", "amount"],
    },
    propose: async (args, ctx) => {
      const name = goalName(ctx, args.goalId);
      const from = args.fromCategoryId
        ? category(ctx, args.fromCategoryId, "fromCategoryId")
        : null;
      const periodStart = await currentPeriodStart(args.anchor);
      const input = check(
        holdToGoalInputSchema,
        {
          moneyEpoch: ctx.moneyEpoch,
          goalId: args.goalId,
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
        title: `Nạp ${money(ctx, args.amount)} vào quỹ "${name}"`,
        details: [`Từ: ${from?.name ?? "Chưa phân bổ"} · kỳ bắt đầu ${periodStart}`],
        input,
      };
    },
  },
  {
    kind: "write",
    proposalKind: "createRecurringRule",
    name: "propose_create_recurring",
    description:
      "Đề xuất tạo lịch định kỳ: kind bill|salary|other_expense|other_income; frequency là " +
      '{"kind":"monthly","dayOfMonth":25} | {"kind":"weekly","weekday":1-7} | ' +
      '{"kind":"yearly","month":1-12,"dayOfMonth":n} | {"kind":"payday"}.',
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [...RECURRING_KINDS] },
        name: { type: "string" },
        amount: AMOUNT,
        accountId: { type: "string" },
        categoryId: { type: "string" },
        frequency: { type: "object" },
        startDate: DATE,
        endDate: DATE,
        note: { type: "string" },
      },
      required: ["kind", "name", "amount", "accountId", "frequency"],
    },
    propose: async (args, ctx) => {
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
          startDate: optStr(args.startDate) ?? ctx.today,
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
          `Lặp: ${JSON.stringify(args.frequency)} · từ ${String(input.startDate)}`,
        ],
        input,
      };
    },
  },
  {
    kind: "write",
    proposalKind: "pauseRecurringRule",
    name: "propose_pause_recurring",
    description: "Đề xuất tạm dừng một lịch định kỳ từ một ngày (gọi get_recurring để có ruleId).",
    parameters: {
      type: "object",
      properties: { ruleId: { type: "string" }, from: DATE },
      required: ["ruleId"],
    },
    propose: async (args, ctx) => {
      const rule = (await getRecurringList()).rules.find((r) => r.id === args.ruleId);
      if (!rule) throw new ToolArgumentError("Không tìm thấy lịch định kỳ này");
      const input = check(
        pauseRecurringRuleInputSchema,
        { ruleId: rule.id, from: optStr(args.from) ?? ctx.today },
        false,
      );
      return {
        kind: "pauseRecurringRule",
        title: `Tạm dừng lịch "${rule.name}"`,
        details: [`Từ ngày ${String(input.from)}`],
        input,
      };
    },
  },
  {
    kind: "write",
    proposalKind: "endRecurringRule",
    name: "propose_end_recurring",
    description: "Đề xuất kết thúc hẳn một lịch định kỳ (ngày kết thúc tính cả ngày đó).",
    parameters: {
      type: "object",
      properties: { ruleId: { type: "string" }, endDate: DATE },
      required: ["ruleId", "endDate"],
    },
    propose: async (args) => {
      const rule = (await getRecurringList()).rules.find((r) => r.id === args.ruleId);
      if (!rule) throw new ToolArgumentError("Không tìm thấy lịch định kỳ này");
      const input = check(
        endRecurringRuleInputSchema,
        { ruleId: rule.id, endDate: str(args.endDate, "endDate") },
        false,
      );
      return {
        kind: "endRecurringRule",
        title: `Kết thúc lịch "${rule.name}"`,
        details: [`Ngày cuối: ${String(input.endDate)}`],
        input,
      };
    },
  },
];
