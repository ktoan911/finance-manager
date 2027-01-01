/**
 * "Hôm nay còn tiêu được" (D47, thay bản "≈ ¥X/ngày" của UX #5).
 *
 * Mức của hôm nay được CHỐT từ đầu ngày rồi trừ dần theo chi tiêu trong ngày, nên con số chính
 * giảm đúng bằng số tiền vừa tiêu (bản cũ chia lại cả quỹ nên chỉ giảm 1/N, khó hiểu):
 * - Quỹ đầu ngày = Σ (còn lại + đã tiêu hôm nay), không âm, của các danh mục ngân sách không cố định
 *   (thiết yếu, linh hoạt, một lần, chưa gán nhóm), kẹp không vượt tiền khả dụng đến kỳ lương
 *   (cộng lại phần đã tiêu hôm nay). Khoản cố định (tiền nhà…) trả một lần nên không chia ngày.
 * - D68/D70: quỹ chia theo lịch đi làm/nghỉ, ngày nghỉ gấp `offRatio` lần ngày đi làm. Hôm nào
 *   tiêu lố thì trừ vào ngày đi làm trước; tiêu dư thì dồn sang các ngày nghỉ sau (`splitPool`).
 *   Mức đang giữ được dựng lại từ chi tiêu từng ngày của kỳ, không lưu riêng, nên sửa giao dịch
 *   cũ hay đổi hạn mức thì mọi số tự tính lại.
 * - Còn tiêu được hôm nay = mức hôm nay − đã tiêu hôm nay (âm = đã vượt).
 * - Từ mai: chia lại quỹ hiện tại cho các ngày sau hôm nay theo cùng luật.
 * Chưa có ngân sách kỳ này thì quỹ là tiền khả dụng đến kỳ lương và mọi khoản chi đều được tính.
 */
import type { OverviewVM } from "@/contracts/view-models/overview";
import { addDays, diffDays, type LocalDate } from "@/domain/dates";
import {
  countDays,
  dayInfo,
  splitPool,
  type DayKind,
  type DayRates,
  type DayReason,
  type WorkCalendar,
} from "@/domain/work-calendar";
import type { Currency } from "@/domain/money";

export interface AllowanceLine {
  category: { id: string; spendingGroup: string | null };
  remaining: number;
}

export interface TodayAllowance {
  /** Mức của hôm nay, chốt từ đầu ngày. */
  todayBudget: number;
  /** Đã tiêu hôm nay ở các danh mục được tính (chi − hoàn). */
  spentToday: number;
  /** todayBudget − spentToday; âm = đã vượt mức hôm nay. */
  leftToday: number;
  /** Hôm nay là ngày đi làm hay ngày nghỉ. */
  dayKind: DayKind;
  dayReason: DayReason;
  /** Mức mỗi ngày từ mai theo loại ngày; null khi hôm nay là ngày cuối của kỳ. */
  fromTomorrow: {
    work: number;
    off: number;
    workDays: number;
    offDays: number;
    /** Từng ngày sau hôm nay tới hết kỳ. */
    days: { date: LocalDate; kind: DayKind; amount: number }[];
  } | null;
  /** Tiêu lố những ngày trước (hoặc hôm nay) đang được trừ vào ngày đi làm. */
  workdaysReduced: boolean;
  /** D70: phần dư những ngày trước đã dồn sang các ngày nghỉ còn lại. */
  daysOffRaised: boolean;
  /** Số ngày còn lại của kỳ, tính cả hôm nay (≥ 1). */
  days: number;
  /** Quỹ đầu ngày đem chia (sau khi kẹp). */
  poolStart: number;
  /** Quỹ hiện tại (sau chi tiêu hôm nay, sau khi kẹp). */
  poolNow: number;
  /** "budget": từ ngân sách; "cash": chưa có ngân sách, tính theo tiền khả dụng. */
  basis: "budget" | "cash";
  /** Quỹ ngân sách lớn hơn tiền khả dụng nên bị kẹp. */
  limitedByCash: boolean;
}

/** Bước làm tròn xuống của con số mỗi ngày. */
export const ALLOWANCE_STEP: Record<Currency, number> = { JPY: 10, VND: 1_000 };

