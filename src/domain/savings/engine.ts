import { addMonths, diffDays, type LocalDate } from "../dates";
import { formatYen, yen, type Yen } from "../money";
import type { SavingsIssue } from "./errors";
import { interestForYenDays, type RatePpm } from "./rate";
import { contributionDates, savingsEndDate } from "./schedule";
import { taxInterest, type TaxProfile } from "./tax";
import {
  assertSavingsInput,
  COMPOUNDING_MONTHS,
  type DepositProduct,
  type EarlyBreak,
  type InterestPayment,
  type MonthRow,
  type SavingsBook,
  type SavingsInput,
  type StrategyKey,
  type StrategyResult,
  type Valuation,
} from "./types";
import { annualYieldPpm } from "./yield";

interface Flow {
  date: LocalDate;
  amount: number;
}

const ZERO = BigInt(0);

// ---------------------------------------------------------------------------
// Lịch
// ---------------------------------------------------------------------------

/** Ngày xem kết quả = `addMonths(start, H)`. */
export function horizonEndDate(startDate: LocalDate, horizonMonths: number): LocalDate {
  return addMonths(startDate, horizonMonths);
}

/** Tiền gửi ban đầu và các lần góp; gộp hai khoản khi cùng ngày. */
export function depositSchedule(
  input: Parameters<typeof contributionDates>[0] &
    Pick<SavingsInput, "initialDeposit" | "monthlyDeposit">,
): { date: LocalDate; amount: Yen }[] {
  const dates = input.monthlyDeposit > 0 ? contributionDates(input) : [];
  const out = dates.map((date) => ({ date, amount: input.monthlyDeposit }));
  if (input.initialDeposit > 0) {
    if (out[0]?.date === input.startDate)
      out[0].amount = yen(input.initialDeposit + input.monthlyDeposit);
    else out.unshift({ date: input.startDate, amount: input.initialDeposit });
  }
  return out;
}

function stepDates(anchor: LocalDate, close: LocalDate, stepMonths: number | null): LocalDate[] {
  const out: LocalDate[] = [];
  if (stepMonths !== null) {
    for (let j = 1; ; j++) {
      const d = addMonths(anchor, stepMonths * j);
      if (d >= close) break;
      out.push(d);
    }
  }
  out.push(close);
  return out;
}

// ---------------------------------------------------------------------------
// Tài khoản tích số (積数): dùng cho sổ kỳ hạn, sổ góp chung ngày kết thúc và không kỳ hạn
// ---------------------------------------------------------------------------

interface AccountSpec {
  source: string;
  anchor: LocalDate;
  close: LocalDate;
  ratePpm: RatePpm;
  baseUnit: number;
  stepMonths: number | null;
  /**
   * Ở mỗi mốc giữa kỳ:
   * - `compound_gross`: nhập gốc lãi trước thuế, thuế tính một lần ở `close` (D15a-D);
   * - `pay_credit`: trả lãi, khấu trừ thuế, ghi có lãi ròng vào chính tài khoản (không kỳ hạn);
   * - `pay_out`: trả lãi, khấu trừ thuế, lãi ròng chuyển ra ngoài (lãi giữa kỳ → không kỳ hạn).
   */
  stepAction: "compound_gross" | "pay_credit" | "pay_out";
  /** Đã sắp theo ngày, mọi ngày trong `[anchor, close]`. */
  inflows: readonly Flow[];
  tax: TaxProfile;
}

interface AccountRun {
  payments: InterestPayment[];
  /** Lãi ròng giữa kỳ chuyển ra (pay_out). */
  paidOut: Flow[];
  /** Lãi ròng ghi có vào tài khoản (pay_credit), kể cả lần cuối. */
  credited: Flow[];
  contributed: number;
  /** Giá trị tại `close` sau lần trả lãi cuối (không gồm phần đã chuyển ra). */
  payout: number;
}

