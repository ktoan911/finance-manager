/**
 * Đối soát theo tài khoản và ngày: so số dư cuối ngày của sổ với số dư trên sao kê (cột số dư của tệp nhập).
 * Chênh lệch = số dư sổ − số dư sao kê (đúng quy ước trong thiết kế). Số dư thẻ tín dụng: dư nợ là âm,
 * người gọi tự đổi dấu "Dư nợ theo sao kê" trước khi đưa vào.
 */
import { addDays, compareDates, diffDays, type LocalDate } from "../dates";
import { yen, type Yen } from "../money";

export interface LedgerEntry {
  id?: string;
  date: LocalDate;
  /** Tác động lên số dư của tài khoản (thu/hoàn/chuyển đến +, chi/chuyển đi −, điều chỉnh theo dấu). */
  signedAmount: number;
  externalId?: string | null;
  description?: string;
}

export interface StatementEntry {
  line: number;
  date: LocalDate;
  signedAmount: number;
  /** Số dư sau dòng này theo sao kê (nếu có). */
  balance?: number | null;
  externalId?: string | null;
  description?: string;
}

export interface ReconcileInput {
  from: LocalDate;
  /** Bao gồm ngày này. */
  to: LocalDate;
  /** Số dư sổ ngay trước `from` (số dư cuối ngày `from − 1`). */
  ledgerOpening: number;
  ledger: readonly LedgerEntry[];
  statement: readonly StatementEntry[];
  /** Số dư đầu sao kê nếu người dùng nhập (cuối ngày trước `from`). */
  statementOpening?: number | null;
}

export type DayStatus =
  /** Sổ khớp sao kê. */
  | "match"
  /** Có chênh lệch. */
  | "difference"
  /** Không có số dư sao kê nào tới ngày này. */
  | "no_statement_balance";

export interface ReconcileDay {
  date: LocalDate;
  ledgerOpening: Yen;
  inflow: Yen;
  outflow: Yen;
  ledgerClosing: Yen;
  statementClosing: Yen | null;
  /** `true` nếu số dư sao kê là số của ngày trước đó được mang sang (ngày không có dòng sao kê). */
  statementCarriedForward: boolean;
  /** ledgerClosing − statementClosing. */
  difference: Yen | null;
  status: DayStatus;
  lines: LineDiff;
}

export interface LineDiff {
  /** Dòng sao kê không thấy trong sổ ("Thiếu trong sổ"). */
  missingInLedger: StatementEntry[];
  /** Giao dịch trong sổ không thấy trong sao kê ("Chỉ có trong sổ"). */
  onlyInLedger: LedgerEntry[];
  /** Cùng mã ngoài nhưng số tiền khác ("Số tiền khác"). */
  amountDiffers: { statement: StatementEntry; ledger: LedgerEntry }[];
}

export interface ReconcileResult {
  days: ReconcileDay[];
  /** Chênh số dư đầu: ledgerOpening − statementOpening, `null` nếu chưa nhập. */
  openingDifference: Yen | null;
  /** Số ngày có chênh lệch. */
  differenceDays: number;
  /** Chênh lệch ở ngày cuối (nếu có số sao kê), dùng cho tóm tắt. */
  closingDifference: Yen | null;
  /** `true` nếu không còn ngày nào cần xem và chênh số dư đầu bằng 0/chưa nhập. */
  reconciled: boolean;
}

/**
 * Thứ tự dòng của sao kê: `asc` (cũ trước, mặc định) hoặc `desc` (mới nhất trước, nhiều ngân hàng Nhật xuất
 * như vậy). Nhận dạng bằng chuỗi số dư giữa các dòng liền nhau (số dư sau dòng i+1 = số dư sau dòng i + số tiền
 * dòng i+1 nếu xuôi, ngược lại nếu đảo); không đủ số dư thì dựa vào ngày đầu/cuối tệp.
 */
export function detectStatementOrder(statement: readonly StatementEntry[]): "asc" | "desc" {
  const rows = [...statement].sort((a, b) => a.line - b.line);
  let asc = 0;
  let desc = 0;
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = rows[i] as StatementEntry;
    const b = rows[i + 1] as StatementEntry;
    if (a.balance == null || b.balance == null) continue;
    if (b.balance === a.balance + b.signedAmount) asc++;
    if (a.balance === b.balance + a.signedAmount) desc++;
  }
  if (asc !== desc) return desc > asc ? "desc" : "asc";
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (first && last && first.date !== last.date) return first.date > last.date ? "desc" : "asc";
  return "asc";
}

function emptyLineDiff(): LineDiff {
  return { missingInLedger: [], onlyInLedger: [], amountDiffers: [] };
}

