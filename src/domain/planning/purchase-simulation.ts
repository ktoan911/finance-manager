/**
 * "Nếu mua món này?": mô phỏng một khoản mua trên bản sao của dự báo và ngân sách hiện có.
 *
 * Quy ước:
 * - Ngân sách luôn xét theo **ngày mua** (D5: quẹt thẻ là chi tiêu vào ngày mua), ở kỳ ngân sách
 *   chứa ngày mua. Kỳ chưa tạo: backend truyền bản xem trước theo hạn mức mặc định (D6a).
 * - Dòng tiền thanh khoản: tiền mặt/ngân hàng/ví → ra vào ngày mua; thẻ → ra vào **ngày trích**
 *   của kỳ sao kê chứa ngày mua (cộng vào nghĩa vụ hiện có của kỳ, không thêm dòng ra thứ hai),
 *   hoặc ngày trích người dùng nhập khi chưa cài lịch/khác lịch.
 * - Dự báo là số dư thanh khoản **cuối ngày** (D7), liên tiếp từ hôm nay. Khoản ra ở ngày `d` làm
 *   giảm mọi điểm có ngày ≥ `d`. Ngày ra ngoài tầm dự báo → `outsideHorizon`, đáy không đổi.
 * - "Còn tiêu được đến kỳ lương" chỉ đổi khi ngày ra thuộc `[hôm nay, ngày lương kế)` (nửa mở).
 * - Hàm thuần: không sửa `baseline` (kiểm bằng test với đối tượng đóng băng).
 */
import { isLocalDate, type DateRange, type LocalDate } from "../dates";
import { yen, type Yen } from "../money";
import {
  statementPeriodContaining,
  type CardScheduleInput,
  type StatementPeriod,
} from "./card-statement";
import { ensure } from "./issues";

export interface ForecastPointLike {
  date: LocalDate;
  /** Số dư thanh khoản cuối ngày. */
  balance: Yen;
}

/** Khớp các trường của `BudgetLine` từ `computeBudgetPeriod` (D6). */
export interface BudgetLineLike {
  categoryId: string | null;
  adjustedLimit: Yen;
  spent: Yen;
  remaining: Yen;
}

export interface BudgetPeriodSnapshot {
  range: DateRange;
  /** `default_preview`: kỳ chưa tạo, số liệu theo hạn mức mặc định (D6a). */
  source: "stored" | "default_preview";
  lines: readonly BudgetLineLike[];
}

export interface PurchaseBaseline {
  today: LocalDate;
  nextPayday: LocalDate;
  /** Điểm cuối ngày liên tiếp từ hôm nay (`Forecast.points` của dòng tiền). */
  forecast: readonly ForecastPointLike[];
  availableUntilPayday: Yen;
  /** Các kỳ ngân sách có thể chứa ngày mua (kỳ hiện tại, kỳ sau…). */
  budgetPeriods: readonly BudgetPeriodSnapshot[];
}

export type PurchaseMethod =
  /** Tiền mặt, ngân hàng hoặc ví (tài khoản thanh khoản): tiền ra vào ngày mua. */
  | { kind: "cash"; accountId: string }
  /**
   * Thẻ: tiền ra vào ngày trích. `paymentDate` (nếu có) thay ngày tính từ lịch; cần ít nhất một
   * trong `schedule` hoặc `paymentDate`.
   */
  | {
      kind: "card";
      cardAccountId: string;
      schedule?: CardScheduleInput | null;
      paymentDate?: LocalDate | null;
    };

export interface PurchaseDraft {
  label?: string;
  /** > 0. */
  amount: Yen;
  /** Ngày mua, từ hôm nay trở đi. */
  date: LocalDate;
  /** Danh mục chi. */
  categoryId: string;
  method: PurchaseMethod;
}

export interface PurchaseBudgetValues {
  adjustedLimit: Yen;
  spent: Yen;
  remaining: Yen;
}

export type BudgetEffect =
  | {
      status: "ok";
      period: DateRange;
      source: BudgetPeriodSnapshot["source"];
      categoryId: string;
      /** `false` nếu danh mục chưa có dòng trong kỳ (coi như hạn mức 0). */
      lineFound: boolean;
      before: PurchaseBudgetValues;
      after: PurchaseBudgetValues;
      /** Chênh lệch "còn lại" = −số tiền. */
      remainingDelta: Yen;
      /** Còn lại sau mua < 0. */
      overBudgetAfter: boolean;
    }
  | { status: "unavailable"; reason: "no_budget_period" };

export interface LowestPoint {
  date: LocalDate;
  balance: Yen;
}

export interface LowestEffect {
  before: LowestPoint;
  after: LowestPoint;
  /** after.balance − before.balance (≤ 0). */
  amountDelta: Yen;
  dateChanged: boolean;
}

export type SimulationGap = "no_forecast" | "no_budget_period" | "missing_card_schedule";

export interface PurchaseSimulation {
  /** Ngày tiền rời phạm vi thanh khoản; `null` nếu chưa tính được (thẻ chưa có lịch/ngày trích). */
  outflowDate: LocalDate | null;
  /** Kỳ sao kê chứa ngày mua (mua bằng thẻ có lịch). */
  statement: StatementPeriod | null;
  budget: BudgetEffect;
  /** `null` nếu không có dự báo hoặc chưa biết ngày ra. */
  lowest: LowestEffect | null;
  /** Ngày đầu tiên số dư cuối ngày < 0, trước/sau. */
  firstNegative: { before: LocalDate | null; after: LocalDate | null } | null;
  /** `delta = null` nếu chưa biết ngày ra. */
  availableUntilPayday: { before: Yen; after: Yen | null; delta: Yen | null };
  /** Ngày ra sau điểm dự báo cuối cùng: UI ghi ngày và mở cài đặt tầm nhìn. */
  outsideHorizon: boolean;
  /** Đường "Sau khi mua" (mảng mới; bằng đường gốc nếu không đổi). */
  afterForecast: ForecastPointLike[];
  /** Những phần chưa tính được, để UI ghi rõ. */
  gaps: SimulationGap[];
}

