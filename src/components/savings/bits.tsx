"use client";

import { useId, useState } from "react";
import { ChevronDown, CircleAlert, Info, Lightbulb } from "lucide-react";
import type { SavingsSuggestionVM } from "@/contracts/savings";
import { Button } from "@/components/ui/button";
import { formatMoney, parseMoneyInput, type Currency } from "@/domain/money";
import { cn } from "@/lib/utils";

/** Ô lãi suất (%/năm): bàn phím thập phân, nhận dấu phẩy hoặc chấm, hậu tố "%". */
export function RateInput({
  value,
  onValueChange,
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (v: string) => void;
}) {
  return (
    <div className="relative">
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        className={cn(
          "num h-11 w-full min-w-0 rounded-lg border border-input bg-card py-1 pr-9 pl-3 text-right text-base aria-invalid:border-negative",
          className,
        )}
        {...props}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-muted-foreground"
      >
        %
      </span>
    </div>
  );
}

/** Ô số nguyên (tháng, ngày). */
export function IntInput({
  value,
  onValueChange,
  suffix,
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (v: string) => void;
  suffix?: string;
}) {
  return (
    <div className="relative">
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        className={cn(
          "num h-11 w-full min-w-0 rounded-lg border border-input bg-card py-1 pl-3 text-right text-base aria-invalid:border-negative",
          suffix ? "pr-16" : "pr-3",
          className,
        )}
        {...props}
      />
      {suffix ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-muted-foreground"
        >
          {suffix}
        </span>
      ) : null}
    </div>
  );
}

/** Nhóm mở rộng được (mobile giữ phần đơn giản trước). */
export function Collapsible({
  title,
  defaultOpen = false,
  children,
  testId,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
  testId?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="rounded-xl border border-border bg-card" data-testid={testId}>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((v) => !v)}
          className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl px-4 text-left text-sm font-semibold"
        >
          {title}
          <ChevronDown
            aria-hidden="true"
            className={cn("size-4 transition-transform", open && "rotate-180")}
          />
        </button>
      </h3>
      <div id={id} hidden={!open} className="border-t border-border p-4">
        {children}
      </div>
    </section>
  );
}

const SEVERITY_STYLE = {
  warning: "border-warning/40 bg-warning-surface",
  advice: "border-primary/30 bg-accent/40",
  info: "border-border bg-muted/40",
} as const;

function SeverityIcon({ severity }: { severity: SavingsSuggestionVM["severity"] }) {
  const Icon = severity === "warning" ? CircleAlert : severity === "advice" ? Lightbulb : Info;
  return (
    <Icon
      aria-hidden="true"
      className={cn(
        "mt-0.5 size-5 shrink-0",
        severity === "warning"
          ? "text-warning"
          : severity === "advice"
            ? "text-primary"
            : "text-muted-foreground",
      )}
    />
  );
}

/** Một gợi ý theo luật (G01–G14) kèm "Vì sao có gợi ý này?". */
export function SuggestionCard({ s }: { s: SavingsSuggestionVM }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li
      className={cn("flex flex-col gap-2 rounded-xl border p-4", SEVERITY_STYLE[s.severity])}
      data-testid={`suggestion-${s.code}`}
    >
      <div className="flex items-start gap-3">
        <SeverityIcon severity={s.severity} />
        <div className="min-w-0 flex-1">
          <p className="text-caption font-semibold text-muted-foreground">
            {s.code} · {s.severityLabel}
          </p>
          <p className="text-sm font-medium">{s.message}</p>
          {s.note ? <p className="mt-1 text-sm text-muted-foreground">{s.note}</p> : null}
        </div>
      </div>
      <div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((v) => !v)}
        >
          Vì sao có gợi ý này?
          <ChevronDown
            aria-hidden="true"
            className={cn("transition-transform", open && "rotate-180")}
          />
        </Button>
        <div id={id} hidden={!open} className="mt-2 rounded-lg bg-card p-3 text-sm">
          <p>{s.condition}</p>
          {s.why.length > 0 ? (
            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
              {s.why.map((w, i) => (
                <div key={i} className="contents">
                  <dt className="text-muted-foreground">{w.label}</dt>
                  <dd className="num text-right font-medium">{w.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export function SuggestionList({
  suggestions,
  title = "Gợi ý theo luật",
}: {
  suggestions: SavingsSuggestionVM[];
  title?: string;
}) {
  if (suggestions.length === 0) return null;
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="text-block font-[650]">{title}</h2>
      <ol className="flex flex-col gap-2" data-testid="suggestion-list">
        {suggestions.map((s, i) => (
          <SuggestionCard key={`${s.code}-${i}`} s={s} />
        ))}
      </ol>
    </section>
  );
}

/** Bộ định dạng tiền theo đơn vị (D18). */
export function moneyFor(currency: Currency): (value: number) => string {
  return (value) => formatMoney(value, currency);
}

/**
 * Ô tiền theo đơn vị (D18): JPY có ký hiệu ¥ phía trước, VND có ₫ phía sau. Chấp nhận "36000",
 * "36.000", "36.000 ₫", "¥36,000", chữ số full-width; định dạng lại khi rời trường.
 */
export function SavingsMoneyInput({
  value,
  onValueChange,
  currency,
  className,
  onBlur,
  onFocus,
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (raw: string) => void;
  currency: Currency;
}) {
  const parsed = parseMoneyInput(value, currency);
  const formatted = parsed.ok ? formatMoney(parsed.value, currency, { symbol: false }) : value;
  const [focused, setFocused] = useState(false);
  const display = focused ? value : formatted;
  const vnd = currency === "VND";
  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-y-0 flex items-center text-muted-foreground",
          vnd ? "right-3" : "left-3",
        )}
      >
        {vnd ? "₫" : "¥"}
      </span>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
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
          "num h-11 w-full min-w-0 rounded-lg border border-input bg-card py-1 text-right text-base aria-invalid:border-negative",
          vnd ? "pr-8 pl-3" : "pr-3 pl-7",
          className,
        )}
        {...props}
      />
    </div>
  );
}
