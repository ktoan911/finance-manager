"use client";

import { useMoney } from "@/components/providers/currency-provider";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown, ChevronUp, Ellipsis } from "lucide-react";
import type { BudgetLineAmounts, BudgetLineVM, UnassignedFundVM } from "@/contracts";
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

export type BudgetRowAction = "base" | "adjust" | "transfer" | "advance" | "cover";

function Pair({ a, b }: { a: number; b: number }) {
  const money = useMoney();
  return (
    <span className="num whitespace-nowrap">
      {money.format(a, { sign: a > 0 ? "always" : "auto" })}
      <span className="text-muted-foreground"> / </span>
      {money.format(b > 0 ? -b : 0)}
    </span>
  );
}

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
  const money = useMoney();
  const status = budgetStatusText(line, money.currency);
  return (
    <span className="flex flex-col items-end">
      <span className={cn("num font-semibold", line.remaining < 0 && "text-over-budget")}>
        {money.format(line.remaining)}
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
          <DropdownMenuItem className="min-h-11" onSelect={() => onAction("cover")}>
            Bù chi lố / thêm tiền
          </DropdownMenuItem>
        ) : null}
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
              Chuyển hạn mức danh mục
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
  const money = useMoney();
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
                  {l.category.spendingGroup === "fixed" ? <FixedTag /> : null}
                  <BudgetBar line={l} />
                </th>
                <td className={td}>{money.format(l.base)}</td>
                <td className={td}>
                  {money.format(l.adjustments, { sign: l.adjustments > 0 ? "always" : "auto" })}
                </td>
                <td className={td}>
                  <Pair a={l.transferIn} b={l.transferOut} />
                </td>
                <td className={td}>
                  <Pair a={l.advanceIn} b={l.advanceOut} />
                </td>
                <td className={td}>
                  <Pair a={l.rolloverIn} b={l.rolloverOut} />
                </td>
                <td className={cn(td, "font-semibold")}>{money.format(l.adjustedLimit)}</td>
                <td className={td}>
                  <Link
                    href={spentHref(l.category.id)}
                    className="inline-flex min-h-11 min-w-11 items-center justify-end underline-offset-4 hover:underline focus-visible:underline"
                    aria-label={`Đã chi ${l.category.name} ${money.format(l.spent)}, xem giao dịch`}
                  >
                    {money.format(l.spent)}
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
              <td className={td}>{money.format(unassigned.base)}</td>
              <td className={td}>
                {money.format(unassigned.adjustments, {
                  sign: unassigned.adjustments > 0 ? "always" : "auto",
                })}
              </td>
              <td className={td}>
                <Pair a={unassigned.transferIn} b={unassigned.transferOut} />
              </td>
              <td className={td}>
                <Pair a={unassigned.advanceIn} b={unassigned.advanceOut} />
              </td>
              <td className={td}>
                <Pair a={unassigned.rolloverIn} b={unassigned.rolloverOut} />
              </td>
              <td className={cn(td, "font-semibold")}>{money.format(unassigned.adjustedLimit)}</td>
              <td className={cn(td, "text-muted-foreground")}>—</td>
              <td
                className={cn(td, "font-semibold", unassigned.remaining < 0 && "text-over-budget")}
              >
                {money.format(unassigned.remaining)}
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
              <td className={td}>{money.format(totals.base)}</td>
              <td className={td}>{money.format(totals.adjustments)}</td>
              <td className={td}>
                <Pair a={totals.transferIn} b={totals.transferOut} />
              </td>
              <td className={td}>
                <Pair a={totals.advanceIn} b={totals.advanceOut} />
              </td>
              <td className={td}>
                <Pair a={totals.rolloverIn} b={totals.rolloverOut} />
              </td>
              <td className={td}>{money.format(totals.adjustedLimit)}</td>
              <td className={td}>{money.format(totals.spent)}</td>
              <td className={cn(td, totals.remaining < 0 && "text-over-budget")}>
                {money.format(totals.remaining)}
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
            fixed: l.category.spendingGroup === "fixed",
            line: l as BudgetLineAmounts,
            categoryId: l.category.id as string | null,
          })),
          {
            key: "__unassigned",
            name: "Chưa phân bổ",
            fixed: false,
            line: unassigned as BudgetLineAmounts,
            categoryId: null,
          },
        ].map(({ key, name, fixed, line, categoryId }) => {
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
              {/* UX #24: thẻ gọn: tên + còn lại + menu, thanh tiến độ, "Đã chi … / …" cùng nút mở chi tiết. */}
              <div className="flex items-center gap-2">
                <h3 className="min-w-0 flex-1 truncate font-semibold">
                  {name}
                  {fixed ? <FixedTag /> : null}
                </h3>
                <span className="text-sm whitespace-nowrap text-muted-foreground">
                  Còn{" "}
                  <span
                    className={cn(
                      "num font-semibold text-foreground",
                      line.remaining < 0 && "text-over-budget",
                    )}
                  >
                    {money.format(line.remaining)}
                  </span>
                </span>
                <RowMenu
                  name={name}
                  closed={closed}
                  preview={preview}
                  onAction={(a) => onAction(a, categoryId)}
                  spentHref={categoryId ? spentHref(categoryId) : undefined}
                />
              </div>
              {categoryId ? (
                <div className="mt-1">
                  <BudgetBar line={line} />
                </div>
              ) : null}
              <div className="flex items-center gap-1">
                {categoryId ? (
                  // UI-5: cả cụm "Đã chi … / …" là vùng bấm cao 44 px.
                  <Link
                    href={spentHref(categoryId)}
                    className="-ml-1 flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-2 rounded-md px-1 text-sm hover:bg-muted/60 [&:focus-visible_.amt]:underline [&:hover_.amt]:underline"
                  >
                    <span className="num">
                      Đã chi{" "}
                      <span className="amt font-semibold underline-offset-4">
                        {money.format(line.spent)}
                      </span>{" "}
                      / {money.format(line.adjustedLimit)}
                    </span>
                    {line.remaining < 0 ? (
                      <span className="font-semibold whitespace-nowrap text-over-budget">
                        Vượt {money.format(-line.remaining)}
                      </span>
                    ) : null}
                    <span className="sr-only">, xem giao dịch {name}</span>
                  </Link>
                ) : (
                  <span className="num flex min-h-11 flex-1 items-center text-sm text-muted-foreground">
                    Hạn mức {money.format(line.adjustedLimit)}
                  </span>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-expanded={expanded}
                  aria-controls={detailsId}
                  aria-label={`Xem phân bổ của ${name}`}
                  onClick={() => setOpen((o) => ({ ...o, [key]: !expanded }))}
                >
                  {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                </Button>
              </div>
              <dl
                id={detailsId}
                hidden={!expanded}
                className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 pt-1 text-sm"
              >
                <dt className="text-muted-foreground">Hạn mức cơ bản</dt>
                <dd className="num text-right">{money.format(line.base)}</dd>
                <dt className="text-muted-foreground">Điều chỉnh / Ngoại lệ</dt>
                <dd className="num text-right">{money.format(line.adjustments)}</dd>
                <dt className="text-muted-foreground">Chuyển vào / ra</dt>
                <dd className="text-right">
                  <Pair a={line.transferIn} b={line.transferOut} />
                </dd>
                <dt className="text-muted-foreground">Ứng / Phải bù</dt>
                <dd className="text-right">
                  <Pair a={line.advanceIn} b={line.advanceOut} />
                </dd>
                <dt className="text-muted-foreground">Chuyển dư vào / ra</dt>
                <dd className="text-right">
                  <Pair a={line.rolloverIn} b={line.rolloverOut} />
                </dd>
                <dt className="font-medium">Hạn mức sau điều chỉnh</dt>
                <dd className="num text-right font-semibold">{money.format(line.adjustedLimit)}</dd>
              </dl>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** D48: nhãn "Cố định" cạnh tên danh mục là khoản cố định hàng tháng. */
function FixedTag() {
  return (
    <span className="ml-1.5 inline-flex items-center rounded-full bg-muted px-1.5 py-0.5 align-middle text-[11px] font-medium text-muted-foreground">
      Cố định
    </span>
  );
}
