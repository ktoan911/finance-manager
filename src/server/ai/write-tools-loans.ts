import "server-only";
import {
  archiveLoanInputSchema,
  createLoanInputSchema,
  deleteLoanInputSchema,
  recordLoanPaymentInputSchema,
  restoreLoanInputSchema,
  settleLoanInputSchema,
  updateLoanInputSchema,
  writeOffLoanInputSchema,
  type LoanDirection,
  type LoanVM,
} from "@/contracts/loans";
import { getLoans } from "@/server/queries/loans";
import { ToolArgumentError, type AssistantContext, type ProposeFn } from "./tool-types";
import { account, check, money, optStr, str } from "./write-helpers";

/**
 * D27 cho trợ lý (parity): vay và nợ. "Cho An mượn ¥20.000, hẹn cuối tháng trả" → create;
 * "An trả ¥5.000 rồi" → pay (tìm khoản đang mở theo tên người nếu model không đưa id). Mỗi hàm
 * chỉ dựng đề xuất, kiểm bằng schema Zod của action đích; bấm Xác nhận mới ghi.
 */

const DIRECTIONS: readonly LoanDirection[] = ["lent", "borrowed"];
const norm = (v: string) => v.normalize("NFKC").trim().toLowerCase();
const int = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) ? v : undefined;

function directionOf(v: unknown): LoanDirection | undefined {
  return DIRECTIONS.find((d) => d === v);
}

/** Lãi (tùy chọn) khi trả/tất toán: số nguyên > 0. */
function interestOf(v: unknown) {
  const amount = int(v);
  return amount && amount > 0 ? { amount } : undefined;
}

/**
 * Khoản cần thao tác: theo `id`, hoặc theo tên người (+ chiều nếu có). Mặc định chỉ khoản còn nợ;
 * `settled` = tìm cả khoản đã trả hết (để lưu trữ). Nhiều khoản khớp → báo lại để model hỏi/chọn id.
 */
async function findLoan(
  args: Record<string, unknown>,
  opts: { settled?: boolean } = {},
): Promise<LoanVM> {
  const vm = await getLoans();
  const id = optStr(args.id);
  if (id) {
    const byId = vm.loans.find((l) => l.id === id);
    if (!byId) throw new ToolArgumentError("Không có khoản này (lấy id bằng lookup loans)");
    return byId;
  }
  const person = optStr(args.person);
  if (!person) throw new ToolArgumentError("Cần id hoặc person của khoản vay/nợ");
  const direction = directionOf(args.direction);
  const matches = vm.loans.filter(
    (l) =>
      !l.archived &&
      norm(l.counterparty.name) === norm(person) &&
      (!direction || l.direction === direction) &&
      (opts.settled ? true : l.status === "open"),
  );
  if (matches.length === 0)
    throw new ToolArgumentError(`Không có khoản vay/nợ đang mở với "${person}" (lookup loans)`);
  if (matches.length > 1)
    throw new ToolArgumentError(
      `"${person}" có ${matches.length} khoản, chọn id: ` +
        matches.map((l) => `${l.id} (${l.label}, còn ${l.outstanding})`).join("; "),
    );
  return matches[0]!;
}

const outstandingLine = (ctx: AssistantContext, l: LoanVM, after: number) =>
  `${l.direction === "lent" ? `${l.counterparty.name} còn nợ bạn` : `Bạn còn nợ ${l.counterparty.name}`}: ${money(ctx, l.outstanding)} → ${money(ctx, after)}`;

export const createLoan: ProposeFn = async (args, ctx) => {
  const direction = directionOf(args.direction);
  if (!direction) throw new ToolArgumentError("direction: lent (cho mượn) hoặc borrowed (mình nợ)");
  const person = str(args.person, "person (tên người hoặc tổ chức)");
  const acc = account(ctx, args.accountId);
  const startDate = optStr(args.date) ?? ctx.today;
  const opening = args.opening === true;
  const input = check(
    createLoanInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      direction,
      counterpartyKind: args.org === true ? "organization" : "person",
      counterpartyName: person,
      label: optStr(args.label) ?? null,
      amount: args.amount,
      startDate,
      accountId: acc.id,
      recordDisbursement: !opening,
      dueDate: optStr(args.dueDate) ?? null,
      note: optStr(args.note) ?? "",
    },
    true,
  );
  const amount = money(ctx, args.amount);
  return {
    kind: "createLoan",
    title: direction === "lent" ? `Cho ${person} mượn ${amount}` : `Vay ${person} ${amount}`,
    details: [
      `Ngày ${startDate}`,
      opening
        ? direction === "lent"
          ? "Tiền ngoài app: chỉ ghi số họ nợ, không trừ tài khoản hay Tiết kiệm tự do"
          : `Khoản có từ trước: chỉ ghi số dư, không ghi chuyển tiền (tài khoản trả/nhận: ${acc.name})`
        : direction === "lent"
          ? `Rút từ Tiết kiệm tự do: chuyển nội bộ từ ${acc.name} sang tài khoản cho vay`
          : `Tiền vào ${acc.name} (chuyển nội bộ từ tài khoản nợ)`,
      optStr(args.dueDate) ? `Hẹn trả: ${optStr(args.dueDate)}` : "Chưa hẹn ngày trả",
      ...(optStr(args.note) ? [`Ghi chú: ${optStr(args.note)}`] : []),
    ],
    input,
  };
};

