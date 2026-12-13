"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown, ChevronUp, Ellipsis } from "lucide-react";
import type { BudgetLineAmounts, BudgetLineVM, UnassignedFundVM } from "@/contracts";
import { formatYen } from "@/domain/money";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BudgetBar } from "@/components/charts/budget-bars";
import { budgetStatusText } from "@/lib/ui/budget-status";
import { cn } from "@/lib/utils";

export type BudgetRowAction = "base" | "adjust" | "transfer" | "advance";

const pair = (a: number, b: number) => (
  <span className="num whitespace-nowrap">
    {formatYen(a, { sign: a > 0 ? "always" : "auto" })}
    <span className="text-muted-foreground"> / </span>
    {formatYen(b > 0 ? -b : 0)}
  </span>
);

const TONE = {
  ok: "",
  warn: "text-warning",
  over: "text-over-budget",
  muted: "text-muted-foreground",
} as const;

function Remaining({
  line,
}: {
  line: Pick<BudgetLineAmounts, "adjustedLimit" | "spent" | "remaining">;
}) {
  const status = budgetStatusText(line);
  return (
    <span className="flex flex-col items-end">
      <span className={cn("num font-semibold", line.remaining < 0 && "text-over-budget")}>
        {formatYen(line.remaining)}
      </span>
      {line.remaining < 0 || status.tone === "muted" ? (
        <span className={cn("type-caption font-semibold whitespace-nowrap", TONE[status.tone])}>
          {status.text}
        </span>
      ) : null}
    </span>
  );
}