function pay(
  payments: InterestPayment[],
  date: LocalDate,
  source: string,
  gross: Yen,
  tax: TaxProfile,
): Yen {
  if (gross === 0) return yen(0);
  const t = taxInterest(gross, tax);
  payments.push({ date, source, gross, tax: t.tax, net: t.net, taxComponents: t.components });
  return t.net;
}

function runAccount(spec: AccountSpec): AccountRun {
  const unit = BigInt(spec.baseUnit);
  const dates = stepDates(spec.anchor, spec.close, spec.stepMonths);
  const payments: InterestPayment[] = [];
  const paidOut: Flow[] = [];
  const credited: Flow[] = [];
  let balance = 0;
  let contributed = 0;
  let creditedBeforeClose = 0;
  let pendingGross = 0;
  let finalNet = 0;
  let cursor = spec.anchor;
  let i = 0;
  let acc = ZERO;
  const accrueTo = (to: LocalDate) => {
    const days = diffDays(cursor, to);
    if (days > 0 && balance > 0) acc += (BigInt(balance) / unit) * unit * BigInt(days);
    cursor = to;
  };

  for (let k = 0; k < dates.length; k++) {
    const P = dates[k]!;
    acc = ZERO;
    while (i < spec.inflows.length && spec.inflows[i]!.date < P) {
      const f = spec.inflows[i]!;
      accrueTo(f.date);
      balance = yen(balance + f.amount);
      contributed += f.amount;
      i++;
    }
    accrueTo(P);
    const g = interestForYenDays(acc, spec.ratePpm);
    const last = k === dates.length - 1;
    if (spec.stepAction === "compound_gross") {
      if (!last) {
        balance = yen(balance + g);
        pendingGross += g;
        continue;
      }
      finalNet = pay(payments, P, spec.source, yen(pendingGross + g), spec.tax);
      continue;
    }
    const net = pay(payments, P, spec.source, g, spec.tax);
    if (last) {
      finalNet = net;
      if (spec.stepAction === "pay_credit" && net > 0) credited.push({ date: P, amount: net });
    } else if (spec.stepAction === "pay_credit") {
      balance = yen(balance + net);
      creditedBeforeClose += net;
      if (net > 0) credited.push({ date: P, amount: net });
    } else if (net > 0) {
      paidOut.push({ date: P, amount: net });
    }
  }
  while (i < spec.inflows.length) contributed += spec.inflows[i++]!.amount;
  return {
    payments,
    paidOut,
    credited,
    contributed,
    payout: yen(contributed + creditedBeforeClose + finalNet),
  };
}

// ---------------------------------------------------------------------------
// Chọn kỳ hạn
// ---------------------------------------------------------------------------

/**
 * Kỳ hạn cho một sổ mở ngày `open`. Mặc định dùng kỳ người dùng chọn (D15a-C).
 * Khi `autoFit`: trong kỳ chính + `termRates`, lấy các kỳ đáo hạn ≤ ngày xem, chọn lãi cao nhất
 * (hòa thì kỳ dài hơn). Không kỳ nào vừa thì giữ kỳ chính (sổ sẽ còn khóa).
 */
export function pickTerm(
  product: DepositProduct,
  open: LocalDate,
  end: LocalDate,
  autoFit: boolean,
): { termMonths: number; ratePpm: RatePpm } {
  const own = { termMonths: product.termMonths, ratePpm: product.ratePpm };
  if (!autoFit) return own;
  let best: { termMonths: number; ratePpm: RatePpm } | null = null;
  for (const c of [own, ...(product.termRates ?? [])]) {
    if (addMonths(open, c.termMonths) > end) continue;
    if (
      best === null ||
      c.ratePpm > best.ratePpm ||
      (c.ratePpm === best.ratePpm && c.termMonths > best.termMonths)
    ) {
      best = { termMonths: c.termMonths, ratePpm: c.ratePpm };
    }
  }
  return best ?? own;
}

// ---------------------------------------------------------------------------
// Mô phỏng
// ---------------------------------------------------------------------------

