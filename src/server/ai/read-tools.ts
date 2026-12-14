import "server-only";
import {
  timeFilterSchema,
  TRANSACTION_TYPES,
  type TimeFilter,
  type TransactionRowVM,
} from "@/contracts";
import { getAccounts } from "@/server/queries/accounts";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getCashflow } from "@/server/queries/cashflow";
import { getGoalDetail, getGoalsList } from "@/server/queries/goals";
import { getOverview } from "@/server/queries/overview";
import { getRecurringList } from "@/server/queries/recurring";
import { getComparisonReport } from "@/server/queries/reports";
import { getAlerts, getCategorySuggestion } from "@/server/queries/rules";
import { getSavingsOverview } from "@/server/queries/savings";
import { getSettings } from "@/server/queries/settings";
import { getPeopleBalances } from "@/server/queries/sharing";
import { getTransaction, listTransactions } from "@/server/queries/transactions";
import { APP_GUIDE_MARKDOWN } from "./app-guide";
import type { ReadTool } from "./tool-types";

/** JSON Schema bộ lọc thời gian (khớp `timeFilterSchema`). */
export const PERIOD_PARAM = {
  type: "object",
  description:
    "Khoảng thời gian. Bỏ trống = kỳ hiện tại. kind=month|payPeriod|week|quarter|year kèm anchor " +
    "(ngày bất kỳ trong kỳ, YYYY-MM-DD); kind=custom kèm start và endExclusive (ngày sau ngày cuối).",
  properties: {
    kind: { type: "string", enum: ["month", "payPeriod", "week", "quarter", "year", "custom"] },
    anchor: { type: "string", description: "YYYY-MM-DD" },
    start: { type: "string", description: "YYYY-MM-DD (custom)" },
    endExclusive: { type: "string", description: "YYYY-MM-DD, không tính ngày này (custom)" },
  },
  required: ["kind"],
} as const;

/** Bộ lọc thời gian AI đưa; sai thì bỏ (query dùng kỳ mặc định). */
export function parsePeriod(value: unknown): TimeFilter | undefined {
  const parsed = timeFilterSchema.safeParse(value);
  return parsed.success ? (parsed.data as TimeFilter) : undefined;
}

function optionalString(value: unknown, max = 100): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, max) : undefined;
}

/** Giao dịch rút gọn cho AI: đủ để trả lời và để đề xuất sửa (id, dòng tách). */
export function compactTransaction(t: TransactionRowVM) {
  return {
    id: t.id,
    type: t.type,
    date: t.date,
    amount: t.amount,
    account: { id: t.account.id, name: t.account.name },
    toAccount: t.toAccount ? { id: t.toAccount.id, name: t.toAccount.name } : null,
    merchant: t.merchant,
    note: t.note,
    splits: t.splits.map((s) => ({
      id: s.id,
      categoryId: s.category.id,
      category: s.category.name,
      amount: s.amount,
      note: s.note,
    })),
    fee: t.fee ? { amount: t.fee.amount, category: t.fee.category.name } : null,
    inClosedPeriod: t.inClosedPeriod,
  };
}

