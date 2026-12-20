"use client";

/**
 * D53: hỏi lý do khi một thao tác lấn vào quỹ khẩn cấp (20 % Tiết kiệm tự do). Máy chủ trả lỗi
 * trường `emergencyReason`; `useActionForm` gọi `ask` để mở hộp này rồi gửi lại cùng khóa chống trùng.
 */
import { createContext, useCallback, useContext, useRef, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

type Ask = (message: string) => Promise<string | null>;

const EmergencyReasonContext = createContext<Ask | null>(null);

export function useEmergencyReason(): Ask | null {
  return useContext(EmergencyReasonContext);
}

const QUICK = ["Ốm đau, khám bệnh", "Sửa đồ hỏng gấp", "Gửi tiền về nhà gấp", "Việc gia đình"];

export function EmergencyReasonProvider({ children }: { children: React.ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const resolver = useRef<((v: string | null) => void) | null>(null);

  const ask = useCallback<Ask>(
    (msg) =>
      new Promise((resolve) => {
        resolver.current?.(null);
        resolver.current = resolve;
        setReason("");
        setMessage(msg);
      }),
    [],
  );

  const finish = (value: string | null) => {
    const r = resolver.current;
    resolver.current = null;
    setMessage(null);
    r?.(value);
  };
  const ok = reason.trim().length >= 5;

  return (
    <EmergencyReasonContext.Provider value={ask}>
      {children}
      <ResponsiveDialog
        open={message !== null}
        onOpenChange={(o) => {
          if (!o) finish(null);
        }}
        title="Dùng tới quỹ khẩn cấp"
        description={message ?? ""}
        testId="emergency-reason-dialog"
      >
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok) finish(reason.trim());
          }}
        >
          <p className="flex items-start gap-2 rounded-lg bg-warning-surface p-3 text-sm text-warning">
            <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            Quỹ khẩn cấp luôn là 20% Tiết kiệm tự do, để phòng ốm đau, mất việc. Ghi rõ lý do; lý do
            được lưu ở trang Tiết kiệm.
          </p>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Lý do
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={200}
              rows={3}
              placeholder="Ví dụ: Bố mẹ ốm cần tiền viện phí"
              data-testid="emergency-reason-input"
            />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {QUICK.map((q) => (
              <Button
                key={q}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setReason(q)}
              >
                {q}
              </Button>
            ))}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => finish(null)}>
              Thôi, không làm
            </Button>
            <Button type="submit" disabled={!ok} data-testid="emergency-reason-submit">
              Tiếp tục
            </Button>
          </div>
        </form>
      </ResponsiveDialog>
    </EmergencyReasonContext.Provider>
  );
}
