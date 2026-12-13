"use client";

import { forwardRef, useState } from "react";
import { formatYen, parseYenInput } from "@/domain/money";
import { cn } from "@/lib/utils";

/**
 * Ô tiền: bàn phím số (`inputMode="numeric"`), chấp nhận "1200", "1.200", "¥1,200", chữ số
 * full-width; định dạng lại bằng `formatYen` khi rời trường (design-spec "Thêm và sửa giao dịch").
 */
export const MoneyInput = forwardRef<
  HTMLInputElement,
  Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & {
    value: string;
    onValueChange: (raw: string) => void;
    allowNegative?: boolean;
  }
>(function MoneyInput(
  { value, onValueChange, allowNegative = false, className, onBlur, onFocus, ...props },
  ref,
) {
  // Văn bản hiển thị luôn là chuỗi đã định dạng ("1.200") khi hợp lệ; không đổi chữ lúc focus để
  // không mất vùng chọn. `parseYenInput` đọc được cả "1.200" lẫn "1200".
  const parsed = parseYenInput(value, { allowNegative });
  const formatted = parsed.ok ? formatYen(parsed.value, { symbol: false }) : value;
  const [focused, setFocused] = useState(false);
  const display = focused ? value : formatted;
  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground"
      >
        ¥
      </span>
      <input
        ref={ref}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        enterKeyHint="next"
        value={display}
        onFocus={(e) => {
          if (formatted !== value) onValueChange(formatted);
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          if (formatted !== value) onValueChange(formatted);
          onBlur?.(e);
        }}
        onChange={(e) => onValueChange(e.target.value)}
        className={cn(
          "num h-11 w-full min-w-0 rounded-lg border border-input bg-card py-1 pr-3 pl-7 text-right text-base aria-invalid:border-negative",
          className,
        )}
        {...props}
      />
    </div>
  );
});

/** Đọc số tiền từ chuỗi ô nhập: `null` khi trống/sai. */
export function readYen(raw: string, allowNegative = false): number | null {
  const r = parseYenInput(raw, { allowNegative });
  return r.ok ? r.value : null;
}

/** Thông điệp lỗi phía client theo copy-vi. */
export function moneyError(
  raw: string,
  opts: { required?: boolean; allowZero?: boolean } = {},
): string | undefined {
  const { required = true, allowZero = false } = opts;
  const r = parseYenInput(raw);
  if (!r.ok) {
    if (r.error === "empty") return required ? "Nhập số tiền." : undefined;
    if (r.error === "out_of_range") return "Số tiền tối đa là ¥1.000.000.000.000.";
    return "Nhập số nguyên yên lớn hơn 0.";
  }
  if (!allowZero && r.value <= 0) return "Nhập số nguyên yên lớn hơn 0.";
  return undefined;
}