export function todayAllowance(input: {
  /** null khi kỳ chưa có ngân sách. */
  lines: readonly AllowanceLine[] | null;
  /** Chi tiêu hôm nay theo danh mục (chi − hoàn). */
  spentToday: ReadonlyMap<string, number>;
  /** Tiền khả dụng đến kỳ lương (đã trừ chi tiêu hôm nay). */
  available: number;
  today: LocalDate;
  /** Hết kỳ (nửa mở): kỳ ngân sách, hoặc ngày lương kế khi chưa có ngân sách. */
  endExclusive: LocalDate;
  currency: Currency;
  calendar: WorkCalendar;
  /** Đầu kỳ ngân sách và chi theo ngày từ đó; bỏ trống = không có lịch sử tiêu lố. */
  periodStart?: LocalDate;
  spentByDay?: readonly { date: LocalDate; categoryId: string; amount: number }[];
}): TodayAllowance {
  const days = Math.max(1, diffDays(input.today, input.endExclusive));
  const step = ALLOWANCE_STEP[input.currency];
  const floorStep = (n: number) => Math.floor(Math.max(0, n) / step) * step;

  let spentAll = 0;
  for (const v of input.spentToday.values()) spentAll += v;
  const cashNow = Math.max(0, input.available);
  const cashStart = Math.max(0, input.available + spentAll);

  let spentToday: number;
  let poolStart: number;
  let poolNow: number;
  let limitedByCash = false;
  let kept = null as { first: DayRates; last: DayRates } | null;
  const ratio = input.calendar.offRatio;
  if (input.lines === null) {
    spentToday = spentAll;
    poolStart = cashStart;
    poolNow = cashNow;
  } else {
    const flexible = input.lines.filter((l) => l.category.spendingGroup !== "fixed");
    spentToday = 0;
    let budgetStart = 0;
    let budgetNow = 0;
    for (const l of flexible) {
      const spent = input.spentToday.get(l.category.id) ?? 0;
      spentToday += spent;
      // D68: danh mục đã vượt (âm) trừ vào quỹ chung, nếu không thì tiêu lố ở đó không làm các
      // ngày sau giảm.
      budgetStart += l.remaining + spent;
      budgetNow += l.remaining;
    }
    budgetStart = Math.max(0, budgetStart);
    budgetNow = Math.max(0, budgetNow);
    poolStart = Math.min(budgetStart, cashStart);
    poolNow = Math.min(budgetNow, cashNow);
    limitedByCash = budgetStart > cashStart || budgetNow > cashNow;
    // Mức đã giữ từ các ngày trước của kỳ (theo ngân sách, rồi co theo tiền thật).
    const rates = keptRates(input, flexible);
    kept = rates;
    if (rates && budgetStart > poolStart) {
      const k = poolStart / budgetStart;
      const scale = (r: DayRates) => ({ work: r.work * k, off: r.off * k });
      kept = { first: scale(rates.first), last: scale(rates.last) };
    }
  }

  const { kind, reason } = dayInfo(input.calendar, input.today);
  const end = addDays(input.today, days);
  const tomorrow = addDays(input.today, 1);
  const nowRates = splitPool(
    poolStart,
    countDays(input.calendar, input.today, end),
    ratio,
    kept?.last,
  );
  const todayBudget = floorStep(nowRates[kind]);
  const left = countDays(input.calendar, tomorrow, end);
  const next = splitPool(poolNow, left, ratio, nowRates);
  const first = kept?.first ?? nowRates;
  const amounts = { work: floorStep(next.work), off: floorStep(next.off) };
  return {
    todayBudget,
    spentToday,
    leftToday: todayBudget - spentToday,
    dayKind: kind,
    dayReason: reason,
    fromTomorrow:
      days > 1
        ? {
            ...amounts,
            workDays: left.work,
            offDays: left.off,
            days: Array.from({ length: days - 1 }, (_, i) => {
              const date = addDays(tomorrow, i);
              const k = dayInfo(input.calendar, date).kind;
              return { date, kind: k, amount: amounts[k] };
            }),
          }
        : null,
    // So với mức đầu kỳ, chừa sai số làm tròn.
    workdaysReduced: left.work > 0 && left.off > 0 && first.work - next.work > step,
    daysOffRaised: left.off > 0 && nowRates.off - first.off > step,
    days,
    poolStart,
    poolNow,
    basis: input.lines === null ? "cash" : "budget",
    limitedByCash,
  };
}

/**
 * Chạy lại từng buổi sáng từ đầu kỳ tới hôm qua để biết mức đầu kỳ và mức đang giữ. Quỹ sáng ngày d
 * = còn lại hiện tại + mọi khoản đã chi từ d tới hôm nay, gộp các danh mục.
 */
function keptRates(
  input: {
    today: LocalDate;
    endExclusive: LocalDate;
    calendar: WorkCalendar;
    periodStart?: LocalDate;
    spentByDay?: readonly { date: LocalDate; categoryId: string; amount: number }[];
  },
  lines: readonly AllowanceLine[],
): { first: DayRates; last: DayRates } | null {
  const { periodStart, spentByDay, today, calendar } = input;
  if (!periodStart || !spentByDay || periodStart >= today) return null;
  const byDate = new Map<LocalDate, { categoryId: string; amount: number }[]>();
  for (const s of spentByDay) {
    const list = byDate.get(s.date);
    if (list) list.push(s);
    else byDate.set(s.date, [s]);
  }
  const balance = new Map(lines.map((l) => [l.category.id, l.remaining]));
  const pools: { date: LocalDate; pool: number }[] = [];
  for (let d = today; d >= periodStart; d = addDays(d, -1)) {
    for (const s of byDate.get(d) ?? []) {
      const cur = balance.get(s.categoryId);
      if (cur !== undefined) balance.set(s.categoryId, cur + s.amount);
    }
    if (d < today) {
      let pool = 0;
      for (const v of balance.values()) pool += v;
      pools.push({ date: d, pool });
    }
  }
  let out = null as { first: DayRates; last: DayRates } | null;
  for (const { date, pool } of pools.reverse()) {
    const days = countDays(calendar, date, input.endExclusive);
    const last: DayRates = splitPool(pool, days, calendar.offRatio, out?.last);
    out = { first: out?.first ?? last, last };
  }
  return out;
}

/** Mức hôm nay từ view-model Tổng quan: Trang chủ, bản tin sáng và trợ lý dùng chung. */
export function allowanceOfOverview(vm: OverviewVM, currency: Currency): TodayAllowance {
  const budget = vm.budget;
  return todayAllowance({
    lines: budget.isPreview ? null : budget.lines,
    spentToday: new Map(vm.spentToday.map((s) => [s.categoryId, s.amount])),
    available: vm.headline.availableUntilPayday,
    today: vm.today,
    endExclusive: budget.isPreview ? vm.nextPayday : budget.period.endExclusive,
    currency,
    calendar: vm.workCalendar,
    periodStart: budget.period.start,
    spentByDay: vm.spentByDay,
  });
}
