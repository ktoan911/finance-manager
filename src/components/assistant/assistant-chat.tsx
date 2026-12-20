"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ImagePlus, SendHorizontal, Trash2, X } from "lucide-react";
import type { Result } from "@/contracts";
import {
  ASSISTANT_MAX_HISTORY,
  ASSISTANT_MAX_MESSAGE_CHARS,
  ASSISTANT_RECEIPT_LABEL,
  type AskAssistantInput,
  type AssistantFormLink,
  type AssistantMessage,
  type AssistantProposal,
  type AssistantReply,
} from "@/contracts/assistant";
import { usePreferenceStore } from "@/components/providers/preferences-provider";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { resizeImageToDataUrl } from "@/lib/image-resize";
import { AssistantMarkdown } from "./markdown";
import { VoiceInputButton } from "./voice-input";
import { FormLinkCard } from "./form-link-card";
import { ProposalCard, type ExecuteProposalAction, type ProposalStatus } from "./proposal-card";

export type AskAssistantAction = (input: AskAssistantInput) => Promise<Result<AssistantReply>>;

interface Turn {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Ảnh hóa đơn đã gửi (chỉ giữ trong phiên, không lưu). */
  image?: string;
  /** D24a: nội dung hóa đơn server đọc từ ảnh; gửi lại dạng chữ ở các lượt sau thay cho ảnh. */
  receipt?: string;
  proposals?: { proposal: AssistantProposal; status: ProposalStatus; note?: string }[];
  /** UX #14: thẻ "Mở form điền sẵn". */
  forms?: AssistantFormLink[];
  toolsUsed?: string[];
  error?: boolean;
}

const SUGGESTIONS = [
  "Tháng này mình đã chi bao nhiêu, nhiều nhất vào đâu?",
  "Ngân sách kỳ này còn bao nhiêu?",
  "Ghi giúp: hôm nay ăn trưa 1.200 bằng tiền mặt",
  "Cách ghi giao dịch thẻ tín dụng thế nào?",
];

type PrefStore = ReturnType<typeof usePreferenceStore>;

/** D34: lịch sử chat lưu trên Turso (khóa `assistant-chat`), dùng chung mọi thiết bị. */
type ChatKey = "assistant-chat" | "advisor-chat";

function loadTurns(store: PrefStore, key: ChatKey): Turn[] {
  const v = store.get(key);
  return Array.isArray(v) ? (v as Turn[]) : [];
}

const MAX_SAVED_CHARS = 350_000;

function saveTurns(store: PrefStore, turns: Turn[], key: ChatKey) {
  // Không lưu ảnh; giữ tối đa 60 lượt gần nhất và dưới giới hạn kích thước.
  let slim = turns
    .map((t) => {
      const copy = { ...t };
      delete copy.image;
      return copy;
    })
    .slice(-60);
  while (slim.length > 0 && JSON.stringify(slim).length > MAX_SAVED_CHARS) slim = slim.slice(1);
  store.set(key, slim);
}

const STATUS_NOTE: Record<ProposalStatus, string> = {
  pending: "chưa xác nhận",
  done: "người dùng đã xác nhận, đã thực hiện",
  dismissed: "người dùng đã bỏ qua",
};

/** Lịch sử gửi lên server: chỉ chữ; kèm trạng thái các đề xuất để AI biết việc nào đã làm. */
export function toHistory(turns: Turn[]): AssistantMessage[] {
  return turns
    .filter((t) => !t.error)
    .map((t) => {
      const notes = (t.proposals ?? []).map(
        (p) =>
          `[Đề xuất "${p.proposal.title}": ${STATUS_NOTE[p.status]}${p.status === "done" && p.note ? `. ${p.note}` : ""}]`,
      );
      const receipt = t.receipt ? `${ASSISTANT_RECEIPT_LABEL}\n${t.receipt}` : "";
      const content = [t.content, receipt, ...notes].filter(Boolean).join("\n");
      return {
        role: t.role,
        content: content.slice(0, ASSISTANT_MAX_MESSAGE_CHARS) || (t.image ? "(ảnh hóa đơn)" : "…"),
      };
    })
    .slice(-ASSISTANT_MAX_HISTORY);
}

/**
 * Trạng thái chờ dễ hiểu (D24a, UX #10). Workers AI mất 9–15 giây mỗi request, một câu có thể cần
 * vài request; không có giới hạn theo phút nên không nói "giới hạn gói miễn phí". Sau 20 giây có
 * nút Hủy (bỏ qua câu trả lời đang chờ, hỏi lại được ngay).
 */
