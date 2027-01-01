"use client";

import { CircleHelp } from "lucide-react";
import type { BudgetLineAmounts, BudgetPeriodVM } from "@/contracts";
import { diffDays } from "@/domain/dates";
import { ApproxVnd } from "@/components/common/approx-vnd";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * Số ngày còn lại của kỳ tính cả hôm nay; null khi hôm nay không nằm trong kỳ (kỳ đã qua hoặc
 * chưa tới) thì không có "≈/ngày".
 */
export function daysLeftInPeriod(
  period: Pick<BudgetPeriodVM["period"], "start" | "endExclusive">,
  today: BudgetPeriodVM["today"],
): number | null {
  if (today < period.start || today >= period.endExclusive) return null;
  return diffDays(today, period.endExclusive);
}

/**
 * UX #24: dòng tổng đầu trang Ngân sách (Hạn mức · Đã chi · Còn · ≈/ngày); công thức hạn mức sau
 * điều chỉnh nằm sau nút "?" thay vì đoạn chữ dài cuối trang.
 */
export function BudgetSummary({
  vm,
  totals,
}: {
  vm: Pick<BudgetPeriodVM, "period" | "today" | "isPreview">;
  totals: Pick<BudgetLineAmounts, "adjustedLimit" | "spent" | "remaining">;
}) {
  const money = useMoney();
  const days = vm.period.status === "closed" ? null : daysLeftInPeriod(vm.period, vm.today);
  const perDay = days && totals.remaining > 0 ? Math.floor(totals.remaining / days) : null;
  const item = "flex min-w-0 flex-col";
  const label = "type-caption font-medium text-muted-foreground";
  return (
    <section
      aria-label="Tổng ngân sách kỳ này"
      data-testid="budget-summary"
      className="flex items-start gap-2 rounded-xl border border-border bg-card p-3 lg:p-4"
    >
      <dl className="grid min-w-0 flex-1 grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        <div className={item}>
          <dt className={label}>{vm.isPreview ? "Hạn mức dự kiến" : "Hạn mức"}</dt>
          <dd className="num font-semibold">{money.format(totals.adjustedLimit)}</dd>
        </div>
        <div className={item}>
          <dt className={label}>Đã chi</dt>
          <dd className="num font-semibold">{money.format(totals.spent)}</dd>
        </div>
        <div className={item}>
          <dt className={label}>Còn</dt>
          <dd
            className={cn("num font-semibold", totals.remaining < 0 && "text-over-budget")}
            data-testid="budget-summary-remaining"
          >
            {money.format(totals.remaining)}
          </dd>
          <dd>
            <ApproxVnd value={totals.remaining} />
          </dd>
        </div>
        <div className={item}>
          <dt className={label}>Mỗi ngày (trung bình)</dt>
          <dd className="num font-semibold">
            {perDay !== null ? (
              <>
                ≈ {money.format(perDay)}
                <span className="font-normal text-muted-foreground"> · {days} ngày</span>
              </>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </dd>
        </div>
      </dl>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Cách tính hạn mức và còn lại"
            data-testid="budget-formula"
          >
            <CircleHelp aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] text-sm">
          <p className="font-medium">Cách tính</p>
          <p className="mt-1 text-muted-foreground">
            Hạn mức sau điều chỉnh = Hạn mức cơ bản + điều chỉnh + chuyển vào − chuyển ra + ứng −
            phải bù + chuyển dư vào − chuyển dư ra.
          </p>
          <p className="mt-1 text-muted-foreground">Còn lại = Hạn mức sau điều chỉnh − đã chi.</p>
          <p className="mt-1 text-muted-foreground">
            Mỗi ngày (trung bình) = phần còn lại chia cho số ngày còn lại của kỳ, tính cả hôm nay,
            gồm cả khoản cố định. Mức thật của từng ngày, ngày nghỉ nhiều hơn ngày đi làm, ở Trang
            chủ.
          </p>
        </PopoverContent>
      </Popover>
    </section>
  );
}