/** D62: khoản cho vay bằng tiền ngoài app thì tiền trả cũng ở ngoài, trừ khi nêu tài khoản nhận/lãi. */
const paidOutside = (loan: LoanVM, acc: unknown, interest: unknown) =>
  loan.outsideMoney && !acc && !interest;
const OUTSIDE_LINE = "tiền ngoài app, không cộng vào tài khoản";

export const recordLoanPayment: ProposeFn = async (args, ctx) => {
  const loan = await findLoan(args);
  const amount = int(args.amount);
  if (amount !== undefined && amount > loan.outstanding)
    throw new ToolArgumentError(
      `Khoản này chỉ còn ${money(ctx, loan.outstanding)}; trả hết thì dùng action settle`,
    );
  const acc = optStr(args.accountId) ? account(ctx, args.accountId) : undefined;
  const date = optStr(args.date) ?? ctx.today;
  const interest = interestOf(args.interest);
  const outside = paidOutside(loan, acc, interest);
  const input = check(
    recordLoanPaymentInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      loanId: loan.id,
      amount: args.amount,
      date,
      accountId: acc?.id ?? null,
      ...(outside ? { outside: true } : {}),
      interest: interest ?? null,
      note: optStr(args.note) ?? "",
    },
    true,
  );
  const who = loan.counterparty.name;
  return {
    kind: "recordLoanPayment",
    title:
      loan.direction === "lent"
        ? `${who} trả ${money(ctx, amount)}`
        : `Trả ${who} ${money(ctx, amount)}`,
    details: [
      `${loan.label} · ngày ${date} · ${outside ? OUTSIDE_LINE : `${loan.direction === "lent" ? "vào" : "từ"} ${acc?.name ?? loan.account.name}`}`,
      outstandingLine(ctx, loan, loan.outstanding - (amount ?? 0)),
      ...(interest ? [`Kèm lãi ${money(ctx, interest.amount)}`] : []),
    ],
    input,
  };
};

export const settleLoan: ProposeFn = async (args, ctx) => {
  const loan = await findLoan(args);
  const acc = optStr(args.accountId) ? account(ctx, args.accountId) : undefined;
  const date = optStr(args.date) ?? ctx.today;
  const interest = interestOf(args.interest);
  const outside = paidOutside(loan, acc, interest);
  const input = check(
    settleLoanInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      loanId: loan.id,
      date,
      accountId: acc?.id ?? null,
      ...(outside ? { outside: true } : {}),
      interest: interest ?? null,
      note: optStr(args.note) ?? "",
    },
    true,
  );
  return {
    kind: "settleLoan",
    title: `Tất toán: ${loan.label}`,
    details: [
      `Trả nốt ${money(ctx, loan.outstanding)} ngày ${date} (${outside ? OUTSIDE_LINE : (acc?.name ?? loan.account.name)})`,
      outstandingLine(ctx, loan, 0),
      ...(interest ? [`Kèm lãi ${money(ctx, interest.amount)}`] : []),
    ],
    input,
  };
};