interface TermLot {
  open: LocalDate;
  principal: number;
  termMonths: number;
  ratePpm: RatePpm;
  origin: "deposit" | "rollover";
  rolledFromId: string | null;
}

interface Sim {
  input: SavingsInput;
  end: LocalDate;
  /** Thanh toán đến ngày xem (dùng chung cho hai cách định giá). */
  common: InterestPayment[];
  /** Thanh toán sau ngày xem của sổ khóa (chỉ định giá giữ đến đáo hạn). */
  heldOnly: InterestPayment[];
  ordinaryInflows: Flow[];
  books: SavingsBook[];
  /** Số nhận khi giữ đến đáo hạn của từng sổ khóa. */
  lockedHeld: Flow[];
  earlyMissing: boolean;
  earlyFallback: boolean;
  rolled: boolean;
  seq: number;
}

function sumField(list: readonly InterestPayment[], f: "gross" | "tax" | "net"): number {
  return list.reduce((s, p) => s + p[f], 0);
}

function runTermLots(sim: Sim, seeds: TermLot[]): void {
  const { input, end } = sim;
  const product = input.product;
  const autoFit = input.autoFitTerm ?? false;
  const baseUnit = product.interestBaseUnit ?? 1;
  const compoundMonths = COMPOUNDING_MONTHS[product.compounding];
  const interim = product.interimPayoutMonths ?? null;
  const queue = [...seeds];
  for (let q = 0; q < queue.length; q++) {
    const lot = queue[q]!;
    const id = `b${++sim.seq}`;
    const maturity = addMonths(lot.open, lot.termMonths);
    const run = runAccount({
      source: id,
      anchor: lot.open,
      close: maturity,
      ratePpm: lot.ratePpm,
      baseUnit,
      stepMonths: compoundMonths ?? interim,
      stepAction: compoundMonths !== null ? "compound_gross" : "pay_out",
      inflows: [{ date: lot.open, amount: lot.principal }],
      tax: input.tax,
    });
    const gross = yen(sumField(run.payments, "gross"));
    const tax = yen(sumField(run.payments, "tax"));
    const net = yen(sumField(run.payments, "net"));
    const book: SavingsBook = {
      id,
      origin: lot.origin,
      rolledFromId: lot.rolledFromId,
      openDate: lot.open,
      maturityDate: maturity,
      termMonths: lot.termMonths,
      ratePpm: lot.ratePpm,
      principal: yen(lot.principal),
      status: maturity <= end ? "matured" : "locked",
      grossInterest: gross,
      tax,
      netInterest: net,
      payout: yen(run.payout),
      toOrdinary: yen(0),
      rolledOver: yen(0),
      earlyBreak: null,
    };
    for (const f of run.paidOut) {
      if (f.date <= end) sim.ordinaryInflows.push(f);
    }

    if (book.status === "locked") {
      const before = run.payments.filter((p) => p.date <= end);
      const after = run.payments.filter((p) => p.date > end);
      sim.common.push(...before);
      sim.heldOnly.push(...after);
      sim.lockedHeld.push({ date: maturity, amount: lot.principal + sumField(after, "net") });
      book.earlyBreak = earlyBreakAt(sim, lot, end, sumField(before, "gross"), baseUnit);
      sim.books.push(book);
      continue;
    }

    sim.common.push(...run.payments);
    if (maturity < end) {
      const finalNet = run.payout - lot.principal;
      if (product.onMaturity === "rollover_principal_and_interest") {
        book.rolledOver = book.payout;
        const t = pickTerm(product, maturity, end, autoFit);
        queue.push({
          open: maturity,
          principal: run.payout,
          ...t,
          origin: "rollover",
          rolledFromId: id,
        });
        sim.rolled = true;
      } else if (product.onMaturity === "rollover_principal") {
        book.rolledOver = yen(lot.principal);
        book.toOrdinary = yen(finalNet);
        if (finalNet > 0) sim.ordinaryInflows.push({ date: maturity, amount: finalNet });
        const t = pickTerm(product, maturity, end, autoFit);
        queue.push({
          open: maturity,
          principal: lot.principal,
          ...t,
          origin: "rollover",
          rolledFromId: id,
        });
        sim.rolled = true;
      } else {
        book.toOrdinary = book.payout;
        sim.ordinaryInflows.push({ date: maturity, amount: run.payout });
      }
    }
    sim.books.push(book);
  }
}