function diffLines(statement: StatementEntry[], ledger: LedgerEntry[]): LineDiff {
  const out = emptyLineDiff();
  const remainingLedger = [...ledger];
  const leftStatement: StatementEntry[] = [];

  // 1. Ghép theo mã ngoài (khóa chắc chắn).
  for (const s of statement) {
    if (s.externalId) {
      const i = remainingLedger.findIndex((l) => l.externalId === s.externalId);
      if (i >= 0) {
        const [l] = remainingLedger.splice(i, 1) as [LedgerEntry];
        if (l.signedAmount !== s.signedAmount) out.amountDiffers.push({ statement: s, ledger: l });
        continue;
      }
    }
    leftStatement.push(s);
  }
  // 2. Phần còn lại ghép theo số tiền (cùng ngày), mỗi dòng sổ chỉ dùng một lần.
  for (const s of leftStatement) {
    const i = remainingLedger.findIndex((l) => l.signedAmount === s.signedAmount);
    if (i >= 0) {
      remainingLedger.splice(i, 1);
      continue;
    }
    out.missingInLedger.push(s);
  }
  out.onlyInLedger.push(...remainingLedger);
  return out;
}

export function reconcile(input: ReconcileInput): ReconcileResult {
  if (compareDates(input.to, input.from) < 0) {
    throw new RangeError("Ngày kết thúc phải từ ngày bắt đầu trở đi.");
  }
  const byDateLedger = new Map<LocalDate, LedgerEntry[]>();
  for (const l of input.ledger) {
    if (compareDates(l.date, input.from) < 0 || compareDates(l.date, input.to) > 0) continue;
    const list = byDateLedger.get(l.date) ?? [];
    list.push(l);
    byDateLedger.set(l.date, list);
  }
  const order = detectStatementOrder(input.statement);
  const byDateStatement = new Map<LocalDate, StatementEntry[]>();
  for (const s of input.statement) {
    if (compareDates(s.date, input.from) < 0 || compareDates(s.date, input.to) > 0) continue;
    const list = byDateStatement.get(s.date) ?? [];
    list.push(s);
    byDateStatement.set(s.date, list);
  }

  const days: ReconcileDay[] = [];
  let running = input.ledgerOpening;
  let lastStatementBalance: number | null = input.statementOpening ?? null;
  const span = diffDays(input.from, input.to);
  for (let n = 0; n <= span; n++) {
    const date = addDays(input.from, n);
    const ledger = byDateLedger.get(date) ?? [];
    const statement = byDateStatement.get(date) ?? [];
    // Ngày không có hoạt động ở cả hai phía: số dư giữ nguyên, không tạo dòng.
    if (ledger.length === 0 && statement.length === 0) continue;
    let inflow = 0;
    let outflow = 0;
    for (const l of ledger) {
      if (l.signedAmount >= 0) inflow += l.signedAmount;
      else outflow += -l.signedAmount;
    }
    const opening = running;
    running = opening + inflow - outflow;

    // Số dư sao kê của ngày = số dư của dòng cuối trong ngày có cột số dư (theo thứ tự dòng trong tệp).
    let stmtBalance: number | null = null;
    // Dòng sau cùng THEO THỜI GIAN trong ngày: cuối tệp nếu tệp cũ-trước, đầu tệp nếu mới-nhất-trước.
    const chronological = [...statement].sort((a, b) =>
      order === "asc" ? a.line - b.line : b.line - a.line,
    );
    for (const s of chronological) {
      if (s.balance !== undefined && s.balance !== null) stmtBalance = s.balance;
    }
    let carried = false;
    if (stmtBalance === null && lastStatementBalance !== null) {
      stmtBalance = lastStatementBalance;
      carried = true;
    }
    if (!carried && stmtBalance !== null) lastStatementBalance = stmtBalance;

    const difference = stmtBalance === null ? null : yen(running - stmtBalance);
    days.push({
      date,
      ledgerOpening: yen(opening),
      inflow: yen(inflow),
      outflow: yen(outflow),
      ledgerClosing: yen(running),
      statementClosing: stmtBalance === null ? null : yen(stmtBalance),
      statementCarriedForward: carried,
      difference,
      status:
        difference === null ? "no_statement_balance" : difference === 0 ? "match" : "difference",
      lines: diffLines(statement, ledger),
    });
  }

  const openingDifference =
    input.statementOpening === undefined || input.statementOpening === null
      ? null
      : yen(input.ledgerOpening - input.statementOpening);
  const differenceDays = days.filter((d) => d.status === "difference").length;
  const withStatement = days.filter((d) => d.difference !== null);
  const closingDifference = withStatement.length
    ? (withStatement[withStatement.length - 1] as ReconcileDay).difference
    : null;
  const hasLineIssues = days.some(
    (d) =>
      d.lines.missingInLedger.length + d.lines.onlyInLedger.length + d.lines.amountDiffers.length >
      0,
  );
  return {
    days,
    openingDifference,
    differenceDays,
    closingDifference,
    reconciled:
      differenceDays === 0 &&
      !hasLineIssues &&
      (openingDifference ?? 0) === 0 &&
      withStatement.length > 0,
  };
}
