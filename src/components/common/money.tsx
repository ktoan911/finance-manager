"use client";

import type { FormatYenOptions } from "@/domain/money";
import { useMoney } from "@/components/providers/currency-provider";
import { cn } from "@/lib/utils";

/**
 * Số tiền theo đơn vị của sổ (D18): `¥36.000` / `36.000 ₫`, âm `−¥4.000` (U+2212), luôn `tabular-nums` và không xuống dòng.
 * `tone="signed"` tô `--negative` khi âm (vẫn có dấu trừ, không chỉ dựa vào màu).
 */
export function Money({
  value,
  sign,
  tone = "plain",
  className,
}: {
  value: number;
  sign?: FormatYenOptions["sign"];
  tone?: "plain" | "signed" | "flow";
  className?: string;
}) {
  const text = useMoney().format(value, { sign });
  return (
    <span
      className={cn(
        "num",
        tone === "signed" && value < 0 && "text-negative",
        tone === "flow" && value > 0 && "text-positive",
        tone === "flow" && value < 0 && "text-negative",
        className,
      )}
    >
      {text}
    </span>
  );
}
