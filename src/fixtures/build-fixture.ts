/**
 * Bộ dữ liệu HƯ CẤU, xác định theo "hôm nay" (D11). Dùng chung cho stub query, seed và test.
 *
 * Bố cục thời gian (payDay 25):
 * - P = kỳ trước (đã qua hết), A = kỳ hiện tại (chứa `today`), B = kỳ kế.
 * - Giao dịch thật chỉ có ngày ≤ today. Khoản sẽ xảy ra sau today là `planned_items`.
 *
 * Ca bắt buộc (D6) có sẵn:
 * - A · Ăn ngoài: base 30.000, đã chi 36.000, transfer 2.000 từ Mua sắm (A), advance 4.000 từ (B, Ăn ngoài)
 *   → adjustedLimit 36.000, remaining 0.
 * - B · Ăn ngoài: base 30.000, advanceOut 4.000 → remaining 26.000.
 *   Dashboard: "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000".
 *
 * Có sẵn: lương ngày 25, tiền nhà, quẹt thẻ + trả thẻ (transfer bank→thẻ, khớp kế hoạch),
 * nạp PASMO (transfer bank→PASMO) + đi tàu (expense trên PASMO), rút tiền ATM có phí,
 * hoàn tiền, kế hoạch quá hạn/sắp đến/đã khớp, thu đã xác nhận và chưa xác nhận.
 */
import {
  addDays,
  makeLocalDate,
  minDate,
  parseLocalDate,
  payPeriodContaining,
  type DateRange,
  type LocalDate,
} from "@/domain/dates";
import type {
  AccountRow,
  BudgetAllocationRow,
  BudgetMovementRow,
  BudgetPeriodRow,
  CategoryRow,
  GoalRow,
  PayScheduleRow,
  PeriodReviewFlagRow,
  PeriodSnapshotRow,
  PlannedItemRow,
  SettingsRow,
  TransactionRow,
  TransactionSplitRow,
} from "@/db/schema";

export const FIXTURE_PAY_DAY = 25;

/** Id cố định, dễ đọc trong test và URL. */
export const FX = {
  accounts: { cash: "acc_cash", bank: "acc_bank", pasmo: "acc_pasmo", card: "acc_card" },
  categories: {
    rent: "cat_rent",
    dining: "cat_dining",
    groceries: "cat_groceries",
    train: "cat_train",
    shopping: "cat_shopping",
    utilities: "cat_utilities",
    fees: "cat_fees",
    income: "cat_income",
  },
  goals: { travel: "goal_travel" },
  movements: { transferA: "mv_transfer_shopping_dining_A", advanceA: "mv_advance_dining_B_to_A" },
} as const;

/** Khóa idempotency cố định của các movement mẫu (dùng trong test gửi lại). */
export const FIXTURE_KEYS = {
  transferA: "00000000-0000-4000-8000-00000000a001",
  advanceA: "00000000-0000-4000-8000-00000000a002",
} as const;

export interface Fixture {
  today: LocalDate;
  payDay: number;
  periods: { previous: DateRange; current: DateRange; next: DateRange };
  settings: SettingsRow;
  payScheduleHistory: PayScheduleRow[];
  accounts: AccountRow[];
  goals: GoalRow[];
  categories: CategoryRow[];
  transactions: TransactionRow[];
  transactionSplits: TransactionSplitRow[];
  plannedItems: PlannedItemRow[];
  budgetPeriods: BudgetPeriodRow[];
  budgetAllocations: BudgetAllocationRow[];
  budgetMovements: BudgetMovementRow[];
  periodSnapshots: PeriodSnapshotRow[];
  periodReviewFlags: PeriodReviewFlagRow[];
}

/** Timestamp kỹ thuật xác định: 12:00 Tokyo (03:00Z) của ngày đó + `seq` giây. */
export function fixtureTimestamp(date: LocalDate, seq = 0): number {
  return Date.parse(`${date}T03:00:00Z`) + seq * 1000;
}

export const periodIdFor = (start: LocalDate) => `per_${start}`;

type TxSpec =
  | {
      type: "income" | "expense" | "refund";
      date: LocalDate;
      account: string;
      amount: number;
      category: string;
      merchant?: string;
      note?: string;
    }
  | {
      type: "transfer";
      date: LocalDate;
      account: string;
      toAccount: string;
      amount: number;
      note?: string;
      fee?: { amount: number; category: string };
    };

