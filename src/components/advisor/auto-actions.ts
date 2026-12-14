"use client";

import { createContext, createElement, useContext } from "react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import type { AdvisorActionVM, UndoAdvisorActionInput } from "@/contracts/advisor";

export type UndoAdvisorAction = (input: UndoAdvisorActionInput) => Promise<Result<AdvisorActionVM>>;

/**
 * D25b §4: mỗi việc AI vừa tự làm (tự bù chi lố, tự phân bổ…) hiện một toast; việc hoàn tác được
 * có nút "Hoàn tác" một chạm. `onChanged` chạy sau khi hoàn tác thành công (thường là
 * `router.refresh`).
 */
export function showAutoActionToasts(
  actions: readonly AdvisorActionVM[] | undefined,
  undo: UndoAdvisorAction | undefined,
  onChanged: () => void,
): void {
  for (const a of actions ?? []) {
    toast(a.title, {
      description: a.reason,
      duration: 10_000,
      ...(a.undoable && undo
        ? {
            action: {
              label: "Hoàn tác",
              onClick: () => {
                void undo({ id: a.id })
                  .then((res) => {
                    if (res.ok) {
                      toast.success("Đã hoàn tác.");
                      onChanged();
                    } else toast.error(res.error.message);
                  })
                  .catch(() => toast.error("Chưa hoàn tác được. Thử lại nhé."));
              },
            },
          }
        : {}),
    });
  }
}

const UndoContext = createContext<UndoAdvisorAction | undefined>(undefined);

/** Cung cấp action hoàn tác cho mọi nơi hiện toast việc AI tự làm (ngăn giao dịch, trang chủ…). */
export function AdvisorUndoProvider({
  undo,
  children,
}: {
  undo: UndoAdvisorAction | undefined;
  children: React.ReactNode;
}) {
  return createElement(UndoContext.Provider, { value: undo }, children);
}

export function useAdvisorUndo(): UndoAdvisorAction | undefined {
  return useContext(UndoContext);
}
