import { addMonths, daysInMonth, makeLocalDate, parseLocalDate, type LocalDate } from "../dates";
import type { SavingsInput } from "./types";

type Schedule = Pick<
  SavingsInput,
  "startDate" | "horizonMonths" | "endDate" | "firstContributionDate" | "contributionDay"
>;

export function savingsEndDate(input: Pick<Schedule, "startDate" | "horizonMonths" | "endDate">) {
  return input.endDate ?? addMonths(input.startDate, input.horizonMonths);
}

/** Ngày theo mốc tháng gốc, tự dời về cuối tháng ngắn. */
export function monthlyDate(anchor: LocalDate, offset: number, day: number) {
  const { year, month } = parseLocalDate(addMonths(anchor, offset));
  return makeLocalDate(year, month, Math.min(day, daysInMonth(year, month)));
}

export function contributionDates(input: Schedule): LocalDate[] {
  const first = input.firstContributionDate;
  if (!first && !input.endDate && input.contributionDay == null) {
    // Kịch bản cũ góp từ ngày gửi ban đầu, đúng H kỳ.
    return Array.from({ length: input.horizonMonths }, (_, i) => addMonths(input.startDate, i));
  }
  const anchor = first ?? input.startDate;
  const day = input.contributionDay ?? parseLocalDate(anchor).day;
  const end = savingsEndDate(input);
  const dates: LocalDate[] = anchor <= end ? [anchor] : [];
  for (let offset = 1; offset <= input.horizonMonths; offset++) {
    const date = monthlyDate(anchor, offset, day);
    if (date > end) break;
    dates.push(date);
  }
  return dates;
}