export function buildFixture(today: LocalDate): Fixture {
  const payDay = FIXTURE_PAY_DAY;
  const current = payPeriodContaining(today, payDay);
  const previous = payPeriodContaining(addDays(current.start, -1), payDay);
  const next = payPeriodContaining(current.endExclusive, payDay);
  const { accounts: A, categories: C } = FX;

  const at = (period: DateRange, offset: number) => addDays(period.start, offset);
  /** Ngày trong kỳ hiện tại, không vượt quá hôm nay. */
  const pastInCurrent = (offset: number) => minDate(at(current, offset), today);
  const isPast = (date: LocalDate) => date <= today;
  /**
   * Ngày 5 của tháng sau tháng bắt đầu kỳ (ngày trích nợ thẻ mẫu). Chọn ngày 5 để khoản trả kỳ kế
   * nằm trong tầm dự báo mặc định (ngày lương kế + 14 ngày), biểu đồ có mốc "Trả thẻ".
   */
  const cardDueAfter = (period: DateRange) => {
    const { year, month } = parseLocalDate(period.start);
    return month === 12 ? makeLocalDate(year + 1, 1, 5) : makeLocalDate(year, month + 1, 5);
  };

  // ------------------------------------------------------------------ settings
  const baseTs = fixtureTimestamp(previous.start);
  const settings: SettingsRow = {
    id: 1,
    payDay,
    budgetMode: "pay_period",
    reserveAmount: 30_000,
    forecastExtraDays: 14,
    currency: "JPY",
    moneyEpoch: 0,
    paydayEarly: true,
    onboardingCompleted: true,
    onboardingCompletedAt: baseTs,
    createdAt: baseTs,
    updatedAt: baseTs,
  };
  const payScheduleHistory: PayScheduleRow[] = [
    {
      id: "sched_1",
      payDay,
      budgetMode: "pay_period",
      effectiveFrom: previous.start,
      createdAt: baseTs,
    },
  ];

  // ------------------------------------------------------------------ accounts
  const account = (
    id: string,
    name: string,
    type: AccountRow["type"],
    openingBalance: number,
    sortOrder: number,
  ): AccountRow => ({
    id,
    name,
    type,
    openingBalance,
    openingDate: previous.start,
    includeInCashflow: type !== "credit_card",
    sortOrder,
    idempotencyKey: null,
    archivedAt: null,
    createdAt: baseTs,
    updatedAt: baseTs,
  });
  const accounts: AccountRow[] = [
    account(A.cash, "Tiền mặt", "cash", 25_000, 0),
    account(A.bank, "Ngân hàng chính", "bank", 380_000, 1),
    account(A.pasmo, "PASMO", "ewallet", 1_200, 2),
    account(A.card, "Thẻ tín dụng", "credit_card", -18_400, 3),
  ];

  const goals: GoalRow[] = [
    {
      id: FX.goals.travel,
      name: "Quỹ du lịch",
      targetAmount: 200_000,
      targetDate: null,
      note: null,
      sortOrder: 0,
      archivedAt: null,
      createdAt: baseTs,
      updatedAt: baseTs,
    },
  ];

  // ---------------------------------------------------------------- categories
  const category = (
    id: string,
    name: string,
    kind: CategoryRow["kind"],
    spendingGroup: CategoryRow["spendingGroup"],
    rolloverPolicy: CategoryRow["rolloverPolicy"],
    sortOrder: number,
    defaultLimit: number | null,
  ): CategoryRow => ({
    id,
    name,
    kind,
    spendingGroup,
    rolloverPolicy,
    rolloverGoalId: null,
    defaultLimit,
    sortOrder,
    idempotencyKey: null,
    archivedAt: null,
    createdAt: baseTs,
    updatedAt: baseTs,
  });
  const categories: CategoryRow[] = [
    category(C.rent, "Tiền nhà", "expense", "fixed", "return_unassigned", 0, 85_000),
    category(C.dining, "Ăn ngoài", "expense", "flexible", "carry", 1, 30_000),
    category(C.groceries, "Siêu thị", "expense", "essential", "carry", 2, 40_000),
    category(C.train, "Tàu điện", "expense", "essential", "return_unassigned", 3, 8_000),
    category(C.shopping, "Mua sắm", "expense", "flexible", "carry", 4, 15_000),
    category(C.utilities, "Tiện ích", "expense", "fixed", "return_unassigned", 5, 12_000),
    category(C.fees, "Phí giao dịch", "expense", "one_off", "return_unassigned", 6, 1_000),
    category(C.income, "Thu nhập", "income", null, "carry", 7, null),
  ];

  // -------------------------------------------------------------- transactions
  const specs: TxSpec[] = [];
  const trainOffsets = [1, 2, 3, 6, 8, 9, 10, 13, 15, 16, 17, 20, 22, 23];

  // Kỳ trước (P): đã qua hết.
  specs.push(
    {
      type: "income",
      date: at(previous, 0),
      account: A.bank,
      amount: 280_000,
      category: C.income,
      note: "Lương tháng",
    },
    {
      type: "transfer",
      date: at(previous, 1),
      account: A.bank,
      toAccount: A.pasmo,
      amount: 5_000,
      note: "Nạp PASMO",
    },
    {
      type: "expense",
      date: at(previous, 2),
      account: A.bank,
      amount: 85_000,
      category: C.rent,
      merchant: "Chủ nhà",
      note: "Tiền nhà",
    },
    {
      type: "expense",
      date: at(previous, 3),
      account: A.cash,
      amount: 4_280,
      category: C.groceries,
      merchant: "Siêu thị gần nhà",
    },
    {
      type: "expense",
      date: at(previous, 4),
      account: A.card,
      amount: 7_200,
      category: C.dining,
      merchant: "Quán cơm A",
    },
    {
      type: "transfer",
      date: at(previous, 5),
      account: A.bank,
      toAccount: A.cash,
      amount: 20_000,
      note: "Rút tiền ATM",
      fee: { amount: 220, category: C.fees },
    },
    {
      type: "expense",
      date: at(previous, 7),
      account: A.card,
      amount: 6_150,
      category: C.groceries,
      merchant: "Siêu thị gần nhà",
    },
    {
      type: "expense",
      date: at(previous, 9),
      account: A.cash,
      amount: 5_800,
      category: C.dining,
      merchant: "Quán mì B",
    },
    {
      type: "expense",
      date: at(previous, 10),
      account: A.card,
      amount: 9_800,
      category: C.shopping,
      merchant: "Cửa hàng quần áo",
    },
    {
      type: "expense",
      date: at(previous, 11),
      account: A.cash,
      amount: 5_320,
      category: C.groceries,
      merchant: "Chợ sáng",
    },
    {
      type: "expense",
      date: at(previous, 12),
      account: A.card,
      amount: 6_500,
      category: C.dining,
      merchant: "Quán cơm A",
    },
    {
      type: "expense",
      date: at(previous, 14),
      account: A.card,
      amount: 7_480,
      category: C.groceries,
      merchant: "Siêu thị gần nhà",
    },
    {
      type: "expense",
      date: at(previous, 15),
      account: A.bank,
      amount: 6_420,
      category: C.utilities,
      merchant: "Điện lực khu vực",
      note: "Tiền điện",
    },
    {
      type: "transfer",
      date: at(previous, 16),
      account: A.bank,
      toAccount: A.card,
      amount: 18_400,
      note: "Thanh toán thẻ tín dụng",
    },
    {
      type: "expense",
      date: at(previous, 18),
      account: A.bank,
      amount: 3_300,
      category: C.utilities,
      merchant: "Nhà mạng di động",
      note: "Cước điện thoại",
    },
    {
      type: "expense",
      date: at(previous, 18),
      account: A.cash,
      amount: 3_960,
      category: C.groceries,
      merchant: "Chợ sáng",
    },
    {
      type: "expense",
      date: at(previous, 19),
      account: A.cash,
      amount: 4_800,
      category: C.dining,
      merchant: "Tiệm bánh C",
    },
    {
      type: "expense",
      date: at(previous, 20),
      account: A.card,
      amount: 3_200,
      category: C.shopping,
      merchant: "Cửa hàng tạp hóa",
    },
    {
      type: "expense",
      date: at(previous, 21),
      account: A.card,
      amount: 6_840,
      category: C.groceries,
      merchant: "Siêu thị gần nhà",
    },
    {
      type: "refund",
      date: at(previous, 22),
      account: A.card,
      amount: 3_200,
      category: C.shopping,
      merchant: "Cửa hàng tạp hóa",
      note: "Trả hàng",
    },
    {
      type: "expense",
      date: at(previous, 24),
      account: A.card,
      amount: 7_200,
      category: C.dining,
      merchant: "Quán cơm A",
    },
    {
      type: "expense",
      date: at(previous, 25),
      account: A.cash,
      amount: 4_170,
      category: C.groceries,
      merchant: "Chợ sáng",
    },
  );
  for (const [i, offset] of trainOffsets.entries()) {
    specs.push({
      type: "expense",
      date: at(previous, offset),
      account: A.pasmo,
      amount: i % 2 === 0 ? 178 : 210,
      category: C.train,
      merchant: "Đi tàu",
    });
  }

  // Kỳ hiện tại (A): chỉ phần đã xảy ra (≤ today).
  specs.push(
    {
      type: "income",
      date: at(current, 0),
      account: A.bank,
      amount: 280_000,
      category: C.income,
      note: "Lương tháng",
    },
    {
      type: "transfer",
      date: pastInCurrent(1),
      account: A.bank,
      toAccount: A.pasmo,
      amount: 5_000,
      note: "Nạp PASMO",
    },
  );
  // Ca bắt buộc: Ăn ngoài A luôn đủ 36.000 (ngày bị kẹp ≤ today).
  const diningA: [number, string, number, string][] = [
    [1, A.card, 8_000, "Quán cơm A"],
    [3, A.cash, 6_500, "Quán mì B"],
    [6, A.card, 5_500, "Quán cơm A"],
    [9, A.card, 7_000, "Nhà hàng lẩu D"],
    [12, A.cash, 4_000, "Tiệm bánh C"],
    [15, A.card, 5_000, "Quán cơm A"],
  ];
  for (const [offset, acc, amount, merchant] of diningA) {
    specs.push({
      type: "expense",
      date: pastInCurrent(offset),
      account: acc,
      amount,
      category: C.dining,
      merchant,
    });
  }
  const optionalA: TxSpec[] = [
    {
      type: "expense",
      date: at(current, 2),
      account: A.bank,
      amount: 85_000,
      category: C.rent,
      merchant: "Chủ nhà",
      note: "Tiền nhà",
    },
    {
      type: "expense",
      date: at(current, 2),
      account: A.cash,
      amount: 3_870,
      category: C.groceries,
      merchant: "Chợ sáng",
    },
    {
      type: "expense",
      date: at(current, 4),
      account: A.card,
      amount: 6_800,
      category: C.shopping,
      merchant: "Cửa hàng gia dụng",
    },
    {
      type: "expense",
      date: at(current, 5),
      account: A.card,
      amount: 7_120,
      category: C.groceries,
      merchant: "Siêu thị gần nhà",
    },
    {
      type: "expense",
      date: at(current, 8),
      account: A.cash,
      amount: 4_560,
      category: C.groceries,
      merchant: "Chợ sáng",
    },
    {
      type: "expense",
      date: at(current, 11),
      account: A.card,
      amount: 6_290,
      category: C.groceries,
      merchant: "Siêu thị gần nhà",
    },
    {
      type: "expense",
      date: at(current, 14),
      account: A.cash,
      amount: 2_980,
      category: C.groceries,
      merchant: "Chợ sáng",
    },
  ];
  specs.push(...optionalA.filter((s) => isPast(s.date)));
  for (const [i, offset] of trainOffsets.entries()) {
    const date = at(current, offset);
    if (isPast(date)) {
      specs.push({
        type: "expense",
        date,
        account: A.pasmo,
        amount: i % 2 === 0 ? 178 : 210,
        category: C.train,
        merchant: "Đi tàu",
      });
    }
  }

  // Trả thẻ cho các lần quẹt của kỳ P vào ngày 10 tháng sau (thuộc kỳ A).
  const cardSwipesP = specs
    .filter(
      (s) =>
        s.type !== "transfer" &&
        s.account === A.card &&
        s.date >= previous.start &&
        s.date < previous.endExclusive,
    )
    .reduce((sum, s) => sum + (s.type === "refund" ? -s.amount : s.amount), 0);
  const cardDueA = cardDueAfter(current);
  const cardPaidA = isPast(cardDueA);
  if (cardPaidA) {
    specs.push({
      type: "transfer",
      date: cardDueA,
      account: A.bank,
      toAccount: A.card,
      amount: cardSwipesP,
      note: "Thanh toán thẻ tín dụng",
    });
  }

  // Sắp theo ngày để id tăng theo thời gian.
  specs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const transactions: TransactionRow[] = [];
  const transactionSplits: TransactionSplitRow[] = [];
  let txSeq = 0;
  let cardPaymentTxId: string | null = null;
  for (const spec of specs) {
    txSeq += 1;
    const id = `tx_${String(txSeq).padStart(4, "0")}`;
    const ts = fixtureTimestamp(spec.date, txSeq);
    const common = {
      id,
      date: spec.date,
      amount: spec.amount,
      accountId: spec.account,
      note: spec.note ?? null,
      externalId: null,
      idempotencyKey: null,
      feeOfTransactionId: null,
      deletedAt: null,
      createdAt: ts,
      updatedAt: ts,
    };
    if (spec.type === "transfer") {
      transactions.push({
        ...common,
        type: "transfer",
        toAccountId: spec.toAccount,
        merchant: null,
      });
      if (spec.toAccount === A.card && spec.date === cardDueA) cardPaymentTxId = id;
      if (spec.fee) {
        txSeq += 1;
        const feeId = `tx_${String(txSeq).padStart(4, "0")}`;
        transactions.push({
          ...common,
          id: feeId,
          type: "expense",
          amount: spec.fee.amount,
          toAccountId: null,
          merchant: null,
          note: "Phí rút tiền",
          feeOfTransactionId: id,
          createdAt: fixtureTimestamp(spec.date, txSeq),
          updatedAt: fixtureTimestamp(spec.date, txSeq),
        });
        transactionSplits.push({
          id: `split_${feeId}_1`,
          transactionId: feeId,
          categoryId: spec.fee.category,
          amount: spec.fee.amount,
          note: null,
          sortOrder: 0,
          spendingGroup: null,
        });
      }
    } else {
      transactions.push({
        ...common,
        type: spec.type,
        toAccountId: null,
        merchant: spec.merchant ?? null,
      });
      transactionSplits.push({
        id: `split_${id}_1`,
        transactionId: id,
        categoryId: spec.category,
        amount: spec.amount,
        note: null,
        sortOrder: 0,
        spendingGroup: null,
      });
    }
  }

  // Một giao dịch tách dòng (siêu thị + đồ gia dụng) ở kỳ trước.
  txSeq += 1;
  const splitTxId = `tx_${String(txSeq).padStart(4, "0")}`;
  const splitDate = at(previous, 26);
  transactions.push({
    id: splitTxId,
    type: "expense",
    date: splitDate,
    amount: 5_400,
    accountId: A.card,
    toAccountId: null,
    merchant: "Siêu thị gần nhà",
    note: "Tách: thực phẩm + đồ dùng",
    externalId: null,
    idempotencyKey: null,
    feeOfTransactionId: null,
    deletedAt: null,
    createdAt: fixtureTimestamp(splitDate, txSeq),
    updatedAt: fixtureTimestamp(splitDate, txSeq),
  });
  transactionSplits.push(
    {
      id: `split_${splitTxId}_1`,
      transactionId: splitTxId,
      categoryId: C.groceries,
      amount: 3_900,
      note: "Thực phẩm",
      sortOrder: 0,
      spendingGroup: null,
    },
    {
      id: `split_${splitTxId}_2`,
      transactionId: splitTxId,
      categoryId: C.shopping,
      amount: 1_500,
      note: "Đồ dùng",
      sortOrder: 1,
      spendingGroup: null,
    },
  );

  // ------------------------------------------------------------- planned items
  const cardSwipesA = transactions
    .filter(
      (t) =>
        t.deletedAt === null &&
        t.accountId === A.card &&
        t.date >= current.start &&
        t.date < current.endExclusive,
    )
    .reduce(
      (sum, t) => sum + (t.type === "refund" ? -t.amount : t.type === "expense" ? t.amount : 0),
      0,
    );
  const planned = (
    id: string,
    date: LocalDate,
    direction: "in" | "out",
    amount: number,
    accountId: string,
    categoryId: string | null,
    label: string,
    extra: Partial<PlannedItemRow> = {},
  ): PlannedItemRow => ({
    id,
    date,
    direction,
    amount,
    accountId,
    categoryId,
    label,
    note: null,
    confirmed: false,
    status: "planned",
    matchedTransactionId: null,
    matchRemainderChoice: null,
    idempotencyKey: null,
    createdAt: baseTs,
    updatedAt: baseTs,
    ...extra,
  });
  const plannedItems: PlannedItemRow[] = [
    planned(
      "plan_card_A",
      cardDueA,
      "out",
      cardSwipesP,
      A.bank,
      null,
      "Thanh toán thẻ tín dụng",
      cardPaidA && cardPaymentTxId
        ? { status: "matched", matchedTransactionId: cardPaymentTxId }
        : {},
    ),
    planned(
      "plan_electric_A",
      addDays(current.endExclusive, -5),
      "out",
      6_800,
      A.bank,
      C.utilities,
      "Tiền điện",
    ),
    planned(
      "plan_phone_A",
      addDays(current.endExclusive, -3),
      "out",
      3_300,
      A.bank,
      C.utilities,
      "Cước điện thoại",
    ),
    planned(
      "plan_friend_A",
      addDays(current.endExclusive, -6),
      "in",
      3_000,
      A.cash,
      C.income,
      "Bạn trả tiền ăn",
      { confirmed: true },
    ),
    planned(
      "plan_bonus_A",
      addDays(current.endExclusive, -2),
      "in",
      50_000,
      A.bank,
      C.income,
      "Thưởng cuối năm (chưa chắc)",
    ),
    planned("plan_salary_B", next.start, "in", 280_000, A.bank, C.income, "Lương tháng", {
      confirmed: true,
    }),
    planned("plan_rent_B", addDays(next.start, 2), "out", 85_000, A.bank, C.rent, "Tiền nhà"),
    planned(
      "plan_card_B",
      cardDueAfter(next),
      "out",
      Math.max(cardSwipesA, 1),
      A.bank,
      null,
      "Thanh toán thẻ tín dụng",
    ),
    planned(
      "plan_cancelled_A",
      addDays(current.start, 7),
      "out",
      12_000,
      A.bank,
      C.shopping,
      "Mua tai nghe (đã bỏ)",
      { status: "cancelled" },
    ),
  ];

  // ------------------------------------------------------------------- budget
  const period = (range: DateRange): BudgetPeriodRow => ({
    id: periodIdFor(range.start),
    start: range.start,
    endExclusive: range.endExclusive,
    mode: "pay_period",
    isTransition: false,
    status: "open",
    closedAt: null,
    createdAt: fixtureTimestamp(range.start),
  });
  const budgetPeriods = [period(previous), period(current), period(next)];
  const pA = periodIdFor(current.start);
  const pB = periodIdFor(next.start);

  // D6a: allocations của kỳ mới sinh từ default_limit của danh mục chi đang hoạt động.
  const baseAmounts: [string, number][] = categories
    .filter((c) => c.kind === "expense" && c.archivedAt === null && c.defaultLimit !== null)
    .map((c) => [c.id, c.defaultLimit as number]);
  const budgetAllocations: BudgetAllocationRow[] = [];
  for (const p of budgetPeriods) {
    for (const [categoryId, amount] of baseAmounts) {
      budgetAllocations.push({
        id: `alloc_${p.start}_${categoryId}`,
        periodId: p.id,
        categoryId,
        amount,
        createdAt: p.createdAt,
        updatedAt: p.createdAt,
      });
    }
  }

  const movementTs = fixtureTimestamp(pastInCurrent(15), 900);
  const budgetMovements: BudgetMovementRow[] = [
    {
      id: FX.movements.transferA,
      kind: "transfer",
      fromPeriodId: pA,
      fromCategoryId: C.shopping,
      toPeriodId: pA,
      toCategoryId: C.dining,
      toGoalId: null,
      fromGoalId: null,
      amount: 2_000,
      reason: "Bù ăn ngoài từ mua sắm",
      idempotencyKey: FIXTURE_KEYS.transferA,
      reversesMovementId: null,
      createdAt: movementTs,
    },
    {
      id: FX.movements.advanceA,
      kind: "advance",
      fromPeriodId: pB,
      fromCategoryId: C.dining,
      toPeriodId: pA,
      toCategoryId: C.dining,
      toGoalId: null,
      fromGoalId: null,
      amount: 4_000,
      reason: "Ứng ăn ngoài từ kỳ sau",
      idempotencyKey: FIXTURE_KEYS.advanceA,
      reversesMovementId: null,
      createdAt: movementTs + 1000,
    },
  ];

  return {
    today,
    payDay,
    periods: { previous, current, next },
    settings,
    payScheduleHistory,
    accounts,
    goals,
    categories,
    transactions,
    transactionSplits,
    plannedItems,
    budgetPeriods,
    budgetAllocations,
    budgetMovements,
    periodSnapshots: [],
    periodReviewFlags: [],
  };
}
