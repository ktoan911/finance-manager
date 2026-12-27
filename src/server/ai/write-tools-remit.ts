import "server-only";
import { recordRemitDetailsInputSchema, recordRemittanceInputSchema } from "@/contracts/tools";
import type { RemittanceVM } from "@/contracts/tools";
import { tierFee } from "@/domain/remittance/advisor";
import { plannedRecipientFor } from "@/domain/remittance/dependents";
import { getRemittance } from "@/server/queries/tools";
import { ToolArgumentError, type ProposeFn } from "./tool-types";
import { account, check, money, optStr, str } from "./write-helpers";

/**
 * D61: gửi tiền về nhà cho trợ lý. `record` = lần gửi đã chuyển ngoài app (như hộp "Đã gửi rồi, chỉ
 * ghi lại"), `details` = bổ sung người nhận/₫ nhận/biên lai cho một lần đã ghi. Quyết định gửi nhiều
 * bước (rút sổ, rút quỹ, lấn quỹ khẩn cấp) vẫn làm trên trang Gửi về nhà.
 */
const norm = (v: string) => v.normalize("NFKC").trim().toLowerCase();
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
const vnd = (n: number) => `${new Intl.NumberFormat("vi-VN").format(Math.round(n))} ₫`;

function recipientByName(vm: RemittanceVM, value: unknown) {
  const name = optStr(value);
  if (!name) return undefined;
  const list = vm.plan.recipients;
  const found = list.find((r) => r.id === name || norm(r.name) === norm(name));
  if (!found)
    throw new ToolArgumentError(
      list.length > 0
        ? `Không có người nhận "${name}". Đang có: ${list.map((r) => r.name).join(", ")}`
        : "Chưa có người nhận nào; người dùng thêm ở trang Gửi về nhà (open_form remit)",
    );
  return found;
}

export const recordRemittance: ProposeFn = async (args, ctx) => {
  const vm = await getRemittance();
  const acc = account(ctx, args.accountId);
  const date = optStr(args.date) ?? ctx.today;
  if (date > ctx.today) throw new ToolArgumentError("date: ngày đã gửi, không được sau hôm nay");
  const amount = num(args.amount);
  const named = recipientByName(vm, args.recipient);
  // Không nói gửi cho ai: chọn sẵn người theo lịch 扶養控除 của tháng đó, như hộp ghi trên trang.
  const plannedId = named ? null : plannedRecipientFor(vm.dependents.plans, date.slice(0, 7));
  const recipient = named ?? vm.plan.recipients.find((r) => r.id === plannedId);
  const service = optStr(args.service) ?? (vm.plan.service || null);
  const rate = num(args.serviceRate) ?? null;
  const received = num(args.receivedVnd) ?? null;
  const withFee = args.withFee !== false;
  const input = check(
    recordRemittanceInputSchema,
    {
      moneyEpoch: ctx.moneyEpoch,
      accountId: acc.id,
      date,
      amount: args.amount,
      service,
      serviceRate: rate,
      receivedVnd: received,
      recipientId: recipient?.id ?? null,
      ...(typeof args.receiptOk === "boolean" ? { receiptOk: args.receiptOk } : {}),
      withFee,
    },
    true,
  );
  const fee = withFee && amount ? tierFee(vm.plan, amount) : null;
  const vndText = received
    ? `Nhà nhận ${vnd(received)}`
    : rate && amount
      ? `Nhà nhận ≈ ${vnd(amount * rate)} (tỷ giá ${rate})`
      : "Chưa có số ₫ nhà nhận: Tiền ở quê sẽ dùng số ước tính";
  const duplicate = vm.recent.some((r) => r.date === date && r.amount === amount);
  return {
    kind: "recordRemittance",
    title: `Ghi lần gửi về nhà ${money(ctx, args.amount)}`,
    details: [
      ...(duplicate ? ["Lưu ý: ngày này đã có một lần gửi cùng số tiền, tránh ghi hai lần."] : []),
      `Ngày ${date} · từ ${acc.name}${service ? ` · qua ${service}` : ""}`,
      ...(recipient
        ? [`Người nhận: ${recipient.name}${named ? "" : " (theo lịch của tháng)"}`]
        : vm.plan.recipients.length > 0
          ? ["Chưa ghi người nhận"]
          : []),
      vndText,
      ...(fee ? [`Kèm khoản chi phí chuyển ${money(ctx, fee)}`] : []),
      "Chỉ ghi sổ, app không chuyển tiền thật.",
    ],
    input,
  };
};

export const recordRemitDetails: ProposeFn = async (args, ctx) => {
  const vm = await getRemittance();
  const id = str(args.id, "id lần gửi (lookup remit → recentSends)");
  const send = vm.recent.find((r) => r.id === id);
  if (!send) throw new ToolArgumentError("Không có lần gửi này (lookup remit → recentSends)");
  const recipient = recipientByName(vm, args.recipient);
  const service = optStr(args.service);
  const received = num(args.receivedVnd);
  const receiptOk = typeof args.receiptOk === "boolean" ? args.receiptOk : undefined;
  if (!recipient && !service && received === undefined && receiptOk === undefined)
    throw new ToolArgumentError("Cần recipient, service, receivedVnd hoặc receiptOk");
  // Action ghi đè service/receivedVnd nên phải gửi lại giá trị đang có.
  const input = check(
    recordRemitDetailsInputSchema,
    {
      transactionId: send.id,
      service: service ?? send.service,
      receivedVnd: received ?? send.receivedVnd,
      ...(recipient ? { recipientId: recipient.id } : {}),
      ...(receiptOk !== undefined ? { receiptOk } : {}),
    },
    false,
  );
  return {
    kind: "recordRemitDetails",
    title: `Bổ sung lần gửi ${send.date} · ${money(ctx, send.amount)}`,
    details: [
      ...(recipient ? [`Người nhận: ${recipient.name}`] : []),
      ...(service ? [`Dịch vụ: ${service}`] : []),
      ...(received !== undefined ? [`Nhà thực nhận: ${vnd(received)}`] : []),
      ...(receiptOk !== undefined
        ? [receiptOk ? "Đã có biên lai đủ thông tin" : "Chưa có biên lai"]
        : []),
    ],
    input,
  };
};
