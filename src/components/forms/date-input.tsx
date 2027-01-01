"use client";

import { forwardRef, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";
import { isLocalDate } from "@/domain/dates";
import { cn } from "@/lib/utils";

/** "13/12/2026" (cũng nhận "13-12-2026", "13.12.2026", "1/2/2026") → "2026-12-13"; sai → null. */
export function parseViDate(text: string): string | null {
  const m = /^\s*(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})\s*$/.exec(text);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  return isLocalDate(iso) ? iso : null;
}

/** "2026-12-13" → "13/12/2026"; chuỗi khác giữ nguyên. */
export function formatViDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/**
 * Ô ngày tiếng Việt (UI-1): luôn hiện `dd/mm/yyyy` bất kể ngôn ngữ trình duyệt, giá trị trả về là
 * ISO `YYYY-MM-DD` (hoặc chuỗi gõ dở khi chưa hợp lệ, để form báo lỗi). Chạm vào biểu
 * tượng lịch là chạm thẳng vào `<input type="date">` trong suốt phủ lên nó: Safari trên iPhone không
 * mở bộ chọn cho ô 0×0 khi gọi `showPicker()` / `focus()` từ nút khác.
 * Nút bên dưới dành cho bàn phím và trình đọc màn hình.
 */
export const DateInput = forwardRef<
  HTMLInputElement,
  Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & {
    value: string;
    onValueChange: (value: string) => void;
  }
>(function DateInput({ value, onValueChange, className, onBlur, ...props }, ref) {
  const [text, setText] = useState(() => formatViDate(value));
  const [lastValue, setLastValue] = useState(value);
  const pickerRef = useRef<HTMLInputElement>(null);
  // Đồng bộ khi giá trị đổi từ bên ngoài (ví dụ chọn từ lịch, đặt lại form).
  if (value !== lastValue) {
    setLastValue(value);
    if (parseViDate(text) !== value) setText(formatViDate(value));
  }

  return (
    <div className="relative">
      <input
        ref={ref}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="dd/mm/yyyy"
        value={text}
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          const iso = parseViDate(t);
          const next = iso ?? t.trim();
          setLastValue(next);
          onValueChange(next);
        }}
        onBlur={(e) => {
          const iso = parseViDate(text);
          if (iso) setText(formatViDate(iso));
          onBlur?.(e);
        }}
        className={cn(
          "num h-11 w-full min-w-0 rounded-lg border border-input bg-card py-1 pr-12 pl-3 text-base placeholder:text-muted-foreground aria-invalid:border-negative",
          className,
        )}
        {...props}
      />
      <button
        type="button"
        aria-label="Chọn ngày từ lịch"
        disabled={props.disabled}
        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-muted-foreground hover:text-foreground"
        onClick={() => {
          const el = pickerRef.current;
          if (!el) return;
          try {
            el.showPicker();
          } catch {
            el.focus();
          }
        }}
      >
        <CalendarDays aria-hidden="true" className="size-5" />
      </button>
      <input
        ref={pickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        disabled={props.disabled}
        data-testid="date-picker"
        value={isLocalDate(value) ? value : ""}
        className="absolute top-0 right-0 h-full w-11 min-w-0 cursor-pointer appearance-none text-base opacity-0 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:size-full [&::-webkit-calendar-picker-indicator]:cursor-pointer"
        onChange={(e) => {
          const iso = e.target.value;
          if (!iso) return;
          setText(formatViDate(iso));
          setLastValue(iso);
          onValueChange(iso);
        }}
      />
    </div>
  );
});
