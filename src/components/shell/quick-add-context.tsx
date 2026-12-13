"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

interface QuickAddState {
  open: boolean;
  setOpen: (open: boolean) => void;
  openQuickAdd: () => void;
}

const QuickAddContext = createContext<QuickAddState | null>(null);

/** Trạng thái mở/đóng của ngăn "Thêm giao dịch" dùng chung cho header, nút nổi và trạng thái trống. */
export function QuickAddProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const openQuickAdd = useCallback(() => setOpen(true), []);
  const value = useMemo(() => ({ open, setOpen, openQuickAdd }), [open, openQuickAdd]);
  return <QuickAddContext.Provider value={value}>{children}</QuickAddContext.Provider>;
}

export function useQuickAdd(): QuickAddState {
  const ctx = useContext(QuickAddContext);
  if (!ctx) throw new Error("useQuickAdd cần nằm trong QuickAddProvider");
  return ctx;
}
