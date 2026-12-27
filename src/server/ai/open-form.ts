import "server-only";
import type { AssistantFormLink } from "@/contracts/assistant";
import { timeFilterToSearchParams } from "@/contracts";
import { addDays } from "@/domain/dates/local-date";
import { getTransaction } from "@/server/queries/transactions";
import { findAccount, findCategory, findGoal } from "./refs";
import { ToolArgumentError, type AssistantContext, type FormTool } from "./tool-types";

/**
 * UX #14: thẻ dự phòng "Mở form điền sẵn" cho mọi thao tác chưa có công cụ ghi riêng (tài khoản,
 * thẻ tín dụng, quy tắc, cảnh báo, nhập CSV, đối soát, tiết kiệm, mô phỏng mua…). Không ghi gì:
 * thẻ dẫn tới đúng trang, dữ liệu điền sẵn nằm trong query `?ai=1&khóa=giá trị` để form đọc nếu
 * hỗ trợ. Sao lưu, khôi phục, mật khẩu, đổi đơn vị tiền chỉ được dẫn tới trang (D8, không tự làm).
 */
export const OPEN_FORMS = {
  transaction: { route: "/giao-dich", label: "Thêm giao dịch" },
  transaction_edit: { route: "/giao-dich", label: "Sửa giao dịch" },
  transfer: { route: "/giao-dich", label: "Chuyển tiền" },
  plan_item: { route: "/dong-tien", label: "Khoản kế hoạch" },
  recurring: { route: "/dong-tien", label: "Lịch định kỳ" },
  share: { route: "/nguoi", label: "Chia tiền" },
  account: { route: "/tai-khoan", label: "Tài khoản" },
  card: { route: "/tai-khoan/:accountId/the", label: "Lịch thẻ tín dụng" },
  reconcile: { route: "/tai-khoan/:accountId/doi-soat", label: "Đối soát số dư" },
  rules: { route: "/cai-dat/quy-tac", label: "Quy tắc gợi ý danh mục" },
  alerts: { route: "/cai-dat/canh-bao", label: "Cảnh báo chi tiêu" },
  import: { route: "/giao-dich/nhap", label: "Nhập CSV" },
  transactions: { route: "/giao-dich", label: "Giao dịch" },
  budget: { route: "/ngan-sach", label: "Ngân sách" },
  budget_method: { route: "/ngan-sach/phuong-phap", label: "Mẫu ngân sách" },
  kakeibo: { route: "/ngan-sach/kakeibo", label: "Kakeibo" },
  goal: { route: "/quy-muc-tieu/:goalId", label: "Quỹ mục tiêu" },
  cashflow: { route: "/dong-tien", label: "Dòng tiền và định kỳ" },
  simulate: { route: "/dong-tien/mo-phong", label: "Nếu mua món này?" },
  people: { route: "/nguoi", label: "Người và chia tiền" },
  loan: { route: "/vay-no", label: "Tạo khoản vay/nợ" },
  loan_pay: { route: "/vay-no", label: "Ghi trả nợ" },
  savings_book: { route: "/tiet-kiem", label: "Tổng tiết kiệm và sổ gửi" },
  payday: { route: "/nhan-luong", label: "Nhận lương" },
  remit: { route: "/gui-ve-nha", label: "Gửi về nhà" },
  vn_pot: { route: "/tien-viet", label: "Tiền ở quê" },
  payslip: { route: "/phieu-luong", label: "Phiếu lương" },
  return_plan: { route: "/ve-nuoc", label: "Kế hoạch về nước" },
  subscriptions: { route: "/goi-dinh-ky", label: "サブスク" },
  challenge: { route: "/thu-thach", label: "Thử thách" },
  review: { route: "/", label: "Đánh giá tháng" },
  settings: { route: "/cai-dat", label: "Cài đặt" },
  backup: { route: "/cai-dat/sao-luu", label: "Sao lưu và khôi phục" },
} as const;
export type OpenFormName = keyof typeof OPEN_FORMS;
export const OPEN_FORM_NAMES = Object.keys(OPEN_FORMS) as OpenFormName[];

const MAX_PREFILL_KEYS = 12;
const MAX_VALUE_CHARS = 120;