function guideSection(query: string | undefined): string {
  if (!query) return APP_GUIDE_MARKDOWN;
  const needle = query.toLowerCase();
  const sections = APP_GUIDE_MARKDOWN.split(/\n(?=## )/);
  const hits = sections.filter((s) => s.toLowerCase().includes(needle));
  return hits.length > 0 ? hits.join("\n\n") : APP_GUIDE_MARKDOWN;
}

const EMPTY = { type: "object", properties: {} } as const;

export const READ_TOOLS: ReadTool[] = [
  {
    kind: "read",
    name: "get_app_guide",
    description:
      "Đọc hướng dẫn sử dụng Sổ Tiền (cách nhập giao dịch, ngân sách, thẻ tín dụng, quỹ, định kỳ, " +
      "nhập CSV, chia tiền, sao lưu, câu hỏi thường gặp). Dùng khi người dùng hỏi cách dùng app.",
    parameters: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Từ khóa chủ đề (bỏ trống = toàn bộ)" },
      },
    },
    run: async (args) => ({ guide: guideSection(optionalString(args.topic)) }),
  },
  {
    kind: "read",
    name: "get_overview",
    description:
      "Tổng quan tài chính trong một kỳ: tổng thu, chi, còn tiêu được, số dư, sắp đến hạn, cảnh báo.",
    parameters: { type: "object", properties: { period: PERIOD_PARAM } },
    run: async (args) => getOverview({ time: parsePeriod(args.period) }),
  },
  {
    kind: "read",
    name: "list_transactions",
    description:
      "Liệt kê giao dịch theo bộ lọc (kỳ, tài khoản, danh mục, loại, từ khóa cửa hàng/ghi chú), " +
      "kèm tổng thu/chi của toàn bộ kết quả. 50 dòng mỗi trang.",
    parameters: {
      type: "object",
      properties: {
        period: PERIOD_PARAM,
        accountId: { type: "string" },
        categoryId: { type: "string" },
        type: { type: "string", enum: [...TRANSACTION_TYPES] },
        q: { type: "string", description: "Tìm trong cửa hàng/ghi chú" },
        page: { type: "integer", minimum: 1 },
      },
    },
    run: async (args) => {
      const type = TRANSACTION_TYPES.find((t) => t === args.type);
      const vm = await listTransactions({
        time: parsePeriod(args.period),
        accountId: optionalString(args.accountId, 64),
        categoryId: optionalString(args.categoryId, 64),
        ...(type ? { type } : {}),
        q: optionalString(args.q),
        page: typeof args.page === "number" && args.page >= 1 ? Math.floor(args.page) : 1,
        pageSize: 50,
      });
      return {
        range: vm.range,
        totals: vm.totals,
        pagination: vm.pagination,
        items: vm.items.map(compactTransaction),
      };
    },
  },
  {
    kind: "read",
    name: "get_transaction",
    description: "Chi tiết một giao dịch theo id (dùng trước khi đề xuất sửa/xóa).",
    parameters: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
    run: async (args) => {
      const row = await getTransaction(optionalString(args.id, 64) ?? "");
      return row ? compactTransaction(row) : { notFound: true };
    },
  },
  {
    kind: "read",
    name: "get_budget",
    description:
      "Ngân sách của kỳ chứa ngày anchor (bỏ trống = kỳ hiện tại): hạn mức, đã chi, còn lại từng " +
      "danh mục, chưa phân bổ, trạng thái kỳ (periodStart dùng cho đề xuất ngân sách).",
    parameters: {
      type: "object",
      properties: { anchor: { type: "string", description: "YYYY-MM-DD" } },
    },
    run: async (args) => getBudgetPeriod({ anchor: optionalString(args.anchor, 10) }),
  },
  {
    kind: "read",
    name: "get_cashflow",
    description: "Dòng tiền: số dư theo thời gian, dự báo các khoản sắp thu/chi theo lịch.",
    parameters: { type: "object", properties: { period: PERIOD_PARAM } },
    run: async (args) => getCashflow({ time: parsePeriod(args.period) }),
  },
  {
    kind: "read",
    name: "get_accounts",
    description: "Các tài khoản (tiền mặt, ngân hàng, ví điện tử, thẻ tín dụng) và số dư.",
    parameters: EMPTY,
    run: async () => getAccounts(),
  },
  {
    kind: "read",
    name: "get_goals",
    description: "Danh sách quỹ mục tiêu: số đang giữ, mục tiêu, hạn.",
    parameters: {
      type: "object",
      properties: { filter: { type: "string", enum: ["active", "archived"] } },
    },
    run: async (args) => getGoalsList({ filter: optionalString(args.filter, 10) }),
  },
  {
    kind: "read",
    name: "get_goal",
    description: "Chi tiết một quỹ mục tiêu theo id.",
    parameters: {
      type: "object",
      properties: { goalId: { type: "string" } },
      required: ["goalId"],
    },
    run: async (args) => getGoalDetail({ goalId: optionalString(args.goalId, 64) ?? "" }),
  },
  {
    kind: "read",
    name: "get_recurring",
    description: "Các lịch định kỳ (lương, hóa đơn, thuê nhà…) và các lần sắp tới.",
    parameters: EMPTY,
    run: async () => getRecurringList(),
  },
  {
    kind: "read",
    name: "get_spending_report",
    description:
      "Báo cáo so sánh chi tiêu kỳ này với kỳ trước và trung bình: theo nhóm, danh mục, cửa hàng.",
    parameters: { type: "object", properties: { period: PERIOD_PARAM } },
    run: async (args) => getComparisonReport({ time: parsePeriod(args.period) }),
  },
  {
    kind: "read",
    name: "get_settings",
    description:
      "Cài đặt: đơn vị tiền, ngày lương, chế độ ngân sách, danh mục (kèm hạn mức mặc định).",
    parameters: EMPTY,
    run: async () => getSettings(),
  },
  {
    kind: "read",
    name: "get_alerts",
    description: "Cảnh báo đang có (vượt ngân sách, ngưỡng chi tiêu…).",
    parameters: EMPTY,
    run: async () => getAlerts(),
  },
  {
    kind: "read",
    name: "get_people_balances",
    description: "Chia tiền với người khác: ai đang nợ ai bao nhiêu.",
    parameters: EMPTY,
    run: async () => getPeopleBalances(),
  },
  {
    kind: "read",
    name: "get_savings_overview",
    description: "Tiết kiệm: bảng lãi suất, kịch bản, nhắc nhở đã lưu.",
    parameters: EMPTY,
    run: async () => getSavingsOverview(),
  },
  {
    kind: "read",
    name: "suggest_category",
    description:
      "Gợi ý danh mục cho một cửa hàng/tên món theo quy tắc phân loại người dùng đã đặt.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Tên cửa hàng hoặc món" },
        kind: { type: "string", enum: ["expense", "income"] },
      },
      required: ["name"],
    },
    run: async (args) =>
      (await getCategorySuggestion({
        name: optionalString(args.name, 256) ?? "",
        kind: args.kind === "income" ? "income" : "expense",
      })) ?? { suggestion: null },
  },
];
