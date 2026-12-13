import type { TimeFilterNavVM } from "@/contracts";
import type { LocalDate } from "@/domain/dates";
import { fmtDateFull } from "@/lib/ui/format";
import { Notice } from "./notice";

/**
 * FE-4: "kỳ thiếu dữ liệu" theo `nav.periodHasData` thay vì hiện ¥0 như thể không chi gì.
 * `none`: khoảng nằm trước ngày bắt đầu ghi sổ; `partial`: chỉ có dữ liệu từ `dataStartDate`.
 */
export function DataCoverageNotice({ nav }: { nav?: TimeFilterNavVM; today: LocalDate }) {
  if (!nav || nav.periodHasData === "full") return null;
  // UI-15: ghi đủ năm ngày bắt đầu ghi sổ (có thể khác năm với khoảng đang xem).
  const start = nav.dataStartDate ? fmtDateFull(nav.dataStartDate) : null;
  if (nav.periodHasData === "none") {
    return (
      <Notice tone="info" role="status" title="Kỳ này chưa có dữ liệu">
        <span data-testid="no-data-notice">
          {start
            ? `Chưa có dữ liệu trước ngày ${start}, ngày bắt đầu ghi sổ. Các số trong kỳ này chưa tính được.`
            : "Chưa có dữ liệu. Thêm tài khoản và giao dịch để bắt đầu."}
        </span>
      </Notice>
    );
  }
  return (
    <Notice tone="info" role="status">
      <span data-testid="partial-data-notice">
        Kỳ này có dữ liệu từ {start}. Một số khoản trước ngày này chưa có để tính.
      </span>
    </Notice>
  );
}

/** Có dữ liệu cho kỳ so sánh không (để ẩn "Bằng kỳ trước"/"Tăng …" khi thiếu). */
export function hasComparableData(nav?: TimeFilterNavVM): boolean {
  return !nav || (nav.periodHasData !== "none" && nav.previousPeriodHasData === "full");
}