function PendingNote({ withImage, onCancel }: { withImage: boolean; onCancel: () => void }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  const text =
    seconds < 6
      ? withImage
        ? "Đang đọc hóa đơn…"
        : "Đang suy nghĩ…"
      : seconds < 45
        ? `Đang tra cứu… thường mất 10–40 giây (${seconds}s)`
        : `Vẫn đang chờ AI trả lời… ${seconds}s`;
  return (
    <div className="mr-auto flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2">
      <p role="status" className="text-sm text-muted-foreground">
        {text}
      </p>
      {seconds >= 20 ? (
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Hủy
        </Button>
      ) : null}
    </div>
  );
}

/** D26: tin gửi từ ngoài vào khung chat (ô hỏi trang chủ, gợi ý nhanh, lối tắt hóa đơn). */
export interface AssistantInbox {
  /** Mỗi id chỉ xử lý một lần. */
  id: string;
  /** Có ảnh: điền sẵn vào ô nhập; không ảnh: gửi ngay. */
  text?: string;
  /** Ảnh hóa đơn đã thu nhỏ (data URL), gắn vào tin kế tiếp. */
  image?: string;
}

const LAYOUT = {
  page: {
    root: "flex min-h-[60svh] flex-col gap-4",
    list: "flex flex-1 flex-col gap-3",
    // D42: ghim trên thanh dưới (4 rem + vùng an toàn iPhone), không bị thanh che.
    form: "sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] flex flex-col gap-2 rounded-xl border border-border bg-background p-2 lg:bottom-4",
  },
  // Panel (D26): danh sách cuộn riêng, ô nhập ghim đáy panel.
  // D43: điện thoại — danh sách nằm trong luồng trang (tài liệu cuộn), ô nhập dính đáy màn hình;
  // desktop — danh sách cuộn riêng trong cột panel.
  panel: {
    root: "flex min-h-0 flex-1 flex-col gap-3",
    list: "flex flex-1 flex-col gap-3 px-4 pt-1 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain",
    form: "sticky bottom-0 z-10 mx-0 flex shrink-0 flex-col gap-2 border-t border-border bg-background p-2 px-4 pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:static lg:mx-4 lg:mb-4 lg:rounded-xl lg:border lg:px-2 lg:pb-2",
  },
} as const;

