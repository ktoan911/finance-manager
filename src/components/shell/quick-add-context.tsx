"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { TransactionPrefill } from "@/components/transactions/transaction-form";

interface QuickAddState {
  open: boolean;
  setOpen: (open: boolean) => void;
  /** UX #14: mở kèm dữ liệu điền sẵn (thẻ "Mở form điền sẵn" của trợ lý). */
  openQuickAdd: (prefill?: TransactionPrefill) => void;
  prefill: TransactionPrefill | undefined;
}

const QuickAddContext = createContext<QuickAddState | null>(null);

/** Trạng thái mở/đóng của ngăn "Thêm giao dịch" dùng chung cho header, nút nổi và trạng thái trống. */
export function QuickAddProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpenState] = useState(false);
  const [prefill, setPrefill] = useState<TransactionPrefill | undefined>(undefined);
  const setOpen = useCallback((o: boolean) => {
    setOpenState(o);
    if (!o) setPrefill(undefined);
  }, []);
  const openQuickAdd = useCallback((p?: TransactionPrefill) => {
    setPrefill(p);
    setOpenState(true);
  }, []);
  const value = useMemo(
    () => ({ open, setOpen, openQuickAdd, prefill }),
    [open, setOpen, openQuickAdd, prefill],
  );
  return <QuickAddContext.Provider value={value}>{children}</QuickAddContext.Provider>;
}

export function useQuickAdd(): QuickAddState {
  const ctx = useContext(QuickAddContext);
  if (!ctx) throw new Error("useQuickAdd cần nằm trong QuickAddProvider");
  return ctx;
}
