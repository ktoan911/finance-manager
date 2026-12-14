"use client";

import { useEffect, useState } from "react";
import { Camera } from "lucide-react";
import { useAssistant } from "@/components/assistant/assistant-panel";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { Button } from "@/components/ui/button";
import { PWA_SHORTCUT_PARAM, readPwaShortcut } from "@/lib/ui/pwa-shortcuts";
import { useQuickAdd } from "./quick-add-context";

/**
 * D30 · lối tắt PWA (manifest `shortcuts`): `/?mo=them-chi` mở ngăn "Thêm giao dịch" (mặc định
 * Chi); `/?mo=chup-hoa-don` mở hộp "Chụp hóa đơn". Trình duyệt chỉ cho mở camera/bộ chọn ảnh sau
 * một lần chạm, nên hộp thoại có nút "Chụp hoặc chọn ảnh" thay vì tự mở. Tham số được xóa khỏi URL
 * ngay để tải lại trang không mở lại.
 */
export function PwaShortcutLauncher() {
  const { openQuickAdd } = useQuickAdd();
  const { pickReceipt, openAssistant } = useAssistant();
  const [receiptOpen, setReceiptOpen] = useState(false);

  useEffect(() => {
    const shortcut = readPwaShortcut(window.location.search);
    if (!shortcut) return;
    const url = new URL(window.location.href);
    url.searchParams.delete(PWA_SHORTCUT_PARAM);
    window.history.replaceState(window.history.state, "", url.toString());
    if (shortcut === "them-chi") openQuickAdd();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mở một lần theo URL lúc vào trang
    else setReceiptOpen(true);
  }, [openQuickAdd]);

  return (
    <ResponsiveDialog
      open={receiptOpen}
      onOpenChange={setReceiptOpen}
      title="Chụp hóa đơn"
      description="Trợ lý đọc hóa đơn rồi đề xuất khoản chi để bạn xác nhận."
      testId="receipt-shortcut-dialog"
    >
      <div className="flex flex-col gap-2">
        <Button
          type="button"
          size="lg"
          onClick={() => {
            setReceiptOpen(false);
            pickReceipt();
          }}
          data-testid="receipt-shortcut-pick"
        >
          <Camera aria-hidden="true" />
          Chụp hoặc chọn ảnh
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setReceiptOpen(false);
            openAssistant();
          }}
        >
          Mở trợ lý
        </Button>
      </div>
    </ResponsiveDialog>
  );
}