export function AssistantChat({
  ask,
  execute,
  enabled,
  suggestions = SUGGESTIONS,
  inbox = null,
  layout = "page",
  mode = "assistant",
  placeholder,
}: {
  /** D53: "advisor" = chế độ AI cố vấn (lịch sử riêng, không ảnh, chỉ đọc). */
  mode?: "assistant" | "advisor";
  placeholder?: string;
  ask: AskAssistantAction;
  execute: ExecuteProposalAction;
  enabled: boolean;
  /** D26: gợi ý theo trang đang xem. */
  suggestions?: readonly string[];
  inbox?: AssistantInbox | null;
  layout?: keyof typeof LAYOUT;
}) {
  const router = useRouter();
  const prefs = usePreferenceStore();
  const chatKey: ChatKey = mode === "advisor" ? "advisor-chat" : "assistant-chat";
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [pendingWithImage, setPendingWithImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const handledInbox = useRef<string | null>(null);
  /** Lượt đang chờ; Hủy đổi giá trị này để bỏ qua câu trả lời đến sau. */
  const activeRequest = useRef<string | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- khôi phục phiên một lần sau hydrate
    setTurns(loadTurns(prefs, chatKey));
    setReady(true);
  }, [prefs, chatKey]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, pending, ready]);
  useEffect(() => {
    // Chỉ lưu sau khi đã khôi phục phiên (render có `ready`): lần chạy đầu cùng lượt với effect
    // khôi phục vẫn mang `turns = []` và sẽ xóa lịch sử (rõ nhất khi StrictMode chạy effect hai lần).
    if (!ready) return;
    // Gom các thay đổi liên tiếp (đang chờ → trả lời → xác nhận) thành một lần ghi.
    const timer = setTimeout(() => saveTurns(prefs, turns, chatKey), 800);
    return () => clearTimeout(timer);
  }, [turns, ready, prefs, chatKey]);

  // D26: xử lý tin từ ngoài sau khi đã khôi phục phiên (để không ghi đè lịch sử).
  useEffect(() => {
    if (!ready || !inbox || handledInbox.current === inbox.id) return;
    handledInbox.current = inbox.id;
    /* eslint-disable react-hooks/set-state-in-effect -- nhận tin một lần theo id */
    if (inbox.image) {
      setImage(inbox.image);
      if (inbox.text) setText(inbox.text);
    } else if (inbox.text) {
      void send(inbox.text);
    }
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `send` đổi mỗi lần render
  }, [ready, inbox]);

  async function pickImage(file: File | undefined) {
    setImageError(null);
    if (!file) return;
    try {
      setImage(await resizeImageToDataUrl(file));
    } catch {
      setImageError("Không đọc được ảnh này. Thử ảnh JPEG hoặc PNG khác.");
    }
  }

  async function send(message: string) {
    const content = message.trim();
    if (pending || (!content && !image)) return;
    const userTurn: Turn = {
      id: crypto.randomUUID(),
      role: "user",
      content: content || "Đọc hóa đơn này và ghi giúp mình.",
      ...(image ? { image } : {}),
    };
    const next = [...turns, userTurn];
    setTurns(next);
    setText("");
    const sentImage = image;
    setImage(null);
    setPendingWithImage(Boolean(sentImage));
    setPending(true);
    const requestId = userTurn.id;
    activeRequest.current = requestId;
    try {
      const result = await ask({
        messages: toHistory(next),
        ...(mode === "advisor" ? { mode } : {}),
        ...(sentImage ? { image: sentImage } : {}),
      });
      if (activeRequest.current !== requestId) return;
      const reply: Turn = result.ok
        ? {
            id: crypto.randomUUID(),
            role: "assistant",
            content: result.data.message,
            proposals: result.data.proposals.map((proposal) => ({ proposal, status: "pending" })),
            ...(result.data.forms?.length ? { forms: result.data.forms } : {}),
            toolsUsed: result.data.toolsUsed,
          }
        : {
            id: crypto.randomUUID(),
            role: "assistant",
            content: result.error.message,
            error: true,
          };
      const receipt = result.ok ? result.data.receipt : undefined;
      setTurns((current) => [
        ...current.map((t) => (t.id === userTurn.id && receipt ? { ...t, receipt } : t)),
        reply,
      ]);
    } catch {
      if (activeRequest.current !== requestId) return;
      setTurns((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: "Mất kết nối tới server. Thử lại nhé.",
          error: true,
        },
      ]);
    } finally {
      if (activeRequest.current === requestId) {
        activeRequest.current = null;
        setPending(false);
      }
    }
  }

  function cancelPending() {
    activeRequest.current = null;
    setPending(false);
    setTurns((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        role: "assistant",
        content: "Đã hủy câu hỏi này. Bạn có thể hỏi lại hoặc hỏi ngắn hơn.",
        error: true,
      },
    ]);
  }

  function replaceProposal(turnId: string, next: AssistantProposal) {
    setTurns((current) =>
      current.map((t) =>
        t.id !== turnId
          ? t
          : {
              ...t,
              proposals: t.proposals?.map((p) =>
                p.proposal.id === next.id ? { ...p, proposal: next } : p,
              ),
            },
      ),
    );
  }

  function setProposalStatus(
    turnId: string,
    proposalId: string,
    status: ProposalStatus,
    note?: string,
  ) {
    setTurns((current) =>
      current.map((t) =>
        t.id !== turnId
          ? t
          : {
              ...t,
              proposals: t.proposals?.map((p) =>
                // Ghi chú kết quả (ví dụ mã chuyển hũ) đi vào lịch sử để AI hoàn tác được.
                p.proposal.id === proposalId ? { ...p, status, ...(note ? { note } : {}) } : p,
              ),
            },
      ),
    );
    if (status === "done") router.refresh();
  }

  if (!enabled) {
    return (
      <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
        Trợ lý AI chưa được bật. Cấu hình nhà cung cấp AI trên server (xem hướng dẫn triển khai) rồi
        deploy lại.
      </p>
    );
  }

  return (
    <div className={LAYOUT[layout].root}>
      <div className={LAYOUT[layout].list} aria-live="polite">
        {turns.length === 0 ? (
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
            <p className="text-sm text-muted-foreground">
              Hỏi về thu chi, ngân sách, quỹ; gửi ảnh hóa đơn để ghi giao dịch; hoặc nhờ làm hộ. Mọi
              thay đổi dữ liệu đều chờ bạn bấm Xác nhận.
            </p>
            <div className="flex flex-wrap gap-2">
              {suggestions.map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant="outline"
                  className="h-auto min-h-9 max-w-full py-1.5 text-left whitespace-normal"
                  onClick={() => send(s)}
                >
                  {s}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {turns.map((t) => (
          <div
            key={t.id}
            className={
              t.role === "user"
                ? "ml-auto flex max-w-[85%] flex-col gap-2 rounded-xl bg-primary px-3 py-2 text-primary-foreground"
                : "mr-auto flex w-full max-w-[95%] flex-col gap-2 rounded-xl border border-border bg-card px-3 py-2"
            }
          >
            {t.image ? (
              // eslint-disable-next-line @next/next/no-img-element -- ảnh data URL tạm thời
              <img src={t.image} alt="Ảnh hóa đơn đã gửi" className="max-h-48 w-auto rounded-md" />
            ) : null}
            {t.role === "assistant" && !t.error ? (
              <AssistantMarkdown text={t.content} />
            ) : (
              <p className={`text-sm whitespace-pre-wrap ${t.error ? "text-destructive" : ""}`}>
                {t.content}
              </p>
            )}
            {t.proposals?.map((p) => (
              <ProposalCard
                key={p.proposal.id}
                proposal={p.proposal}
                status={p.status}
                execute={execute}
                onStatus={(status, note) => setProposalStatus(t.id, p.proposal.id, status, note)}
                onChange={(next) => replaceProposal(t.id, next)}
              />
            ))}
            {t.forms?.map((f) => (
              <FormLinkCard key={f.id} form={f} />
            ))}
          </div>
        ))}
        {pending ? <PendingNote withImage={pendingWithImage} onCancel={cancelPending} /> : null}
        <div ref={endRef} />
      </div>

      <form
        className={LAYOUT[layout].form}
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        {image ? (
          <div className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- ảnh xem trước tạm thời */}
            <img src={image} alt="Ảnh hóa đơn sẽ gửi" className="h-16 w-auto rounded-md" />
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="Bỏ ảnh"
              onClick={() => setImage(null)}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        ) : null}
        {imageError ? (
          <p role="alert" className="text-sm text-destructive">
            {imageError}
          </p>
        ) : null}
        <label htmlFor="assistant-input" className="sr-only">
          Tin nhắn cho trợ lý
        </label>
        <Textarea
          id="assistant-input"
          value={text}
          maxLength={ASSISTANT_MAX_MESSAGE_CHARS}
          // UX #19: nhãn ngắn (không bị cắt trên điện thoại); gợi ý phím chỉ hiện trên desktop.
          placeholder={placeholder ?? "Hỏi Sổ Tiền…"}
          aria-describedby="assistant-input-hint"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(text);
            }
          }}
          disabled={pending}
        />
        <p id="assistant-input-hint" className="hidden text-xs text-muted-foreground lg:block">
          Enter để gửi, Shift+Enter xuống dòng.
        </p>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap gap-1">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                void pickImage(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {mode === "advisor" ? null : (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => fileRef.current?.click()}
                disabled={pending}
              >
                <ImagePlus aria-hidden="true" />
                {/* D43: màn hẹp chỉ hiện biểu tượng để nút Gửi không tràn. */}
                <span className="max-sm:sr-only">Ảnh hóa đơn</span>
              </Button>
            )}
            <VoiceInputButton
              disabled={pending}
              onError={setImageError}
              onText={(spoken) =>
                setText((current) =>
                  (current.trim() ? `${current.trimEnd()} ${spoken}` : spoken).slice(
                    0,
                    ASSISTANT_MAX_MESSAGE_CHARS,
                  ),
                )
              }
            />
            {turns.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setTurns([])}
                disabled={pending}
              >
                <Trash2 aria-hidden="true" />
                <span className="max-sm:sr-only">Cuộc mới</span>
              </Button>
            ) : null}
          </div>
          <Button
            type="submit"
            size="sm"
            className="shrink-0"
            disabled={pending || (!text.trim() && !image)}
          >
            <SendHorizontal aria-hidden="true" />
            Gửi
          </Button>
        </div>
      </form>
    </div>
  );
}
