import { addDays, diffDays, type LocalDate } from "@/domain/dates";

/**
 * D30 · Nhắc hạn trong app (UX đề xuất thêm 6): gom các việc sắp đến hạn thành dải gọn ở Trang chủ.
 * Hàm thuần: nhận dữ liệu đã có từ các query đọc (dòng tiền, quỹ, kỳ ngân sách, vay & nợ), trả tối đa
 * `limit` mục, quá hạn trước rồi theo ngày. Không tính số tiền mới: chỉ chọn và sắp xếp.
 */
export type ReminderKind = "card" | "bill" | "close" | "goal" | "loan";

export interface ReminderItem {
  key: string;
  kind: ReminderKind;
  /** Tên việc: "Trả thẻ Rakuten", "Tiền nhà", "Chốt kỳ 25/10–24/11", "Quỹ Du lịch". */
  label: string;
  /** Ngày đến hạn (kỳ cần chốt: ngày bắt đầu chốt được). */
  date: LocalDate;
  overdue: boolean;
  /** Số tiền liên quan (dương), null khi không có (chốt kỳ). */
  amount: number | null;
  href: string;
  /** Chi tiết riêng theo loại (quỹ: còn thiếu; vay: tên bên kia, chiều). */
  note?: string;
}

/** Hình dạng tối thiểu của một lần đến hạn vay/nợ (contract D27 `LoanDueVM`). */
export interface LoanReminderLike {
  loanId: string;
  direction: "lent" | "borrowed";
  label: string;
  counterpartyName: string;
  date: LocalDate;
  amount: number;
  overdue: boolean;
}

export interface ReminderInput {
  today: LocalDate;
  cardPayments?: readonly {
    card: { id: string; name: string };
    statementKey: string;
    dueDate: LocalDate;
    outstanding: number;
    overdue: boolean;
    plannedItemId: string | null;
  }[];
  plannedItems?: readonly {
    id: string;
    date: LocalDate;
    label: string;
    direction: "in" | "out";
    amount: number;
    overdue: boolean;
  }[];
  virtualOccurrences?: readonly {
    occurrenceKey: string;
    label: string;
    date: LocalDate;
    direction: "in" | "out";
    amount: number;
  }[];
  /** Kỳ ngân sách đã kết thúc mà chưa chốt (cũ nhất trước). */
  unclosedPeriods?: readonly { start: LocalDate; endExclusive: LocalDate; label: string }[];
  goals?: readonly {
    id: string;
    name: string;
    targetDate: LocalDate | null;
    remainingToTarget: number;
    achieved: boolean;
    overdueShortfall: number | null;
    archived: boolean;
  }[];
  loans?: readonly LoanReminderLike[];
  /** Trang vay & nợ (worker loans); mặc định trang Người. */
  loansHref?: string;
  /** URL trang Ngân sách cho một kỳ. */
  budgetHref?: (start: LocalDate) => string;
}

/** Cửa sổ nhắc: hóa đơn/thẻ/vay trong 7 ngày tới, quỹ có hạn trong 45 ngày. */
export const REMINDER_WINDOW_DAYS = 7;
export const GOAL_WINDOW_DAYS = 45;
export const REMINDER_LIMIT = 4;

export function buildReminders(
  input: ReminderInput,
  limit = REMINDER_LIMIT,
): { items: ReminderItem[]; hidden: number } {
  const { today } = input;
  const until = addDays(today, REMINDER_WINDOW_DAYS);
  const soon = (d: LocalDate) => d < until;
  const out: ReminderItem[] = [];

  const cardPlanIds = new Set<string>();
  for (const c of input.cardPayments ?? []) {
    if (c.plannedItemId) cardPlanIds.add(c.plannedItemId);
    if (c.outstanding <= 0 || !(c.overdue || soon(c.dueDate))) continue;
    out.push({
      key: `card:${c.card.id}:${c.statementKey}`,
      kind: "card",
      label: `Trả thẻ ${c.card.name}`,
      date: c.dueDate,
      overdue: c.overdue || c.dueDate < today,
      amount: c.outstanding,
      href: `/tai-khoan/${encodeURIComponent(c.card.id)}/the?ky=${c.statementKey}`,
    });
  }

  for (const p of input.plannedItems ?? []) {
    if (p.direction !== "out" || cardPlanIds.has(p.id)) continue;
    if (!(p.overdue || soon(p.date))) continue;
    out.push({
      key: `plan:${p.id}`,
      kind: "bill",
      label: p.label,
      date: p.date,
      overdue: p.overdue || p.date < today,
      amount: Math.abs(p.amount),
      href: "/dong-tien?tab=ke-hoach",
    });
  }

  for (const v of input.virtualOccurrences ?? []) {
    if (v.direction !== "out" || v.date < today || !soon(v.date)) continue;
    out.push({
      key: `occ:${v.occurrenceKey}`,
      kind: "bill",
      label: v.label,
      date: v.date,
      overdue: false,
      amount: Math.abs(v.amount),
      href: `/dong-tien?tab=dinh-ky&lan=${encodeURIComponent(v.occurrenceKey)}`,
    });
  }

  for (const p of input.unclosedPeriods ?? []) {
    out.push({
      key: `close:${p.start}`,
      kind: "close",
      label: `Chốt kỳ ${p.label}`,
      date: p.endExclusive,
      overdue: p.endExclusive <= today,
      amount: null,
      href: input.budgetHref ? input.budgetHref(p.start) : "/ngan-sach",
    });
  }

  for (const g of input.goals ?? []) {
    if (g.archived || g.achieved || !g.targetDate) continue;
    if (g.overdueShortfall && g.overdueShortfall > 0) {
      out.push({
        key: `goal:${g.id}`,
        kind: "goal",
        label: `Quỹ ${g.name}`,
        date: g.targetDate,
        overdue: true,
        amount: g.overdueShortfall,
        href: `/quy-muc-tieu/${g.id}`,
        note: "quá hạn, còn thiếu",
      });
    } else if (
      g.remainingToTarget > 0 &&
      g.targetDate >= today &&
      diffDays(today, g.targetDate) <= GOAL_WINDOW_DAYS
    ) {
      out.push({
        key: `goal:${g.id}`,
        kind: "goal",
        label: `Quỹ ${g.name}`,
        date: g.targetDate,
        overdue: false,
        amount: g.remainingToTarget,
        href: `/quy-muc-tieu/${g.id}`,
        note: "còn thiếu",
      });
    }
  }

  for (const l of input.loans ?? []) {
    if (!(l.overdue || soon(l.date))) continue;
    out.push({
      key: `loan:${l.loanId}:${l.date}`,
      kind: "loan",
      label:
        l.direction === "borrowed"
          ? `Trả nợ ${l.counterpartyName}`
          : `${l.counterpartyName} trả tiền vay`,
      date: l.date,
      overdue: l.overdue || l.date < today,
      amount: l.amount,
      href: input.loansHref ?? "/nguoi",
      note: l.label,
    });
  }

  // Quá hạn trước; cùng nhóm thì ngày sớm trước; cùng ngày thì theo loại để thứ tự ổn định.
  const ORDER: Record<ReminderKind, number> = { card: 0, loan: 1, bill: 2, close: 3, goal: 4 };
  out.sort(
    (a, b) =>
      Number(b.overdue) - Number(a.overdue) ||
      (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
      ORDER[a.kind] - ORDER[b.kind] ||
      (a.key < b.key ? -1 : 1),
  );
  return { items: out.slice(0, limit), hidden: Math.max(0, out.length - limit) };
}
