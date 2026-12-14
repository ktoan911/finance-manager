"use client";

import { Button } from "@/components/ui/button";
import { useDismissed } from "@/hooks/use-dismissed";
import { Notice } from "./notice";

/**
 * UX #26: "Kỳ này có dữ liệu từ …" chỉ cần đọc một lần. Bấm "Đã hiểu" thì mọi trang có bộ chọn kỳ
 * (Tổng quan, Giao dịch, Ngân sách, Dòng tiền) không hiện lại cho cùng ngày bắt đầu ghi sổ.
 */
export function PartialDataNotice({
  start,
  dismissKey,
}: {
  start: string | null;
  dismissKey: string;
}) {
  const [dismissed, dismiss] = useDismissed(dismissKey);
  if (dismissed) return null;
  return (
    <Notice
      tone="info"
      role="status"
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={dismiss}
          data-testid="partial-data-dismiss"
        >
          Đã hiểu
        </Button>
      }
    >
      <span data-testid="partial-data-notice">
        Kỳ này có dữ liệu từ {start}. Một số khoản trước ngày này chưa có để tính.
      </span>
    </Notice>
  );
}
