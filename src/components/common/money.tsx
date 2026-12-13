import { formatYen, type FormatYenOptions } from "@/domain/money";
import { cn } from "@/lib/utils";

/**
 * Số tiền JPY: `¥36.000`, `−¥4.000` (U+2212), luôn `tabular-nums` và không xuống dòng.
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
  const text = formatYen(value, { sign });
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
