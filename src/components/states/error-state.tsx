"use client";

import { useEffect, useRef } from "react";
import { RotateCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Dùng trong `error.tsx`: "Chưa tải được {tên phần}. · Thử lại". Focus vào thông báo. */
export function ErrorState({ part, onRetry }: { part: string; onRetry: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      className="flex flex-col items-start gap-3 rounded-xl border border-negative/40 bg-negative-surface p-5 text-negative"
    >
      <div className="flex items-center gap-2 font-semibold">
        <TriangleAlert aria-hidden="true" className="size-5" />
        Chưa tải được {part}.
      </div>
      <Button type="button" variant="outline" onClick={onRetry}>
        <RotateCw aria-hidden="true" />
        Thử lại
      </Button>
    </div>
  );
}