/** Rút hết sổ khóa vào ngày xem: lãi đơn theo lãi rút sớm (hoặc không kỳ hạn, có nhãn). */
function earlyBreakAt(
  sim: Sim,
  lot: TermLot,
  end: LocalDate,
  interimGrossPaid: number,
  baseUnit: number,
): EarlyBreak | null {
  const p = sim.input.product;
  const early = p.earlyWithdrawalRatePpm ?? null;
  const rate = early ?? p.ordinaryRatePpm;
  if (rate === null) {
    sim.earlyMissing = true;
    return null;
  }
  if (early === null) sim.earlyFallback = true;
  const unit = BigInt(baseUnit);
  const yenDays = (BigInt(lot.principal) / unit) * unit * BigInt(diffDays(lot.open, end));
  // Lãi giữa kỳ đã trả không bị thu hồi (giả định giai đoạn 1); chỉ trả thêm phần còn thiếu.
  const gross = yen(Math.max(0, interestForYenDays(yenDays, rate) - interimGrossPaid));
  const t = taxInterest(gross, sim.input.tax);
  return {
    ratePpm: rate,
    rateSource: early === null ? "ordinary_fallback" : "early",
    gross,
    tax: t.tax,
    net: t.net,
    payout: yen(lot.principal + t.net),
  };
}

function runSingleBookCommonEnd(sim: Sim, deposits: Flow[]): void {
  const { input, end } = sim;
  const product = input.product;
  if (deposits.length === 0) return;
  const compoundMonths = COMPOUNDING_MONTHS[product.compounding];
  const id = `b${++sim.seq}`;
  const run = runAccount({
    source: id,
    anchor: input.startDate,
    close: end,
    ratePpm: product.ratePpm,
    baseUnit: product.interestBaseUnit ?? 1,
    stepMonths: compoundMonths ?? product.interimPayoutMonths ?? null,
    stepAction: compoundMonths !== null ? "compound_gross" : "pay_out",
    inflows: deposits,
    tax: input.tax,
  });
  sim.common.push(...run.payments);
  sim.ordinaryInflows.push(...run.paidOut);
  sim.books.push({
    id,
    origin: "deposit",
    rolledFromId: null,
    openDate: input.startDate,
    maturityDate: end,
    termMonths: input.horizonMonths,
    ratePpm: product.ratePpm,
    principal: yen(run.contributed),
    status: "matured",
    grossInterest: yen(sumField(run.payments, "gross")),
    tax: yen(sumField(run.payments, "tax")),
    netInterest: yen(sumField(run.payments, "net")),
    payout: yen(run.payout),
    toOrdinary: yen(0),
    rolledOver: yen(0),
    earlyBreak: null,
  });
}

/**
 * Mô phỏng một chiến lược trên lịch Tokyo. Hàm thuần, không sửa đầu vào.
 *
 * - `separate_books` (a): mỗi lần gửi mở một sổ có kỳ hạn riêng; đáo hạn trước ngày xem thì xử lý theo
 *   `onMaturity`; đáo hạn sau ngày xem thì sổ **còn khóa** (định giá hai cách).
 * - `single_book` (b): mặc định một sổ góp chung ngày kết thúc = ngày xem; mỗi lần góp hưởng lãi từ
 *   ngày vào. `per_contribution`: mỗi lần góp là một khoản có kỳ riêng (tính như (a)).
 * - `lump_sum` (c): chỉ tiền ban đầu, một sổ như (a). Là mốc tham chiếu khi có góp hằng tháng.
 * - `ordinary_only` (d): mọi khoản gửi ở không kỳ hạn.
 */
