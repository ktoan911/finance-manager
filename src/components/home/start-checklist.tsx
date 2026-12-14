"use client";

import Link from "next/link";
import { ChevronRight, MessageCircleQuestion, Plus, Receipt, Target } from "lucide-react";
import { useAssistant } from "@/components/assistant/assistant-panel";
import { useQuickAdd } from "@/components/shell/quick-add-context";
import { cn } from "@/lib/utils";

const ITEM =
  "flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-muted";

/**
 * UX #7: trang chủ của sổ mới có danh sách "Bắt đầu" để người dùng biết bước tiếp theo, thay vì
 * chỉ thấy "Chưa có đánh giá". Chỉ hiện khi chưa có giao dịch nào.
 */
export function StartChecklist({ className }: { className?: string }) {
  const { openQuickAdd } = useQuickAdd();
  const { openAssistant } = useAssistant();
  const icon = "size-5 shrink-0 text-primary";
  return (
    <section
      aria-labelledby="start-h"
      data-testid="start-checklist"
      className={cn(
        "flex flex-col gap-2 rounded-xl border border-border bg-card p-4 lg:p-5",
        className,
      )}
    >
      <h2 id="start-h" className="type-block font-[650]">
        Bắt đầu
      </h2>
      <p className="text-sm text-muted-foreground">
        Vài bước để Sổ Tiền tính số chính xác và trợ lý tư vấn được ngay.
      </p>
      <ol className="flex flex-col">
        <li>
          <button type="button" className={ITEM} onClick={openQuickAdd}>
            <Plus aria-hidden="true" className={icon} />
            <span className="flex-1">Ghi khoản chi đầu tiên</span>
            <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
          </button>
        </li>
        <li>
          <Link href="/dong-tien?tab=dinh-ky" className={ITEM}>
            <Receipt aria-hidden="true" className={icon} />
            <span className="flex-1">Thêm hóa đơn cố định (tiền nhà, điện, điện thoại)</span>
            <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
          </Link>
        </li>
        <li>
          <Link href="/quy-muc-tieu" className={ITEM}>
            <Target aria-hidden="true" className={icon} />
            <span className="flex-1">Tạo quỹ mục tiêu đầu tiên</span>
            <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
          </Link>
        </li>
        <li>
          <button type="button" className={ITEM} onClick={() => openAssistant()}>
            <MessageCircleQuestion aria-hidden="true" className={icon} />
            <span className="flex-1">Hỏi trợ lý một câu</span>
            <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
          </button>
        </li>
      </ol>
    </section>
  );
}