/** Trình duyệt không biết mã ngắn a…/c…/g…: đổi sang id thật cho các trường tham chiếu. */
function resolveRef(ctx: AssistantContext, key: string, value: string): string {
  if (/accountid$/i.test(key)) return findAccount(ctx, value)?.id ?? value;
  if (/categoryid$/i.test(key)) return findCategory(ctx, value)?.id ?? value;
  if (/goalid$/i.test(key)) return findGoal(ctx, value)?.id ?? value;
  return value;
}

/** Dựng đường dẫn: thay `:accountId`/`:goalId` bằng id thật (mã a…/g… hoặc tên), thêm query. */
export function formHref(
  form: OpenFormName,
  prefill: Record<string, unknown>,
  ctx: AssistantContext,
  extra: Record<string, string> = {},
): string {
  let route: string = OPEN_FORMS[form].route;
  const rest: Record<string, unknown> = { ...prefill };
  if (route.includes(":accountId")) {
    const acc = findAccount(ctx, rest.accountId);
    if (!acc) throw new ToolArgumentError(`form ${form} cần prefill.accountId (mã a…)`);
    route = route.replace(":accountId", encodeURIComponent(acc.id));
    delete rest.accountId;
  }
  if (route.includes(":goalId")) {
    const g = findGoal(ctx, rest.goalId);
    route = g ? route.replace(":goalId", encodeURIComponent(g.id)) : route.replace("/:goalId", "");
    delete rest.goalId;
  }
  const query = new URLSearchParams({ ...extra, ai: "1", form });
  for (const [k, v] of Object.entries(rest).slice(0, MAX_PREFILL_KEYS)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(k) || k === "ai" || k === "form") continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      query.set(k, resolveRef(ctx, k, String(v)).slice(0, MAX_VALUE_CHARS));
    }
  }
  return `${route}?${query.toString()}`;
}

export const OPEN_FORM_TOOL: FormTool = {
  kind: "form",
  name: "open_form",
  description:
    "Việc chưa có propose_*: thẻ mở đúng form, điền sẵn prefill. Sao lưu, khôi phục, mật khẩu, " +
    "đổi đơn vị tiền: chỉ dẫn tới form.",
  parameters: {
    type: "object",
    properties: {
      form: { type: "string", enum: OPEN_FORM_NAMES },
      prefill: { type: "object" },
    },
    required: ["form"],
  },
  build: async (args, ctx): Promise<Omit<AssistantFormLink, "id">> => {
    const form = OPEN_FORM_NAMES.find((f) => f === args.form);
    if (!form) throw new ToolArgumentError(`form phải là: ${OPEN_FORM_NAMES.join(", ")}`);
    const prefill =
      args.prefill && typeof args.prefill === "object" && !Array.isArray(args.prefill)
        ? (args.prefill as Record<string, unknown>)
        : {};
    // Trang cần biết giao dịch nào: lọc đúng ngày (sửa) hoặc mở chi tiết chia tiền của giao dịch.
    const extra: Record<string, string> = form === "recurring" ? { tab: "dinh-ky" } : {};
    if (form === "transaction_edit" || form === "share") {
      const id = typeof prefill.id === "string" ? prefill.id : prefill.transactionId;
      const tx = typeof id === "string" ? await getTransaction(id) : null;
      if (!tx)
        throw new ToolArgumentError(
          `form ${form} cần prefill.id của giao dịch (list_transactions)`,
        );
      if (form === "share") extra["giao-dich"] = tx.id;
      else {
        const range = new URLSearchParams();
        timeFilterToSearchParams(
          { kind: "custom", start: tx.date, endExclusive: addDays(tx.date, 1) },
          range,
        );
        range.forEach((v, k) => (extra[k] = v));
        prefill.id = tx.id;
      }
    }
    const href = formHref(form, prefill, ctx, extra);
    const shown = Object.entries(prefill)
      .filter(([k, v]) => k !== "accountId" && k !== "goalId" && v !== null && v !== "")
      .slice(0, 6)
      .map(([k, v]) => `${k}: ${String(v)}`);
    const title =
      typeof args.title === "string" && args.title.trim()
        ? args.title.trim().slice(0, 80)
        : `Mở ${OPEN_FORMS[form].label}`;
    return { title, details: shown, href };
  },
};