export function simulateStrategy(strategy: StrategyKey, input: SavingsInput): StrategyResult {
  assertSavingsInput(input);
  const end = savingsEndDate(input);
  const sim: Sim = {
    input,
    end,
    common: [],
    heldOnly: [],
    ordinaryInflows: [],
    books: [],
    lockedHeld: [],
    earlyMissing: false,
    earlyFallback: false,
    rolled: false,
    seq: 0,
  };
  const reserve = input.ordinaryReserve ?? 0;
  const autoFit = input.autoFitTerm ?? false;
  const product = input.product;

  let deposits: Flow[] =
    strategy === "lump_sum"
      ? input.initialDeposit > 0
        ? [{ date: input.startDate, amount: input.initialDeposit }]
        : []
      : depositSchedule(input);
  deposits = deposits.map((d) => ({ ...d }));

  // Tiền giữ lại ở không kỳ hạn (G06) lấy từ khoản gửi ngày đầu.
  let toInvest = deposits;
  if (reserve > 0 && strategy !== "ordinary_only") {
    const first = deposits[0];
    const usable = first && first.date === input.startDate ? Math.min(reserve, first.amount) : 0;
    if (usable > 0) {
      sim.ordinaryInflows.push({ date: input.startDate, amount: usable });
      toInvest = [{ ...first!, amount: first!.amount - usable }, ...deposits.slice(1)].filter(
        (d) => d.amount > 0,
      );
    }
  }

  const lotsFrom = (flows: Flow[]): TermLot[] =>
    flows.map((d) => ({
      open: d.date,
      principal: d.amount,
      ...pickTerm(product, d.date, end, autoFit),
      origin: "deposit" as const,
      rolledFromId: null,
    }));

  if (strategy === "ordinary_only") {
    sim.ordinaryInflows.push(...toInvest);
  } else if (
    strategy === "single_book" &&
    (input.singleBookMode ?? "common_end") === "common_end"
  ) {
    runSingleBookCommonEnd(sim, toInvest);
  } else {
    runTermLots(sim, lotsFrom(toInvest));
  }

  // Không kỳ hạn: một tài khoản, lãi theo tích số, trả mỗi 6 tháng từ ngày đầu và tại ngày xem.
  const ordinaryInflows = [...sim.ordinaryInflows].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );
  const ordinary = runAccount({
    source: "ordinary",
    anchor: input.startDate,
    close: end,
    ratePpm: product.ordinaryRatePpm ?? 0,
    baseUnit: 1,
    stepMonths: 6,
    stepAction: "pay_credit",
    inflows: ordinaryInflows,
    tax: input.tax,
  });
  sim.common.push(...ordinary.payments);
  const ordinaryLedger = [...ordinaryInflows, ...ordinary.credited]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((f) => ({ date: f.date, amount: yen(f.amount) }));

  const common = [...sim.common].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const books = [...sim.books].sort((a, b) =>
    a.openDate !== b.openDate
      ? a.openDate < b.openDate
        ? -1
        : 1
      : Number(a.id.slice(1)) - Number(b.id.slice(1)),
  );

  const totalPrincipal = yen(deposits.reduce((s, d) => s + d.amount, 0));
  const locked = books.filter((b) => b.status === "locked");
  const lockedPrincipal = yen(locked.reduce((s, b) => s + b.principal, 0));
  const depositFlows = deposits.map((d) => ({ date: d.date, amount: -d.amount }));

  const holdGross = sumField(common, "gross") + sumField(sim.heldOnly, "gross");
  const holdTax = sumField(common, "tax") + sumField(sim.heldOnly, "tax");
  const holdNet = yen(holdGross - holdTax);
  const holdFinal = yen(totalPrincipal + holdNet);
  const lockedHeldTotal = sim.lockedHeld.reduce((s, f) => s + f.amount, 0);
  const holdToMaturity: Valuation = {
    grossInterest: yen(holdGross),
    tax: yen(holdTax),
    netInterest: holdNet,
    finalTotal: holdFinal,
    yieldPpm: annualYieldPpm([
      ...depositFlows,
      { date: end, amount: holdFinal - lockedHeldTotal },
      ...sim.lockedHeld,
    ]),
  };

  let atEnd: Valuation | null = null;
  if (!sim.earlyMissing) {
    const eb = locked.map((b) => b.earlyBreak!);
    const gross = sumField(common, "gross") + eb.reduce((s, e) => s + e.gross, 0);
    const tax = sumField(common, "tax") + eb.reduce((s, e) => s + e.tax, 0);
    const net = yen(gross - tax);
    const finalTotal = yen(totalPrincipal + net);
    atEnd = {
      grossInterest: yen(gross),
      tax: yen(tax),
      netInterest: net,
      finalTotal,
      yieldPpm: annualYieldPpm([...depositFlows, { date: end, amount: finalTotal }]),
    };
  }

  const taxByComponent = input.tax.components.map((c) => ({
    key: c.key,
    label: c.label,
    amount: yen(
      [...common, ...sim.heldOnly].reduce(
        (s, p) => s + (p.taxComponents.find((x) => x.key === c.key)?.amount ?? 0),
        0,
      ),
    ),
  }));

  const issues: SavingsIssue[] = [];
  const assumptions: string[] = [
    "Ngày tính lãi theo lịch Tokyo, chưa tính ngày nghỉ ngân hàng; mẫu số 365 kể cả năm nhuận.",
  ];
  if (locked.length > 0) {
    issues.push({
      code: "term_exceeds_horizon",
      message: `${locked.length} khoản đáo hạn sau ngày xem; tổng gốc còn khóa ${formatYen(lockedPrincipal)}.`,
    });
  }
  if (sim.earlyMissing) {
    issues.push({
      code: "early_rate_missing",
      message: "Chưa tính được số rút sớm vì thiếu điều kiện rút và lãi không kỳ hạn.",
    });
  }
  if (
    product.ordinaryRatePpm === null &&
    (ordinaryInflows.length > 0 || strategy === "ordinary_only")
  ) {
    issues.push({
      code: "ordinary_rate_missing",
      message: "Chưa nhập lãi không kỳ hạn; phần tiền ở không kỳ hạn đang tính lãi 0%.",
    });
  }
  if (sim.earlyFallback) {
    assumptions.push("Rút trước hạn tạm dùng lãi không kỳ hạn do bạn nhập.");
  }
  if (sim.rolled) assumptions.push("Giả định lãi suất giữ nguyên qua các kỳ tái tục.");
  if (strategy === "single_book" && (input.singleBookMode ?? "common_end") === "common_end") {
    assumptions.push("Gửi góp vào một sổ: giả định chung ngày kết thúc là ngày xem.");
  }
  if (strategy === "lump_sum") assumptions.push("Gửi một lần chỉ dùng tiền ban đầu để tham chiếu.");

  const rates: number[] = [];
  if (strategy !== "ordinary_only") rates.push(...books.map((b) => b.ratePpm));
  if (ordinaryInflows.length > 0) rates.push(product.ordinaryRatePpm ?? 0);
  for (const b of locked) if (b.earlyBreak) rates.push(b.earlyBreak.ratePpm);
  const allRatesZero = rates.every((r) => r === 0);

  const result: StrategyResult = {
    strategy,
    startDate: input.startDate,
    endDate: end,
    totalPrincipal,
    atEnd,
    holdToMaturity,
    lastMaturityDate: locked.reduce((m, b) => (b.maturityDate > m ? b.maturityDate : m), end),
    lockedPrincipal,
    taxByComponent,
    payments: common,
    books,
    months: [],
    deposits: deposits.map((d) => ({ date: d.date, amount: yen(d.amount) })),
    ordinaryLedger,
    ordinaryFinalBalance: yen(ordinary.payout),
    allRatesZero,
    assumptions,
    issues,
  };
  return { ...result, months: buildMonthRows(result, input) };
}

