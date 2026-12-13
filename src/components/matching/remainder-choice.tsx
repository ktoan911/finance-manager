"use client";

import { useMoney } from "@/components/providers/currency-provider";
import { useId } from "react";
import type { LocalDate } from "@/domain/dates";
import { DateInput } from "@/components/forms/date-input";
import { cn } from "@/lib/utils";

export type RemainderMode = "keep" | "close";

/** So số thực tế với số dự kiến (D20). */
export function compareAmounts(planned: number, actual: number) {
  const gap = planned - actual;
  const pct = planned > 0 ? Math.round((Math.abs(gap) / planned) * 100) : 0;
  return { gap, pct, shortfall: gap > 0, over: gap < 0, large: pct > 20 };
}

/**
 * D20: khi giao dịch ít hơn kế hoạch, bắt buộc chọn giữ hay đóng phần còn lại (không có mặc định
 * ngầm). Khi nhiều hơn, kế hoạch khớp đủ và phần vượt chỉ là chênh lệch thông tin.
 */
export function RemainderChoice({
  planned,
  actual,
  plannedDate,
  value,
  onChange,
  date,
  onDateChange,
  error,
  today,
}: {
  planned: number;
  actual: number;
  plannedDate: LocalDate;
  value: RemainderMode | null;
  onChange: (v: RemainderMode) => void;
  date: string;
  onDateChange: (d: string) => void;
  error?: string | null;
  today: LocalDate;
}) {
  const money = useMoney();
  const name = useId();
  const c = compareAmounts(planned, actual);
  if (c.gap === 0) return null;
  if (c.over) {
    return (
      <p
        className="num rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm"
        data-testid="match-over"
      >
        Giao dịch nhiều hơn kế hoạch {money.format(-c.gap)}. Kế hoạch được khớp đủ và rời dự báo.
      </p>
    );
  }
  return (
    <fieldset
      className={cn(
        "flex flex-col gap-2 rounded-lg border p-3 text-sm",
        error ? "border-negative" : "border-border",
      )}
      aria-describedby={error ? `${name}-err` : undefined}
      data-testid="remainder-choice"
    >
      <legend className="px-1 font-semibold">
        Giao dịch ít hơn kế hoạch {money.format(c.gap)}. Phần còn lại xử lý thế nào?
      </legend>
      {(
        [
          ["keep", `Còn lại ${money.format(c.gap)} vẫn dự kiến`],
          ["close", "Đã xong, bỏ phần còn lại"],
        ] as const
      ).map(([v, label]) => (
        <label
          key={v}
          className={cn(
            "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3",
            value === v ? "border-primary bg-accent" : "border-input bg-card",
          )}
        >
          <input
            type="radio"
            name={name}
            checked={value === v}
            onChange={() => onChange(v)}
            className="size-4 accent-[var(--primary)]"
          />
          <span className="num">{label}</span>
        </label>
      ))}
      {value === "keep" ? (
        <label className="flex flex-col gap-1">
          <span className="font-medium">Ngày dự kiến của phần còn lại</span>
          <DateInput value={date || plannedDate} onValueChange={onDateChange} className="num" />
          <span className="type-caption text-muted-foreground">
            Mặc định là ngày của kế hoạch gốc (
            {plannedDate < today ? "đã qua, sẽ là quá hạn" : "còn hiệu lực"}).
          </span>
        </label>
      ) : null}
      {error ? (
        <p id={`${name}-err`} role="alert" className="font-medium text-negative">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
