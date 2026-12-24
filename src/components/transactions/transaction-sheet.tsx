"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { AccountRef, CategoryRef, TransactionResult, TransactionRowVM } from "@/contracts";
import { addDays, rangeContains, type DateRange, type LocalDate } from "@/domain/dates";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { showAutoActionToasts, useAdvisorUndo } from "@/components/advisor/auto-actions";
import { transactionsHref } from "@/lib/ui/drilldown";
import {
  type TransactionPrefill,
  TransactionForm,
  type TransactionActions,
} from "./transaction-form";
import { OverspendPrompt } from "./overspend-prompt";
import { withOfflineQueue } from "@/lib/offline-queue";
import type { OverspendPromptVM } from "@/contracts";

/**
 * Ngăn thêm/sửa giao dịch: bên phải 480–560 px trên desktop, toàn màn hình trên mobile.
 * Đóng khi form bẩn → "Bỏ thay đổi chưa lưu?".
 */
export function TransactionSheet({
  open,
  onOpenChange,
  initial,
  today,
  accounts,
  categories,
  actions,
  currentRange,
  prefill,
}: {
  /** UX #14: điền sẵn từ thẻ "Mở form điền sẵn" của trợ lý. */
  prefill?: TransactionPrefill;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: TransactionRowVM;
  today: LocalDate;
  accounts: AccountRef[];
  categories: CategoryRef[];
  actions: TransactionActions;
  /** Khoảng của bộ lọc đang xem (Giao dịch) để báo khi bản ghi nằm ngoài. */
  currentRange?: DateRange;
}) {
  const router = useRouter();
  const undoAdvisor = useAdvisorUndo();
  const dirtyRef = useRef(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [overspend, setOverspend] = useState<OverspendPromptVM | null>(null);
  // D56: tạo mới khi mất mạng → hàng đợi trên máy (sửa giao dịch vẫn cần mạng).
  const formActions = useMemo<TransactionActions>(
    () => ({
      ...actions,
      createTransaction: withOfflineQueue("transaction", actions.createTransaction),
      createTransfer: withOfflineQueue("transfer", actions.createTransfer),
    }),
    [actions],
  );
  const onQueued = () => {
    dirtyRef.current = false;
    onOpenChange(false);
    setFormKey((k) => k + 1);
    toast.info("Đang mất mạng: đã lưu tạm trên máy. Có mạng app tự gửi lên.");
  };

  const requestClose = useCallback(() => {
    if (dirtyRef.current) setConfirmDiscard(true);
    else onOpenChange(false);
  }, [onOpenChange]);

  const onSaved = (result: TransactionResult, mode: "create" | "edit") => {
    dirtyRef.current = false;
    onOpenChange(false);
    setFormKey((k) => k + 1);
    const date = result.transaction.date;
    if (currentRange && !rangeContains(currentRange, date)) {
      toast.success("Đã lưu. Giao dịch nằm ngoài bộ lọc hiện tại.", {
        action: {
          label: "Xem giao dịch",
          onClick: () =>
            router.push(
              transactionsHref({
                time: { kind: "custom", start: date, endExclusive: addDays(date, 1) },
              }),
            ),
        },
      });
    } else {
      toast.success(mode === "create" ? "Đã thêm giao dịch." : "Đã lưu thay đổi giao dịch.");
    }
    // D25b §4: AI tự bù chi lố sau khi ghi/sửa → toast kèm "Hoàn tác".
    showAutoActionToasts(result.autoActions, undoAdvisor, () => router.refresh());
    // D54 · B2: danh mục vừa âm (AI chưa tự bù) ⇒ hỏi bù ngay.
    if (result.overspend && actions.transferBudget && actions.adjustBudget)
      setOverspend(result.overspend);
    router.refresh();
  };

  const title = initial ? "Sửa giao dịch" : "Thêm giao dịch";
  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(o) => {
          if (o) {
            dirtyRef.current = false;
            setFormKey((k) => k + 1);
            onOpenChange(true);
          } else requestClose();
        }}
      >
        <SheetContent
          side="right"
          className="w-full gap-0 overflow-hidden sm:max-w-[540px] data-[side=right]:w-full data-[side=right]:sm:max-w-[540px]"
          onEscapeKeyDown={(e) => {
            if (dirtyRef.current) {
              e.preventDefault();
              setConfirmDiscard(true);
            }
          }}
          onInteractOutside={(e) => {
            if (dirtyRef.current) {
              e.preventDefault();
              setConfirmDiscard(true);
            }
          }}
          data-testid="transaction-sheet"
        >
          <SheetHeader className="border-b border-border pr-14">
            <SheetTitle className="type-block font-[650] lg:type-block-lg">{title}</SheetTitle>
            <SheetDescription className="sr-only">
              Nhập số tiền, ngày, tài khoản và danh mục.
            </SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col">
            {open ? (
              <TransactionForm
                key={formKey}
                initial={initial}
                prefill={prefill}
                today={today}
                accounts={accounts}
                categories={categories}
                actions={formActions}
                onSaved={onSaved}
                onQueued={onQueued}
                onCancel={requestClose}
                onDirtyChange={(d) => {
                  dirtyRef.current = d;
                }}
              />
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
      {overspend && actions.transferBudget && actions.adjustBudget ? (
        <OverspendPrompt
          vm={overspend}
          actions={{ transferBudget: actions.transferBudget, adjustBudget: actions.adjustBudget }}
          onClose={() => setOverspend(null)}
        />
      ) : null}
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Bỏ thay đổi chưa lưu?"
        cancelLabel="Quay lại chỉnh sửa"
        confirmLabel="Bỏ thay đổi"
        destructive
        onConfirm={() => {
          dirtyRef.current = false;
          setConfirmDiscard(false);
          onOpenChange(false);
        }}
      />
    </>
  );
}