// ---------------------------------------------------------------------------
// Thanh khoản và lịch tháng
// ---------------------------------------------------------------------------

/**
 * `L(d)`: số rút được vào ngày `d` mà không giảm lãi = số dư không kỳ hạn cuối ngày `d`
 * + số nhận của các sổ đáo hạn đúng ngày `d` (phần chưa chuyển sang không kỳ hạn).
 */
export function withdrawableOn(result: StrategyResult, date: LocalDate): Yen {
  let total = 0;
  for (const f of result.ordinaryLedger) if (f.date <= date) total += f.amount;
  for (const b of result.books) {
    if (b.status === "matured" && b.maturityDate === date) total += b.payout - b.toOrdinary;
  }
  return yen(total);
}

function buildMonthRows(result: StrategyResult, input: SavingsInput): MonthRow[] {
  const H = input.horizonMonths;
  const checkpoints = Array.from({ length: H + 1 }, (_, m) =>
    m === H ? result.endDate : addMonths(input.startDate, m),
  );
  const rowOf = (date: LocalDate) => {
    let lo = 0;
    let hi = H;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (checkpoints[mid]! >= date) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };
  const deposited = new Array<number>(H + 1).fill(0);
  const gross = new Array<number>(H + 1).fill(0);
  const tax = new Array<number>(H + 1).fill(0);
  const net = new Array<number>(H + 1).fill(0);
  const matured = new Array<number>(H + 1).fill(0);
  for (const d of result.deposits) deposited[rowOf(d.date)]! += d.amount;
  for (const p of result.payments) {
    const m = rowOf(p.date);
    gross[m]! += p.gross;
    tax[m]! += p.tax;
    net[m]! += p.net;
  }
  for (const b of result.books) {
    if (b.status === "matured") matured[rowOf(b.maturityDate)]! += b.payout;
  }
  const rows: MonthRow[] = [];
  let cumP = 0;
  let cumN = 0;
  for (let m = 0; m <= H; m++) {
    cumP += deposited[m]!;
    cumN += net[m]!;
    const balance = cumP + cumN;
    rows.push({
      month: m,
      date: checkpoints[m]!,
      deposited: yen(deposited[m]!),
      cumulativePrincipal: yen(cumP),
      grossInterest: yen(gross[m]!),
      tax: yen(tax[m]!),
      netInterest: yen(net[m]!),
      cumulativeNetInterest: yen(cumN),
      balance: yen(balance),
      withdrawableOnDate: yen(Math.min(balance, withdrawableOn(result, checkpoints[m]!))),
      maturedPayout: yen(matured[m]!),
    });
  }
  return rows;
}

