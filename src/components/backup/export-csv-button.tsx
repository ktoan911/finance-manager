"use client";

import { useState } from "react";
import { FileDown } from "lucide-react";
import { transactionQueryToSearchParams, type TransactionListQueryData } from "@/contracts";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";

/** Cột xuất (= `EXPORT_COLUMNS` của domain/export; chép lại để không kéo domain vào bundle client). */
const columns = (currency: string) => [
  "Mã giao dịch",
  "Ngày",
  "Loại",
  "Tài khoản",
  "Tài khoản nhận",
  "Danh mục",
  `Số tiền dòng (${currency})`,
  `Tổng giao dịch (${currency})`,
  "Nội dung",
  "Ghi chú",
  "Mã ngoài",
  "Mã liên kết",
];

/** "Xuất CSV theo bộ lọc" (wave3-spec §6): mang theo bộ lọc hiện tại, toàn bộ kết quả, không chỉ trang đang xem. */
export function ExportCsvButton({
  query,
  count,
  rangeLabel,
  scopeLabel,
}: {
  query: TransactionListQueryData;
  count: number;
  rangeLabel: string;
  scopeLabel?: string;
}) {
  const { currency } = useMoney();
  const [open, setOpen] = useState(false);
  const [enc, setEnc] = useState<"utf-8-bom" | "utf-8">("utf-8-bom");
  const params = transactionQueryToSearchParams({ ...query, page: undefined, pageSize: undefined });
  params.set("enc", enc);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => setOpen(true)}
        data-testid="export-open"
      >
        <FileDown aria-hidden="true" />
        Xuất CSV
      </Button>
      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        title="Xuất CSV theo bộ lọc"
        description={`Khoảng ${rangeLabel}${scopeLabel ? ` · ${scopeLabel}` : ""}`}
        testId="export-dialog"
      >
        {count === 0 ? (
          <div className="flex flex-col gap-3">
            <p>Không có giao dịch khớp bộ lọc để xuất.</p>
            <Button
              type="button"
              variant="outline"
              className="self-start"
              onClick={() => setOpen(false)}
            >
              Chỉnh bộ lọc
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="num font-semibold">{count} giao dịch</p>
            <details className="text-sm">
              <summary className="flex min-h-11 cursor-pointer items-center font-medium">
                Xem cột xuất
              </summary>
              <p className="text-muted-foreground">{columns(currency).join(" · ")}</p>
              <p className="mt-1 text-muted-foreground">
                Các dòng tách dùng cùng mã giao dịch. Một giao dịch có thể xuất hiện trên nhiều
                dòng.
              </p>
            </details>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">Mã hóa</legend>
              {(
                [
                  ["utf-8-bom", "UTF-8 có BOM (mở tốt trong Excel)"],
                  ["utf-8", "UTF-8"],
                ] as const
              ).map(([v, label]) => (
                <label key={v} className="flex min-h-11 items-center gap-3">
                  <input
                    type="radio"
                    name="export-enc"
                    value={v}
                    checked={enc === v}
                    onChange={() => setEnc(v)}
                    className="size-4 accent-[var(--primary)]"
                  />
                  <span className="text-sm">{label}</span>
                </label>
              ))}
            </fieldset>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className="hidden sm:inline-flex"
                onClick={() => setOpen(false)}
              >
                Hủy
              </Button>
              <Button asChild>
                <a
                  href={`/api/export/transactions.csv?${params.toString()}`}
                  download
                  data-testid="export-download"
                >
                  Tải CSV
                </a>
              </Button>
            </div>
          </div>
        )}
      </ResponsiveDialog>
    </>
  );
}
