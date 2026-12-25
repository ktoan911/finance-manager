/**
 * D57: "Tiền ở quê" — cộng dồn mọi lần gửi về (₫ nhà nhận) cùng lãi, tính theo tháng — hàm thuần.
 *
 * Mô hình: một khoản tiền gửi lăn dần. Mỗi lần gửi cộng vào số dư từ hôm sau ngày gửi; lãi tính theo
 * ngày (số dư × lãi suất năm / 365) và nhập vào số dư cuối mỗi tháng. Tháng hiện tại hiện lãi tạm
 * tính tới hôm qua. Mỗi lần gửi cũng coi như một sổ kỳ hạn `vnTermMonths` tháng (mặc định 6) để
 * nhắc đáo hạn: tái tục cả gốc lẫn lãi, trừ khi kỳ mới kết thúc sau ngày cần dùng tiền.
 */
import {
  addDays,
  addMonths,
  daysInMonth,
  diffDays,
  makeLocalDate,
  parseLocalDate,
  type LocalDate,
} from "@/domain/dates";

export interface PotDeposit {
  date: LocalDate;
  vnd: number;
  jpy: number;
  /** true = chưa có số ₫ thật (ước tính theo tỷ giá ngày gửi). */
  estimated: boolean;
}

export interface PotSettings {
  ratePct: number;
  termMonths: number;
  openingVnd: number;
  openingDate: LocalDate | null;
  usageDate: LocalDate | null;
}

export interface PotMonthRow {
  month: string;
  deposited: number;
  interest: number;
  closing: number;
  /** Tháng hiện tại: lãi mới tạm tính tới hôm qua. */
  partial: boolean;
}

export interface PotTranche {
  startDate: LocalDate;
  amount: number;
  nextMaturity: LocalDate;
  daysLeft: number;
  valueAtMaturity: number;
  advice: { kind: "renew" | "mature"; text: string };
}

export interface PotLedger {
  /** Số dư hiện có (gồm lãi tạm tính tháng này). */
  balance: number;
  principal: number;
  interestTotal: number;
  interestThisMonth: number;
  months: PotMonthRow[];
  /** Sổ (mỗi lần gửi) theo ngày đáo hạn kế tiếp, gần nhất trước. */
  tranches: PotTranche[];
  estimatedCount: number;
}

const ym = (d: LocalDate) => d.slice(0, 7);
const fmtDay = (d: LocalDate) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

function trancheAdvice(maturity: LocalDate, s: PotSettings): PotTranche["advice"] {
  const renewEnd = addMonths(maturity, s.termMonths);
  if (s.usageDate !== null && renewEnd > s.usageDate)
    return {
      kind: "mature",
      text:
        maturity >= s.usageDate
          ? "Đã tới ngày cần dùng tiền: cho đáo hạn, không tái tục."
          : `Không tái tục: kỳ mới sẽ kết thúc ${fmtDay(renewEnd)}, sau ngày cần dùng tiền ${fmtDay(s.usageDate)}. Để tiền sẵn hoặc gửi kỳ ngắn hơn tới ngày đó.`,
    };
  return {
    kind: "renew",
    text: `Tái tục cả gốc lẫn lãi thêm ${s.termMonths} tháng${s.termMonths === 6 ? " (lãi 12 tháng cao hơn 6 tháng từ 0,1 điểm trở lên thì chọn 12 tháng)" : ""}.`,
  };
}

export function potLedger(
  depositsIn: readonly PotDeposit[],
  s: PotSettings,
  today: LocalDate,
): PotLedger {
  const deposits = depositsIn
    .filter((d) => d.vnd > 0 && d.date <= today)
    .map((d) => ({ date: d.date, vnd: d.vnd }));
  const firstDeposit = deposits.reduce<LocalDate | null>(
    (m, d) => (m === null || d.date < m ? d.date : m),
    null,
  );
  if (s.openingVnd > 0) {
    const od = s.openingDate && s.openingDate <= today ? s.openingDate : (firstDeposit ?? today);
    deposits.push({ date: od, vnd: s.openingVnd });
  }
  deposits.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const estimatedCount = depositsIn.filter(
    (d) => d.estimated && d.vnd > 0 && d.date <= today,
  ).length;
  const principal = deposits.reduce((a, d) => a + d.vnd, 0);
  if (deposits.length === 0)
    return {
      balance: 0,
      principal: 0,
      interestTotal: 0,
      interestThisMonth: 0,
      months: [],
      tranches: [],
      estimatedCount,
    };

  const daily = s.ratePct / 100 / 365;
  const months: PotMonthRow[] = [];
  let closing = 0;
  let idx = 0;
  let interestTotal = 0;
  let interestThisMonth = 0;
  const start = parseLocalDate(deposits[0]!.date);
  const t = parseLocalDate(today);
  let y = start.year;
  let m = start.month;
  while (y < t.year || (y === t.year && m <= t.month)) {
    const isCurrent = y === t.year && m === t.month;
    const lastDay = daysInMonth(y, m);
    let balance = closing;
    let deposited = 0;
    let interest = 0;
    for (let day = 1; day <= lastDay; day++) {
      const date = makeLocalDate(y, m, day);
      if (isCurrent && date >= today) {
        // Tiền gửi hôm nay vẫn cộng vào số dư, chưa có lãi.
        while (idx < deposits.length && deposits[idx]!.date <= today) {
          balance += deposits[idx]!.vnd;
          deposited += deposits[idx]!.vnd;
          idx++;
        }
        break;
      }
      // Lãi ngày hôm nay tính trên số dư đầu ngày (tiền gửi hôm nay có lãi từ ngày mai).
      interest += balance * daily;
      while (idx < deposits.length && deposits[idx]!.date === date) {
        balance += deposits[idx]!.vnd;
        deposited += deposits[idx]!.vnd;
        idx++;
      }
    }
    const rounded = Math.round(interest);
    interestTotal += rounded;
    if (isCurrent) {
      interestThisMonth = rounded;
      closing = balance + rounded;
    } else closing = balance + rounded;
    months.push({
      month: `${y}-${String(m).padStart(2, "0")}`,
      deposited,
      interest: rounded,
      closing,
      partial: isCurrent,
    });
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }

  const perTerm = (s.ratePct / 100) * (s.termMonths / 12);
  const tranches: PotTranche[] = deposits.map((d) => {
    let k = 1;
    let maturity = addMonths(d.date, s.termMonths);
    while (maturity < today) {
      k++;
      maturity = addMonths(d.date, s.termMonths * k);
    }
    return {
      startDate: d.date,
      amount: d.vnd,
      nextMaturity: maturity,
      daysLeft: diffDays(today, maturity),
      valueAtMaturity: Math.round(d.vnd * Math.pow(1 + perTerm, k)),
      advice: trancheAdvice(maturity, s),
    };
  });
  tranches.sort((a, b) => a.daysLeft - b.daysLeft);

  return {
    balance: closing,
    principal,
    interestTotal,
    interestThisMonth,
    months,
    tranches,
    estimatedCount,
  };
}

/** Tháng dương lịch trước tháng của `today` ("YYYY-MM"). */
export function previousMonth(today: LocalDate): string {
  return ym(addDays(makeLocalDate(parseLocalDate(today).year, parseLocalDate(today).month, 1), -1));
}