/**
 * Lãi của một khoản giữ đến đáo hạn theo cấu hình sản phẩm (nhịp kép, lãi giữa kỳ, đơn vị gốc).
 * Lãi giữa kỳ (nếu có) được tính vào tổng. Dùng cho G05 và cho test tính tay.
 */
export function bookInterest(
  principal: Yen,
  ratePpm: RatePpm,
  openDate: LocalDate,
  maturityDate: LocalDate,
  product: Pick<DepositProduct, "compounding" | "interimPayoutMonths" | "interestBaseUnit">,
  tax: TaxProfile,
): { gross: Yen; tax: Yen; net: Yen; payments: readonly InterestPayment[] } {
  const compoundMonths = COMPOUNDING_MONTHS[product.compounding];
  const run = runAccount({
    source: "book",
    anchor: openDate,
    close: maturityDate,
    ratePpm,
    baseUnit: product.interestBaseUnit ?? 1,
    stepMonths: compoundMonths ?? product.interimPayoutMonths ?? null,
    stepAction: compoundMonths !== null ? "compound_gross" : "pay_out",
    inflows: principal > 0 ? [{ date: openDate, amount: principal }] : [],
    tax,
  });
  return {
    gross: yen(sumField(run.payments, "gross")),
    tax: yen(sumField(run.payments, "tax")),
    net: yen(sumField(run.payments, "net")),
    payments: run.payments,
  };
}