function lowestOf(points: readonly ForecastPointLike[]): LowestPoint | null {
  let best: ForecastPointLike | null = null;
  for (const p of points) if (best === null || p.balance < best.balance) best = p;
  return best ? { date: best.date, balance: best.balance } : null;
}

function firstNegativeOf(points: readonly ForecastPointLike[]): LocalDate | null {
  return points.find((p) => p.balance < 0)?.date ?? null;
}

/**
 * Mô phỏng "Nếu mua món này?". Trả về chênh lệch "còn lại" của danh mục (theo kỳ chứa ngày mua),
 * chênh lệch số dư thấp nhất (ngày + số tiền) và chênh lệch "Còn tiêu được đến kỳ lương".
 * Không sửa `baseline` hay `purchase`.
 */
export function simulatePurchase(
  baseline: PurchaseBaseline,
  purchase: PurchaseDraft,
): PurchaseSimulation {
  ensure(isLocalDate(baseline.today), "today không hợp lệ");
  ensure(isLocalDate(baseline.nextPayday), "nextPayday không hợp lệ");
  ensure(isLocalDate(purchase.date), `Ngày mua không hợp lệ: ${String(purchase.date)}`);
  ensure(purchase.amount > 0, "Số tiền mua phải > 0");
  ensure(purchase.date >= baseline.today, "Ngày mua phải từ hôm nay trở đi");
  for (let i = 1; i < baseline.forecast.length; i++) {
    ensure(
      baseline.forecast[i - 1]!.date < baseline.forecast[i]!.date,
      "Dự báo phải tăng dần theo ngày",
    );
  }
  const amount = purchase.amount;
  const gaps: SimulationGap[] = [];

  // --- Ngày tiền ra -------------------------------------------------------
  let outflowDate: LocalDate | null = null;
  let statement: StatementPeriod | null = null;
  const m = purchase.method;
  if (m.kind === "cash") {
    outflowDate = purchase.date;
  } else {
    if (m.schedule) statement = statementPeriodContaining(m.schedule, purchase.date);
    if (m.paymentDate != null) {
      ensure(isLocalDate(m.paymentDate), `Ngày trích không hợp lệ: ${String(m.paymentDate)}`);
      ensure(m.paymentDate >= purchase.date, "Ngày trích phải từ ngày mua trở đi");
      outflowDate = m.paymentDate;
    } else if (statement) {
      outflowDate = statement.paymentDate;
    } else {
      gaps.push("missing_card_schedule");
    }
  }

  // --- Ngân sách (theo ngày mua) -----------------------------------------
  const snap = baseline.budgetPeriods.find(
    (p) => p.range.start <= purchase.date && purchase.date < p.range.endExclusive,
  );
  let budget: BudgetEffect;
  if (!snap) {
    budget = { status: "unavailable", reason: "no_budget_period" };
    gaps.push("no_budget_period");
  } else {
    const line = snap.lines.find((l) => l.categoryId === purchase.categoryId);
    const before: PurchaseBudgetValues = line
      ? { adjustedLimit: line.adjustedLimit, spent: line.spent, remaining: line.remaining }
      : { adjustedLimit: yen(0), spent: yen(0), remaining: yen(0) };
    const after: PurchaseBudgetValues = {
      adjustedLimit: before.adjustedLimit,
      spent: yen(before.spent + amount),
      remaining: yen(before.remaining - amount),
    };
    budget = {
      status: "ok",
      period: { ...snap.range },
      source: snap.source,
      categoryId: purchase.categoryId,
      lineFound: line !== undefined,
      before,
      after,
      remainingDelta: yen(-amount),
      overBudgetAfter: after.remaining < 0,
    };
  }

  // --- Dòng tiền ----------------------------------------------------------
  const afterForecast: ForecastPointLike[] = baseline.forecast.map((p) => ({
    date: p.date,
    balance: outflowDate !== null && p.date >= outflowDate ? yen(p.balance - amount) : p.balance,
  }));
  const last = baseline.forecast[baseline.forecast.length - 1];
  const outsideHorizon = outflowDate !== null && last !== undefined && outflowDate > last.date;
  if (baseline.forecast.length === 0) gaps.push("no_forecast");

  const lowBefore = lowestOf(baseline.forecast);
  const lowAfter = lowestOf(afterForecast);
  const lowest: LowestEffect | null =
    lowBefore && lowAfter && outflowDate !== null
      ? {
          before: lowBefore,
          after: lowAfter,
          amountDelta: yen(lowAfter.balance - lowBefore.balance),
          dateChanged: lowAfter.date !== lowBefore.date,
        }
      : null;
  const firstNegative =
    baseline.forecast.length > 0 && outflowDate !== null
      ? { before: firstNegativeOf(baseline.forecast), after: firstNegativeOf(afterForecast) }
      : null;

  const availDelta =
    outflowDate === null ? null : outflowDate < baseline.nextPayday ? yen(-amount) : yen(0);

  return {
    outflowDate,
    statement,
    budget,
    lowest,
    firstNegative,
    availableUntilPayday: {
      before: baseline.availableUntilPayday,
      after: availDelta === null ? null : yen(baseline.availableUntilPayday + availDelta),
      delta: availDelta,
    },
    outsideHorizon,
    afterForecast,
    gaps,
  };
}