export const updateLoan: ProposeFn = async (args, ctx) => {
  const loan = await findLoan(args, { settled: true });
  const acc = optStr(args.accountId) ? account(ctx, args.accountId) : undefined;
  const changes: Record<string, unknown> = {
    ...(optStr(args.label) ? { label: optStr(args.label) } : {}),
    ...(acc ? { accountId: acc.id } : {}),
    ...(args.dueDate === null || optStr(args.dueDate)
      ? { dueDate: optStr(args.dueDate) ?? null }
      : {}),
    ...(typeof args.note === "string" ? { note: args.note.trim() } : {}),
  };
  if (Object.keys(changes).length === 0)
    throw new ToolArgumentError(
      "Cần trường để sửa: label, dueDate (null = bỏ hạn), accountId, note",
    );
  const input = check(
    updateLoanInputSchema,
    { moneyEpoch: ctx.moneyEpoch, id: loan.id, expectedUpdatedAt: loan.updatedAt, ...changes },
    false,
  );
  return {
    kind: "updateLoan",
    title: `Sửa khoản: ${loan.label}`,
    details: [
      ...(changes.label ? [`Tên: ${String(changes.label)}`] : []),
      ...("dueDate" in changes
        ? [changes.dueDate ? `Hẹn trả: ${String(changes.dueDate)}` : "Bỏ hạn trả"]
        : []),
      ...(acc ? [`Tài khoản trả/nhận: ${acc.name}`] : []),
      ...("note" in changes ? [`Ghi chú: ${String(changes.note) || "(xóa)"}`] : []),
    ],
    input,
  };
};

export const archiveLoan: ProposeFn = async (args) => {
  const loan = await findLoan(args, { settled: true });
  if (loan.outstanding > 0)
    throw new ToolArgumentError("Khoản còn nợ, chỉ lưu trữ được khi đã trả hết (settle trước)");
  const input = check(archiveLoanInputSchema, { id: loan.id, archived: true }, false);
  return {
    kind: "archiveLoan",
    title: `Lưu trữ khoản: ${loan.label}`,
    details: ["Đã trả hết; khoản ẩn khỏi danh sách, vẫn xem lại được."],
    input,
  };
};

/**
 * D27.8: xóa nợ phần còn lại. Giải thích rõ trên thẻ: cho vay không đòi được = khoản LỖ (chi,
 * danh mục "Nợ khó đòi"); đang nợ được miễn = khoản THU (danh mục "Được miễn nợ"). Không có tiền
 * thật đi ra/vào tài khoản nào.
 */
export const writeOffLoan: ProposeFn = async (args, ctx) => {
  const loan = await findLoan(args);
  const date = optStr(args.date) ?? ctx.today;
  const input = check(
    writeOffLoanInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      loanId: loan.id,
      date,
      categoryId: null,
      note: optStr(args.note) ?? "",
    },
    true,
  );
  const who = loan.counterparty.name;
  const amount = money(ctx, loan.outstanding);
  const lent = loan.direction === "lent";
  return {
    kind: "writeOffLoan",
    title: lent ? `Xóa nợ khó đòi: ${who} · ${amount}` : `Được ${who} miễn nợ ${amount}`,
    details: [
      lent
        ? `Ghi khoản LỖ ${amount} (chi, danh mục "Nợ khó đòi") ngày ${date}; báo cáo chi tiêu sẽ thấy khoản này.`
        : `Ghi khoản THU ${amount} (danh mục "Được miễn nợ") ngày ${date}.`,
      "Không có tiền thật đi ra hay vào tài khoản nào; chỉ đưa số còn lại về 0.",
      outstandingLine(ctx, loan, 0),
    ],
    input,
  };
};

/** D27.9: xóa khoản nhập nhầm (chưa có lần trả/xóa nợ); hoàn tác bằng restore với mã khoản. */
export const deleteLoan: ProposeFn = async (args, ctx) => {
  const loan = await findLoan(args, { settled: true });
  if (loan.repaid > 0 || loan.writtenOff > 0)
    throw new ToolArgumentError(
      "Khoản đã có lần trả hoặc xóa nợ, không xóa được; dùng settle, write_off hoặc archive",
    );
  const input = check(deleteLoanInputSchema, { id: loan.id }, false);
  return {
    kind: "deleteLoan",
    title: `Xóa khoản nhập nhầm: ${loan.label}`,
    details: [
      `Xóa khoản ${money(ctx, loan.principal)} và giao dịch đưa/nhận tiền vay; số dư tài khoản thật trở lại như trước.`,
      "Hoàn tác được: hỏi trợ lý khôi phục khoản này.",
    ],
    input,
  };
};

export const restoreLoan: ProposeFn = async (args) => {
  const input = check(restoreLoanInputSchema, { id: str(args.id, "id (mã khoản đã xóa)") }, false);
  return {
    kind: "restoreLoan",
    title: "Khôi phục khoản vay/nợ đã xóa",
    details: [
      `Mã khoản ${String(input.id)}`,
      "Khôi phục khoản và đúng các giao dịch đã xóa cùng lúc.",
    ],
    input,
  };
};