function RowMenu({
  name,
  closed,
  preview,
  onAction,
  spentHref,
}: {
  name: string;
  closed: boolean;
  preview: boolean;
  onAction: (a: BudgetRowAction) => void;
  spentHref?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Thao tác với ${name}`} disabled={preview}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {!closed ? (
          <DropdownMenuItem className="min-h-11" onSelect={() => onAction("base")}>
            Sửa hạn mức cơ bản
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem className="min-h-11" onSelect={() => onAction("adjust")}>
          Điều chỉnh hạn mức
        </DropdownMenuItem>
        {!closed ? (
          <>
            <DropdownMenuItem className="min-h-11" onSelect={() => onAction("transfer")}>
              Chuyển ngân sách
            </DropdownMenuItem>
            <DropdownMenuItem className="min-h-11" onSelect={() => onAction("advance")}>
              Ứng kỳ sau
            </DropdownMenuItem>
          </>
        ) : null}
        {spentHref ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="min-h-11">
              <Link href={spentHref}>Xem giao dịch</Link>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Bảng ngân sách đủ cột D6 (desktop ≥ 1024 px) và nhóm mở rộng theo danh mục (mobile).
 * Vượt ngân sách luôn có chữ + số ("Vượt ¥6.000"), không chỉ dựa vào màu.
 */
export function BudgetTable({
  lines,
  unassigned,
  totals,
  closed,
  preview,
  spentHref,
  onAction,
}: {
  lines: BudgetLineVM[];
  unassigned: UnassignedFundVM;
  totals: BudgetLineAmounts;
  closed: boolean;
  preview: boolean;
  spentHref: (categoryId: string) => string;
  onAction: (action: BudgetRowAction, categoryId: string | null) => void;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const th = "px-3 py-2 text-right font-semibold align-bottom";
  const td = "num px-3 py-2 text-right";
  return (
    <>
      <div className="hidden overflow-x-auto rounded-xl border border-border bg-card lg:block">
        <table className="w-full min-w-[960px] text-sm" data-testid="budget-table">
          <caption className="sr-only">
            Ngân sách theo danh mục, các cột theo công thức hạn mức sau điều chỉnh
          </caption>
          <thead className="bg-muted">
            <tr>
              <th scope="col" className="w-40 px-3 py-2 text-left font-semibold align-bottom">
                Danh mục
              </th>
              <th scope="col" className={th}>
                Hạn mức cơ bản
              </th>
              <th scope="col" className={th}>
                Điều chỉnh / Ngoại lệ
              </th>
              <th scope="col" className={th}>
                Chuyển vào / ra
              </th>
              <th scope="col" className={th}>
                Ứng / Phải bù
              </th>
              <th scope="col" className={th}>
                Chuyển dư vào / ra
              </th>
              <th scope="col" className={th}>
                Hạn mức sau điều chỉnh
              </th>
              <th scope="col" className={th}>
                Đã chi
              </th>
              <th scope="col" className={th}>
                Còn lại
              </th>
              <th scope="col" className="w-14 px-2 py-2">
                <span className="sr-only">Thao tác</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr
                key={l.category.id}
                className={cn(
                  "border-t border-border",
                  l.remaining < 0 && "bg-over-budget-surface/60",
                )}
              >
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  {l.category.name}
                  <BudgetBar line={l} />
                </th>
                <td className={td}>{formatYen(l.base)}</td>
                <td className={td}>
                  {formatYen(l.adjustments, { sign: l.adjustments > 0 ? "always" : "auto" })}
                </td>
                <td className={td}>{pair(l.transferIn, l.transferOut)}</td>
                <td className={td}>{pair(l.advanceIn, l.advanceOut)}</td>
                <td className={td}>{pair(l.rolloverIn, l.rolloverOut)}</td>
                <td className={cn(td, "font-semibold")}>{formatYen(l.adjustedLimit)}</td>
                <td className={td}>
                  <Link
                    href={spentHref(l.category.id)}
                    className="inline-flex min-h-11 min-w-11 items-center justify-end underline-offset-4 hover:underline focus-visible:underline"
                    aria-label={`Đã chi ${l.category.name} ${formatYen(l.spent)}, xem giao dịch`}
                  >
                    {formatYen(l.spent)}
                  </Link>
                </td>
                <td className="px-3 py-2 text-right">
                  <Remaining line={l} />
                </td>
                <td className="px-2 py-1 text-right">
                  <RowMenu
                    name={l.category.name}
                    closed={closed}
                    preview={preview}
                    onAction={(a) => onAction(a, l.category.id)}
                    spentHref={spentHref(l.category.id)}
                  />
                </td>
              </tr>
            ))}
            <tr className="border-t border-border bg-muted/40" data-testid="budget-unassigned">
              <th scope="row" className="px-3 py-2 text-left font-medium">
                Chưa phân bổ
              </th>
              <td className={td}>{formatYen(unassigned.base)}</td>
              <td className={td}>
                {formatYen(unassigned.adjustments, {
                  sign: unassigned.adjustments > 0 ? "always" : "auto",
                })}
              </td>
              <td className={td}>{pair(unassigned.transferIn, unassigned.transferOut)}</td>
              <td className={td}>{pair(unassigned.advanceIn, unassigned.advanceOut)}</td>
              <td className={td}>{pair(unassigned.rolloverIn, unassigned.rolloverOut)}</td>
              <td className={cn(td, "font-semibold")}>{formatYen(unassigned.adjustedLimit)}</td>
              <td className={cn(td, "text-muted-foreground")}>—</td>
              <td
                className={cn(td, "font-semibold", unassigned.remaining < 0 && "text-over-budget")}
              >
                {formatYen(unassigned.remaining)}
              </td>
              <td className="px-2 py-1 text-right">
                <RowMenu
                  name="Chưa phân bổ"
                  closed={closed}
                  preview={preview}
                  onAction={(a) => onAction(a, null)}
                />
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border font-semibold">
              <th scope="row" className="px-3 py-2 text-left">
                Tổng danh mục
              </th>
              <td className={td}>{formatYen(totals.base)}</td>
              <td className={td}>{formatYen(totals.adjustments)}</td>
              <td className={td}>{pair(totals.transferIn, totals.transferOut)}</td>
              <td className={td}>{pair(totals.advanceIn, totals.advanceOut)}</td>
              <td className={td}>{pair(totals.rolloverIn, totals.rolloverOut)}</td>
              <td className={td}>{formatYen(totals.adjustedLimit)}</td>
              <td className={td}>{formatYen(totals.spent)}</td>
              <td className={cn(td, totals.remaining < 0 && "text-over-budget")}>
                {formatYen(totals.remaining)}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      {/* < 1024 px: danh sách mở rộng, cùng thứ tự và mọi trường của bảng */}
      <ul className="flex flex-col gap-3 lg:hidden" data-testid="budget-list">
        {[
          ...lines.map((l) => ({
            key: l.category.id,
            name: l.category.name,
            line: l as BudgetLineAmounts,
            categoryId: l.category.id as string | null,
          })),
          {
            key: "__unassigned",
            name: "Chưa phân bổ",
            line: unassigned as BudgetLineAmounts,
            categoryId: null,
          },
        ].map(({ key, name, line, categoryId }) => {
          const expanded = open[key] ?? false;
          const detailsId = `budget-details-${key}`;
          return (
            <li
              key={key}
              className={cn(
                "rounded-xl border border-border bg-card p-3",
                line.remaining < 0 && "border-over-budget/50",
              )}
            >
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="truncate font-semibold">{name}</h3>
                    <span className="text-sm text-muted-foreground">
                      Còn lại{" "}
                      <span
                        className={cn(
                          "num font-semibold text-foreground",
                          line.remaining < 0 && "text-over-budget",
                        )}
                      >
                        {formatYen(line.remaining)}
                      </span>
                    </span>
                  </div>
                  {categoryId ? (
                    <>
                      <div className="my-2">
                        <BudgetBar line={line} />
                      </div>
                      {/* UI-5: cả cụm "Đã chi … / …" là vùng bấm cao 44 px, rộng hết thẻ. */}
                      <Link
                        href={spentHref(categoryId)}
                        className="-mx-1 flex min-h-11 flex-wrap items-center gap-x-2 rounded-md px-1 text-sm hover:bg-muted/60 [&:focus-visible_.amt]:underline [&:hover_.amt]:underline"
                      >
                        <span className="num">
                          Đã chi{" "}
                          <span className="amt font-semibold underline-offset-4">
                            {formatYen(line.spent)}
                          </span>{" "}
                          / {formatYen(line.adjustedLimit)}
                        </span>
                        {line.remaining < 0 ? (
                          <span className="font-semibold whitespace-nowrap text-over-budget">
                            Vượt {formatYen(-line.remaining)}
                          </span>
                        ) : null}
                        <span className="sr-only">, xem giao dịch {name}</span>
                      </Link>
                    </>
                  ) : null}
                </div>
                <RowMenu
                  name={name}
                  closed={closed}
                  preview={preview}
                  onAction={(a) => onAction(a, categoryId)}
                  spentHref={categoryId ? spentHref(categoryId) : undefined}
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-1 -ml-2"
                aria-expanded={expanded}
                aria-controls={detailsId}
                onClick={() => setOpen((o) => ({ ...o, [key]: !expanded }))}
              >
                Xem phân bổ<span className="sr-only"> của {name}</span>
                {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
              </Button>
              <dl
                id={detailsId}
                hidden={!expanded}
                className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 pt-1 text-sm"
              >
                <dt className="text-muted-foreground">Hạn mức cơ bản</dt>
                <dd className="num text-right">{formatYen(line.base)}</dd>
                <dt className="text-muted-foreground">Điều chỉnh / Ngoại lệ</dt>
                <dd className="num text-right">{formatYen(line.adjustments)}</dd>
                <dt className="text-muted-foreground">Chuyển vào / ra</dt>
                <dd className="text-right">{pair(line.transferIn, line.transferOut)}</dd>
                <dt className="text-muted-foreground">Ứng / Phải bù</dt>
                <dd className="text-right">{pair(line.advanceIn, line.advanceOut)}</dd>
                <dt className="text-muted-foreground">Chuyển dư vào / ra</dt>
                <dd className="text-right">{pair(line.rolloverIn, line.rolloverOut)}</dd>
                <dt className="font-medium">Hạn mức sau điều chỉnh</dt>
                <dd className="num text-right font-semibold">{formatYen(line.adjustedLimit)}</dd>
              </dl>
            </li>
          );
        })}
      </ul>
    </>
  );
}
