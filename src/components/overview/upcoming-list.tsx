import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import type { PlannedItemRef } from "@/contracts";
import type { LocalDate } from "@/domain/dates";
import { formatMoney, type Currency } from "@/domain/money";
import { Badge } from "@/components/ui/badge";
import { fmtDate } from "@/lib/ui/format";

/** "Sắp đến hạn": quá hạn ở đầu, xếp theo ngày; bấm mở khoản kế hoạch trên Dòng tiền. */
export function UpcomingList({
  items,
  today,
  currency,
}: {
  items: PlannedItemRef[];
  today: LocalDate;
  currency: Currency;
}) {
  const sorted = [...items].sort(
    (a, b) =>
      Number(b.overdue) - Number(a.overdue) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0),
  );
  if (sorted.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Chưa có khoản đến hạn trong khoảng này.{" "}
        <Link
          href="/dong-tien?them=1"
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Thêm khoản sắp thu/chi
        </Link>
      </p>
    );
  }
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">Khoản kế hoạch sắp đến hạn</caption>
      <thead>
        <tr className="border-b border-border text-muted-foreground">
          <th scope="col" className="py-2 pr-3 text-left font-medium">
            Ngày
          </th>
          <th scope="col" className="py-2 text-left font-medium">
            Khoản
          </th>
          <th scope="col" className="py-2 text-right font-medium">
            Số tiền
          </th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((p) => (
          <tr key={p.id} className="border-b border-border last:border-0">
            <td className="num py-1 pr-3 align-middle">{fmtDate(p.date, today)}</td>
            <th scope="row" className="py-1 text-left font-medium">
              <Link
                href={`/dong-tien?khoan=${encodeURIComponent(p.id)}`}
                className="inline-flex min-h-11 flex-wrap items-center gap-x-2 underline-offset-4 hover:underline"
              >
                {p.label}
                {p.overdue ? (
                  <Badge variant="outline" className="gap-1 border-warning/50 text-warning">
                    <TriangleAlert aria-hidden="true" className="size-3" />
                    Quá hạn từ {fmtDate(p.date, today)}
                  </Badge>
                ) : p.direction === "in" && !p.confirmed ? (
                  <Badge variant="outline">Thu chưa xác nhận</Badge>
                ) : null}
              </Link>
            </th>
            <td className="num py-1 pl-3 text-right align-middle font-semibold">
              {formatMoney(p.direction === "out" ? -p.amount : p.amount, currency, {
                sign: p.direction === "in" ? "always" : "auto",
              })}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
