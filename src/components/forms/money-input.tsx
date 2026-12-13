"use client";

import { forwardRef, useState } from "react";
import { formatMoney, parseMoneyInput, parseYenInput } from "@/domain/money";
import { useMoney } from "@/components/providers/currency-provider";
import { moneyErrorText } from "@/lib/ui/money";
import { cn } from "@/lib/utils";

/**
 * Ô tiền: bàn phím số (`inputMode="numeric"`), chấp nhận "1200", "1.200", "¥1,200", chữ số
 * full-width; ký hiệu và cách đọc theo đơn vị của sổ (D18: ¥ trước số, ₫ sau số); định dạng lại khi
 * rời trường (design-spec "Thêm và sửa giao dịch").
 */
export const MoneyInput = forwardRef<
  HTMLInputElement,
  Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & {
    value: string;
    onValueChange: (raw: string) => void;
    allowNegative?: boolean;
  }
>(function MoneyInput(
  {
    value,
    onValueChange,
    allowNegative = false,
    className,
    onBlur,
    onFocus,
    placeholder,
    ...props
  },
  ref,
) {
  const money = useMoney();
  // Văn bản hiển thị luôn là chuỗi đã định dạng ("1.200") khi hợp lệ; không đổi chữ lúc focus để
  // không mất vùng chọn. `parseYenInput` đọc được cả "1.200" lẫn "1200".
  const parsed = parseMoneyInput(value, money.currency, { allowNegative });
  const formatted = parsed.ok
    ? formatMoney(parsed.value, money.currency, { symbol: false })
    : value;
  const suffix = money.symbolPosition === "suffix";
  const [focused, setFocused] = useState(false);
  const display = focused ? value : formatted;
  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-y-0 flex items-center text-muted-foreground",
          suffix ? "right-3" : "left-3",
        )}
      >
        {money.symbol}
      </span>
      <input
        ref={ref}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        enterKeyHint="next"
        value={display}
        placeholder={placeholder ?? money.placeholder}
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
          "num h-11 w-full min-w-0 rounded-lg border border-input bg-card py-1 text-right text-base placeholder:text-muted-foreground aria-invalid:border-negative",
          suffix ? "pr-8 pl-3" : "pr-3 pl-7",
          className,
        )}
        {...props}
      />
    </div>
  );
});

/**
 * JPY cố định: giữ cho các thư mục chưa chuyển sang D18 (Đợt 2, tiết kiệm). Code mới dùng
 * `useMoney().read` / `useMoney().error`.
 */
export function readYen(raw: string, allowNegative = false): number | null {
  const r = parseYenInput(raw, { allowNegative });
  return r.ok ? r.value : null;
}

/** Thông điệp lỗi phía client theo copy-vi. */
export function moneyError(
  raw: string,
  opts: { required?: boolean; allowZero?: boolean } = {},
): string | undefined {
  return moneyErrorText(raw, "JPY", opts);
}
