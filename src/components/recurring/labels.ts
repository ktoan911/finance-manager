import type { LocalDate } from "@/domain/dates";
import type {
  RecurrenceFrequencyData,
  RecurringKind,
  RecurringOccurrenceVM,
  RecurringRuleVM,
} from "@/contracts/wave2";
import { fmtDate } from "@/lib/ui/format";

export const KIND_LABEL: Record<RecurringKind, string> = {
  bill: "Hóa đơn",
  salary: "Lương thực nhận",
  other_expense: "Chi định kỳ",
  other_income: "Thu định kỳ",
};

export const RULE_STATUS_LABEL: Record<RecurringRuleVM["status"], string> = {
  active: "Đang chạy",
  paused: "Đã tạm dừng",
  ended: "Đã kết thúc",
};

export const WEEKDAYS = [
  { value: 1, label: "Thứ Hai" },
  { value: 2, label: "Thứ Ba" },
  { value: 3, label: "Thứ Tư" },
  { value: 4, label: "Thứ Năm" },
  { value: 5, label: "Thứ Sáu" },
  { value: 6, label: "Thứ Bảy" },
  { value: 7, label: "Chủ nhật" },
] as const;

export const FREQUENCY_OPTIONS: { value: RecurrenceFrequencyData["kind"]; label: string }[] = [
  { value: "weekly", label: "Hằng tuần" },
  { value: "monthly", label: "Hằng tháng" },
  { value: "payday", label: "Theo ngày nhận lương" },
  { value: "yearly", label: "Hằng năm" },
];

/** Nhãn trạng thái của một lần đến hạn (copy-vi-wave2 "Trạng thái lần"). */
export function occurrenceStatus(
  o: RecurringOccurrenceVM,
  rule: Pick<RecurringRuleVM, "name" | "direction">,
  today: LocalDate,
): { text: string; tone: "neutral" | "info" | "warn" | "negative" | "positive" }[] {
  const out: { text: string; tone: "neutral" | "info" | "warn" | "negative" | "positive" }[] = [];
  if (o.status === "matched") out.push({ text: "Đã khớp", tone: "positive" });
  else if (o.status === "skipped") out.push({ text: "Đã bỏ qua", tone: "neutral" });
  else if (o.status === "paused") out.push({ text: "Đã tạm dừng", tone: "neutral" });
  else if (o.status === "cancelled") out.push({ text: "Đã hủy kế hoạch", tone: "neutral" });
  else {
    if (o.status === "modified") out.push({ text: "Đã chỉnh riêng", tone: "info" });
    if (o.overdue) out.push({ text: `Quá hạn từ ${fmtDate(o.date, today)}`, tone: "warn" });
    if (rule.direction === "in" && !o.confirmed)
      out.push({ text: "Thu chưa xác nhận", tone: "neutral" });
    if (o.plannedItemId === null)
      out.push({ text: "Chưa ghi thành kế hoạch", tone: "neutral" });
  }
  if (o.clamped) out.push({ text: `Dịch về ${fmtDate(o.date, today)}`, tone: "neutral" });
  return out;
}
