/**
 * D53: quy trình "Gửi tiền về nhà": lựa chọn nguồn tiền (Tiết kiệm tự do, rút sổ, rút quỹ mục tiêu),
 * tóm tắt + đánh giá trước khi quyết định, và ghi khi người dùng bấm gửi.
 *
 * Ghi (một transaction):
 * 1. Rút từng sổ đã chọn hôm nay (trước hạn thì theo lãi rút trước hạn) và ghi giao dịch điều chỉnh
 *    +tiền nhận vào tài khoản gửi đi (tiền sổ về tài khoản).
 * 2. Rút số đã chọn khỏi từng quỹ mục tiêu (movement goal_release).
 * 3. Phần vượt ngân sách gửi về nhà còn lại của kỳ: điều chỉnh tăng hạn mức danh mục gửi về nhà
 *    (lấy từ Tiết kiệm tự do), để khoản chi không thành "vượt hạn mức".
 * 4. Ghi khoản chi gửi về nhà (tổng ¥, ghi chú số ₫ nhận, phí, tỷ giá).
 * Bọc trong `withReserveGuard`: lấn vào quỹ khẩn cấp 20 % thì phải có lý do.
 */
import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import * as sv from "@/db/savings-schema";
import * as s from "@/db/schema";
import { lineFor } from "@/domain/budget";
import type { LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { formatMoney, type Currency } from "@/domain/money";
import { tierFee, type RemitPlan } from "@/domain/remittance/advisor";
import { summarizeSend, type SendSummary } from "@/domain/remittance/send";
import { serviceKey, type ServiceStat } from "@/domain/remittance/services";
import { monthSchedule } from "@/domain/remittance/schedule";
import { quoteWithdrawal } from "@/domain/savings-pool";
import type { RemitSendOptions } from "@/contracts/tools";
import { computePeriodBudget, createBudgetAdjustment } from "./budget";
import type { Executor } from "./executor";
import { assertCanRelease, heldOf, insertGoalMovement, listGoals } from "./goals";
import { namedCategoryId } from "./loans";
import { findPeriodContainingDate } from "./periods";
import { buildRemitAdvice } from "./remit-advice";
import {
  bookInput,
  bookTerms,
  buildSavingsPoolVM,
  closeSavingsBook,
  withReserveGuard,
} from "./savings-pool";
import {
  buildRemittanceVM,
  expenseCategories,
  listRemitSends,
  readPayReceived,
  readRemittanceSettings,
  remittanceCategoryIds,
  writeRemitRecord,
} from "./tools";
import { createTransaction } from "./transactions";

export interface RemitSendChoice {
  /** D57 */
  serviceRate?: number | null | undefined;
  bonus?: boolean | undefined;
  /** D58 */
  recipientId?: string | null | undefined;
  fromFree: number;
  bookIds: string[];
  goals: { id: string; amount: number }[];
  /** D55: dịch vụ định dùng; đã có số liệu thật thì tính hao hụt theo dịch vụ đó. */
  service?: string | null | undefined;
}

/** D55: kế hoạch phí theo hao hụt thật của dịch vụ (nếu đã ghi số ₫ nhận ít nhất một lần). */
export async function planForService(
  ex: Executor,
  today: LocalDate,
  plan: RemitPlan,
  service: string | null | undefined,
): Promise<{ plan: RemitPlan; stat: ServiceStat | null }> {
  // D57: phí theo bậc (DCOM) + tỷ giá dịch vụ nhập mỗi lần đã chính xác; không ghép thêm hao hụt.
  if (!service?.trim() || plan.feeTiers.length > 0) return { plan, stat: null };
  const vm = await buildRemittanceVM(ex, today);
  const stat = vm.services.find((x) => serviceKey(x.service) === serviceKey(service)) ?? null;
  if (!stat) return { plan, stat: null };
  return { plan: { ...plan, feeFixedJpy: 0, feePct: Math.max(0, stat.avgLossPct) }, stat };
}

async function remitCategory(ex: Executor) {
  const [settings, cats] = await Promise.all([readRemittanceSettings(ex), expenseCategories(ex)]);
  const id = remittanceCategoryIds(settings, cats)[0] ?? null;
  return id ? (cats.find((c) => c.id === id) ?? null) : null;
}

async function budgetLeftFor(ex: Executor, today: LocalDate, categoryId: string | null) {
  if (!categoryId) return 0;
  const period = await findPeriodContainingDate(ex, today);
  if (!period || period.status === "closed") return 0;
  return Math.max(0, lineFor(await computePeriodBudget(ex, period), categoryId).remaining);
}

export async function buildRemitSendOptions(
  ex: Executor,
  today: LocalDate,
): Promise<RemitSendOptions> {
  const [pool, goalRows, accounts, category] = await Promise.all([
    buildSavingsPoolVM(ex, today),
    listGoals(ex),
    ex.select().from(s.accounts).where(isNull(s.accounts.archivedAt)),
    remitCategory(ex),
  ]);
  const goals = [];
  for (const g of goalRows.filter((x) => x.archivedAt === null)) {
    const held = await heldOf(ex, g.id);
    if (held > 0)
      goals.push({
        id: g.id,
        name: g.name,
        held,
        targetAmount: g.targetAmount,
        targetDate: g.targetDate,
      });
  }
  const usable = accounts.filter((a) => ["bank", "ewallet", "cash"].includes(a.type));
  return {
    today,
    free: {
      available: pool.available,
      reserve: pool.emergency.reserve,
      spendable: pool.emergency.spendable,
    },
    books: pool.books.map((b) => ({
      id: b.id,
      name: b.name,
      valueToday: b.valueToday,
      maturityDate: b.maturityDate,
      earlyRatePpm: b.earlyRatePpm,
      quote: b.withdrawToday!,
    })),
    goals,
    accounts: usable.map((a) => ({ id: a.id, name: a.name, type: a.type })),
    defaultAccountId: (usable.find((a) => a.type === "bank") ?? usable[0])?.id ?? null,
    category: category ? { id: category.id, name: category.name } : null,
    budgetLeft: await budgetLeftFor(ex, today, category?.id ?? null),
  };
}

/** Tóm tắt + đánh giá theo luật cho lựa chọn hiện tại (không ghi gì). */
export async function summarizeRemitSend(
  ex: Executor,
  today: LocalDate,
  choice: RemitSendChoice,
  currency: Currency,
): Promise<{ summary: SendSummary; advice: Awaited<ReturnType<typeof buildRemitAdvice>> }> {
  const [options, advice, settings] = await Promise.all([
    buildRemitSendOptions(ex, today),
    buildRemitAdvice(ex, today),
    readRemittanceSettings(ex),
  ]);
  const books = choice.bookIds.map((id) => {
    const b = options.books.find((x) => x.id === id);
    if (!b) throw new DomainError("NOT_FOUND", "Không tìm thấy sổ tiết kiệm đang gửi");
    return {
      id: b.id,
      name: b.name,
      payout: b.quote.payout,
      lostVsMaturity: b.quote.lostVsMaturity,
      lostAccrued: b.quote.lostAccrued,
      early: b.quote.early,
      termsKnown: b.quote.termsKnown,
      maturityDate: b.maturityDate,
    };
  });
  const goals = choice.goals
    .filter((g) => g.amount > 0)
    .map((g) => {
      const goal = options.goals.find((x) => x.id === g.id);
      if (!goal) throw new DomainError("NOT_FOUND", "Không tìm thấy quỹ đang giữ tiền");
      if (g.amount > goal.held)
        throw new DomainError(
          "VALIDATION",
          `Quỹ ${goal.name} chỉ đang giữ ${formatMoney(goal.held, currency)}`,
        );
      return { ...goal, amount: g.amount };
    });
  const summary = summarizeSend({
    fromFree: choice.fromFree,
    books,
    goals,
    budgetLeft: options.budgetLeft,
    free: options.free,
    plan: (await planForService(ex, today, settings.plan, choice.service)).plan,
    advice,
    fmt: (n) => formatMoney(n, currency),
    serviceRate: choice.serviceRate ?? null,
    bonus: choice.bonus === true,
    schedule: monthSchedule(
      today,
      await listRemitSends(
        ex,
        remittanceCategoryIds(settings, await expenseCategories(ex)),
        today,
        `${today.slice(0, 7)}-01` as LocalDate,
      ),
      settings.plan,
      (n) => formatMoney(n, currency),
      (await readPayReceived(ex)) ?? undefined,
    ),
  });
  return { summary, advice };
}

export async function executeRemitSend(
  ex: Executor,
  d: RemitSendChoice & {
    idempotencyKey: string;
    accountId: string;
    emergencyReason?: string | undefined;
  },
  today: LocalDate,
  currency: Currency,
): Promise<{ transactionId: string; replayed: boolean; summary: SendSummary | null }> {
  const prior = await ex
    .select({ id: s.transactions.id })
    .from(s.transactions)
    .where(eq(s.transactions.idempotencyKey, d.idempotencyKey))
    .get();
  // Gửi lại cùng khóa: sổ đã rút, không tính lại tóm tắt.
  if (prior) return { transactionId: prior.id, replayed: true, summary: null };
  const { summary } = await summarizeRemitSend(ex, today, d, currency);
  if (summary.totalJpy <= 0)
    throw new DomainError("VALIDATION", "Chọn số tiền hoặc nguồn tiền để gửi", {
      fromFree: ["Nhập số tiền"],
    });
  const period = await findPeriodContainingDate(ex, today);
  if (!period)
    throw new DomainError(
      "VALIDATION",
      "Kỳ này chưa có ngân sách. Đặt ngân sách ở trang Ngân sách rồi gửi tiền.",
    );
  if (period.status === "closed")
    throw new DomainError("PERIOD_CLOSED", "Kỳ này đã chốt, chưa ghi khoản gửi được.");
  const account = await ex
    .select()
    .from(s.accounts)
    .where(and(eq(s.accounts.id, d.accountId), isNull(s.accounts.archivedAt)))
    .get();
  if (!account || !["bank", "ewallet", "cash"].includes(account.type))
    throw new DomainError("VALIDATION", "Chọn tài khoản gửi tiền đi", {
      accountId: ["Tài khoản ngân hàng, ví hoặc tiền mặt"],
    });
  const money = (n: number) => formatMoney(n, currency);
  const settings = await readRemittanceSettings(ex);

  return withReserveGuard(ex, today, currency, d.emergencyReason, "Gửi tiền về nhà", async () => {
    // 1. Rút sổ → tiền về tài khoản.
    for (const id of d.bookIds) {
      const row = await ex.select().from(sv.savingsBooks).where(eq(sv.savingsBooks.id, id)).get();
      if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy sổ tiết kiệm");
      const quote = quoteWithdrawal(bookInput(row), bookTerms(row), today);
      const closed = await closeSavingsBook(ex, id, today);
      const payout = closed.row.payout ?? quote.payout;
      if (closed.replayed || payout <= 0) continue;
      await createTransaction(ex, {
        type: "adjustment",
        date: today,
        amount: payout,
        accountId: d.accountId,
        merchant: null,
        note: `Rút sổ ${row.name} để gửi về nhà${quote.early ? " (trước hạn)" : ""}`.slice(0, 200),
        splits: [],
        idempotencyKey: randomUUID(),
      });
    }
    // 2. Rút quỹ mục tiêu.
    for (const g of d.goals.filter((x) => x.amount > 0)) {
      await assertCanRelease(ex, g.id, g.amount);
      await insertGoalMovement(ex, {
        kind: "goal_release",
        goalId: g.id,
        periodId: period.id,
        fromCategoryId: null,
        amount: g.amount,
        reason: "Rút để gửi tiền về nhà",
        idempotencyKey: randomUUID(),
      });
    }
    // 3. Phần vượt ngân sách gửi về nhà của kỳ: lấy từ Tiết kiệm tự do (tăng hạn mức).
    const categoryId =
      (await remitCategory(ex))?.id ??
      (await namedCategoryId(ex, "expense", "Gửi tiền về nhà", "fixed"));
    const left = Math.max(0, lineFor(await computePeriodBudget(ex, period), categoryId).remaining);
    const extra = summary.totalJpy - left;
    if (extra > 0) {
      await createBudgetAdjustment(ex, {
        periodId: period.id,
        period,
        categoryId,
        amount: extra,
        reason: "Gửi tiền về nhà: lấy từ Tiết kiệm tự do",
        idempotencyKey: randomUUID(),
      });
    }
    // 4. Khoản chi gửi về nhà.
    const rateText = summary.rate ? summary.rate.toFixed(2).replace(".", ",") : null;
    const vnd = new Intl.NumberFormat("vi-VN").format(summary.receiveVnd);
    const tx = await createTransaction(ex, {
      type: "expense",
      date: today,
      amount: summary.totalJpy,
      accountId: d.accountId,
      merchant: "Gửi tiền về nhà",
      note: (rateText
        ? `Nhà nhận ≈ ${vnd} ₫ (tỷ giá ${rateText}, phí ${money(summary.feeJpy)})`
        : `Phí ${money(summary.feeJpy)}`
      ).slice(0, 200),
      splits: [{ categoryId, amount: summary.totalJpy }],
      idempotencyKey: d.idempotencyKey,
    });
    const recipientId = knownRecipient(settings.plan, d.recipientId);
    if (d.service?.trim() || d.serviceRate || recipientId)
      await writeRemitRecord(ex, tx.data.transaction.id, {
        service: d.service?.trim() || null,
        recipientId,
        ...(d.serviceRate
          ? { rate: d.serviceRate, receivedVnd: Math.round(summary.totalJpy * d.serviceRate) }
          : {}),
      });
    // 5. D57: phí bậc của dịch vụ (DCOM) trả thêm ngoài số gửi ⇒ một khoản chi riêng.
    const fee = tierFee(settings.plan, summary.totalJpy);
    if (fee !== null && fee > 0) {
      const feeCat = await namedCategoryId(ex, "expense", "Phí chuyển tiền", "one_off");
      await createTransaction(ex, {
        type: "expense",
        date: today,
        amount: fee,
        accountId: d.accountId,
        merchant: `Phí ${settings.plan.service || "gửi tiền"}`,
        note: "Phí lệnh gửi tiền về nhà",
        splits: [{ categoryId: feeCat, amount: fee }],
        idempotencyKey: `${d.idempotencyKey}:fee`,
      });
    }
    return { transactionId: tx.data.transaction.id, replayed: false, summary };
  });
}

/** D58: người nhận hợp lệ (có trong kế hoạch); không chọn ⇒ người nhận mặc định. */
function knownRecipient(plan: RemitPlan, id: string | null | undefined): string | null {
  const pick = id === undefined ? plan.defaultRecipientId : id;
  return pick && plan.recipients.some((r) => r.id === pick) ? pick : null;
}

/**
 * D58: "Đã gửi rồi, chỉ ghi lại" — lần gửi đã chuyển ngoài app: ghi khoản chi gửi về nhà (như ghi
 * tay), lưu dịch vụ / tỷ giá / số ₫ nhận / người nhận, và (tùy chọn) phí bậc thành khoản chi riêng.
 * Không rút sổ, quỹ hay điều chỉnh ngân sách.
 */
export async function recordRemitManual(
  ex: Executor,
  d: {
    idempotencyKey: string;
    accountId: string;
    date: LocalDate;
    amount: number;
    service?: string | null | undefined;
    serviceRate?: number | null | undefined;
    receivedVnd?: number | null | undefined;
    recipientId?: string | null | undefined;
    receiptOk?: boolean | undefined;
    withFee: boolean;
  },
  today: LocalDate,
  currency: Currency,
): Promise<{ transactionId: string; replayed: boolean; receivedVnd: number | null }> {
  const prior = await ex
    .select({ id: s.transactions.id })
    .from(s.transactions)
    .where(eq(s.transactions.idempotencyKey, d.idempotencyKey))
    .get();
  if (prior) return { transactionId: prior.id, replayed: true, receivedVnd: null };
  if (d.date > today)
    throw new DomainError("VALIDATION", "Ngày gửi không được sau hôm nay", {
      date: ["Chọn ngày đã gửi"],
    });
  const account = await ex
    .select()
    .from(s.accounts)
    .where(and(eq(s.accounts.id, d.accountId), isNull(s.accounts.archivedAt)))
    .get();
  if (!account || !["bank", "ewallet", "cash"].includes(account.type))
    throw new DomainError("VALIDATION", "Chọn tài khoản gửi tiền đi", {
      accountId: ["Tài khoản ngân hàng, ví hoặc tiền mặt"],
    });
  const settings = await readRemittanceSettings(ex);
  const categoryId =
    (await remitCategory(ex))?.id ??
    (await namedCategoryId(ex, "expense", "Gửi tiền về nhà", "fixed"));
  const receivedVnd =
    d.receivedVnd ?? (d.serviceRate ? Math.round(d.amount * d.serviceRate) : null);
  const service = d.service?.trim() || settings.plan.service || null;
  const vndText = receivedVnd
    ? `Nhà nhận ${new Intl.NumberFormat("vi-VN").format(receivedVnd)} ₫`
    : null;
  const tx = await createTransaction(ex, {
    type: "expense",
    date: d.date,
    amount: d.amount,
    accountId: d.accountId,
    merchant: "Gửi tiền về nhà",
    note:
      ([vndText, service ? `qua ${service}` : null].filter(Boolean).join(" ") || null)?.slice(
        0,
        200,
      ) ?? null,
    splits: [{ categoryId, amount: d.amount }],
    idempotencyKey: d.idempotencyKey,
  });
  const transactionId = tx.data.transaction.id;
  await writeRemitRecord(ex, transactionId, {
    service,
    receivedVnd,
    rate: d.serviceRate ?? null,
    recipientId: knownRecipient(settings.plan, d.recipientId),
    receiptOk: d.receiptOk ?? false,
  });
  const fee = d.withFee ? tierFee(settings.plan, d.amount) : null;
  if (fee !== null && fee > 0) {
    const feeCat = await namedCategoryId(ex, "expense", "Phí chuyển tiền", "one_off");
    await createTransaction(ex, {
      type: "expense",
      date: d.date,
      amount: fee,
      accountId: d.accountId,
      merchant: `Phí ${service || "gửi tiền"}`,
      note: `Phí lệnh gửi tiền về nhà (${formatMoney(d.amount, currency)})`.slice(0, 200),
      splits: [{ categoryId: feeCat, amount: fee }],
      idempotencyKey: `${d.idempotencyKey}:fee`,
    });
  }
  return { transactionId, replayed: false, receivedVnd };
}
