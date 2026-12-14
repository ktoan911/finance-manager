"use client";

import { useId, useState } from "react";
import { Camera, SendHorizontal, Sparkles } from "lucide-react";
import { useAssistant } from "@/components/assistant/assistant-panel";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { assistantContextFor } from "@/lib/ui/assistant-suggestions";

/**
 * Ô hỏi lớn ở trang chủ (D26): gửi câu hỏi sang panel trợ lý, gợi ý nhanh, lối tắt chụp/tải hóa
 * đơn. Không tự gọi AI: panel trợ lý xử lý (một khung chat duy nhất, giữ lịch sử phiên).
 */
export function HomeAskBox() {
  const { openAssistant, pickReceipt, shortcut } = useAssistant();
  const money = useMoney();
  const id = useId();
  const [text, setText] = useState("");
  const suggestions = assistantContextFor("/", money.format, money.currency).suggestions.slice(
    0,
    3,
  );

  return (
    <section
      aria-labelledby={`${id}-h`}
      className="flex flex-col gap-3 rounded-2xl border border-primary/25 bg-accent/40 p-4 lg:p-6"
      data-testid="home-ask"
    >
      <h2 id={`${id}-h`} className="flex items-center gap-2 type-block font-[650] lg:type-block-lg">
        <Sparkles aria-hidden="true" className="size-5 text-primary" />
        Hỏi Sổ Tiền
        <kbd className="ml-auto hidden rounded border border-border bg-card px-1.5 font-sans type-caption font-normal text-muted-foreground lg:inline">
          {shortcut}
        </kbd>
      </h2>
      <form
        className="flex items-center gap-1 rounded-xl border border-input bg-card p-1.5 pl-3 has-[input:focus]:outline-2 has-[input:focus]:outline-offset-2 has-[input:focus]:outline-ring"
        onSubmit={(e) => {
          e.preventDefault();
          openAssistant({ text });
          setText("");
        }}
      >
        <label htmlFor={`${id}-q`} className="sr-only">
          Câu hỏi cho trợ lý
        </label>
        <input
          id={`${id}-q`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Hỏi về thu chi, ngân sách, tiết kiệm…"
          autoComplete="off"
          enterKeyHint="send"
          className="h-11 min-w-0 flex-1 bg-transparent text-base placeholder:text-muted-foreground"
          // Viền focus vẽ ở cả ô (focus-within của form), không vẽ lần hai trong ô.
          style={{ outline: "none", boxShadow: "none" }}
          data-testid="home-ask-input"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Chụp hoặc tải ảnh hóa đơn"
          onClick={pickReceipt}
          className="size-11 shrink-0"
        >
          <Camera aria-hidden="true" className="size-5" />
        </Button>
        <Button type="submit" className="h-11 shrink-0 px-4">
          <SendHorizontal aria-hidden="true" />
          <span className="max-sm:sr-only">Gửi</span>
        </Button>
      </form>
      <ul className="flex flex-wrap gap-2" aria-label="Gợi ý câu hỏi">
        {suggestions.map((s) => (
          <li key={s}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-auto min-h-9 max-w-full bg-card py-1.5 text-left whitespace-normal"
              onClick={() => openAssistant({ text: s })}
            >
              {s}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
