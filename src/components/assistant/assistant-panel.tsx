"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Maximize2, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useMoney } from "@/components/providers/currency-provider";
import { resizeImageToDataUrl } from "@/lib/image-resize";
import { assistantContextFor } from "@/lib/ui/assistant-suggestions";
import { cn } from "@/lib/utils";
import { AssistantChat, type AskAssistantAction, type AssistantInbox } from "./assistant-chat";
import type { ExecuteProposalAction } from "./proposal-card";

/** Trang trợ lý toàn màn hình: ở đây không mở panel (tránh hai khung chat cùng lúc). */
export const ASSISTANT_PAGE = "/tro-ly";

export interface AssistantActions {
  ask: AskAssistantAction;
  execute: ExecuteProposalAction;
  enabled: boolean;
}

interface AssistantState {
  open: boolean;
  /** Mở trợ lý; `text` gửi ngay, `image` gắn sẵn vào ô nhập. */
  openAssistant: (message?: { text?: string; image?: string }) => void;
  closeAssistant: () => void;
  /** Mở bộ chọn ảnh hóa đơn (chụp hoặc tải lên) rồi mở trợ lý với ảnh đã thu nhỏ. */
  pickReceipt: () => void;
  /** Nhãn phím tắt theo hệ điều hành ("Ctrl K" / "⌘ K"). */
  shortcut: string;
}

const AssistantContext = createContext<AssistantState | null>(null);

export function useAssistant(): AssistantState {
  const ctx = useContext(AssistantContext);
  if (!ctx) throw new Error("useAssistant cần nằm trong AssistantProvider");
  return ctx;
}

function useIsMac(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent),
    () => false,
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * D26: trợ lý mở được từ mọi trang (nút, Ctrl/Cmd+K, nút AI giữa thanh dưới, ô hỏi trang chủ).
 *
 * Panel luôn được mount (ẩn khi đóng) để câu trả lời đang chờ không mất khi người dùng đóng panel
 * xem trang. Khi mở: phần còn lại của app `inert`, Tab xoay vòng trong panel, Esc đóng, focus trả
 * về nút đã mở. Desktop là cột phải 28 rem có lớp phủ; dưới 1024 px là toàn màn hình.
 */
export function AssistantProvider({
  actions,
  children,
}: {
  actions: AssistantActions;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const onAssistantPage = pathname === ASSISTANT_PAGE;
  const [open, setOpen] = useState(false);
  const [inbox, setInbox] = useState<AssistantInbox | null>(null);
  // D43: trên điện thoại panel thay chỗ trang (trang ẩn đi) ⇒ nhớ vị trí cuộn để trả lại khi đóng.
  const savedScroll = useRef<{ path: string; y: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const isMac = useIsMac();

  // Đóng khi chuyển trang (ví dụ bấm liên kết trong câu trả lời).
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setOpen(false);
  }

  const openAssistant = useCallback(
    (message?: { text?: string; image?: string }) => {
      if (onAssistantPage) {
        document.getElementById("assistant-input")?.focus();
        return;
      }
      if (message && (message.text?.trim() || message.image)) {
        setInbox({ id: crypto.randomUUID(), ...message });
      }
      if (!open) savedScroll.current = { path: pathname, y: window.scrollY };
      setOpen(true);
    },
    [onAssistantPage, open, pathname],
  );
  useEffect(() => {
    if (open) return;
    const saved = savedScroll.current;
    savedScroll.current = null;
    // Đóng trên cùng trang: trả lại chỗ đang xem (chuyển trang thì để Next cuộn về đầu).
    if (saved && saved.path === pathname && saved.y > 0) {
      requestAnimationFrame(() => window.scrollTo(0, saved.y));
    }
  }, [open, pathname]);
  const closeAssistant = useCallback(() => setOpen(false), []);
  const pickReceipt = useCallback(() => fileRef.current?.click(), []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key.toLowerCase() !== "k" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey)
        return;
      if (e.isComposing) return;
      e.preventDefault();
      if (open) setOpen(false);
      else openAssistant();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, openAssistant]);

  const value = useMemo<AssistantState>(
    () => ({
      open,
      openAssistant,
      closeAssistant,
      pickReceipt,
      shortcut: isMac ? "⌘ K" : "Ctrl K",
    }),
    [open, openAssistant, closeAssistant, pickReceipt, isMac],
  );

  return (
    <AssistantContext.Provider value={value}>
      {children}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="receipt-input"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          try {
            openAssistant({ image: await resizeImageToDataUrl(file) });
          } catch {
            toast.error("Không đọc được ảnh này. Thử ảnh JPEG hoặc PNG khác.");
          }
        }}
      />
      {onAssistantPage ? null : (
        <AssistantPanel
          open={open}
          onClose={closeAssistant}
          inbox={inbox}
          actions={actions}
          pathname={pathname}
        />
      )}
    </AssistantContext.Provider>
  );
}

/** Bọc phần app nền: `inert` khi panel mở để focus và trình đọc màn hình chỉ ở trong panel. */
export function AssistantInertFrame({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const { open } = useAssistant();
  // D43: dưới 1024 px panel nằm trong luồng trang và trang nền ẩn hẳn ⇒ cả khung chat cuộn bằng
  // cuộn của tài liệu (iPhone không vuốt được vùng cuộn trong lớp `fixed` toàn màn hình).
  return (
    <div inert={open} className={cn(className, open && "max-lg:hidden")}>
      {children}
    </div>
  );
}

function AssistantPanel({
  open,
  onClose,
  inbox,
  actions,
  pathname,
}: {
  open: boolean;
  onClose: () => void;
  inbox: AssistantInbox | null;
  actions: AssistantActions;
  pathname: string;
}) {
  const money = useMoney();
  const titleId = useId();
  const descId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const context = useMemo(
    () => assistantContextFor(pathname, money.format, money.currency),
    [pathname, money],
  );

  useEffect(() => {
    if (!open) return;
    returnFocus.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    // Chờ panel hiện (bỏ `hidden`) rồi focus ô nhập, hoặc phần tử đầu tiên nếu trợ lý chưa bật.
    const desktop = window.matchMedia("(min-width: 1024px)").matches;
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const id = requestAnimationFrame(() => {
      if (!desktop) window.scrollTo(0, document.documentElement.scrollHeight);
      // Điện thoại: không tự bật bàn phím che mất cuộc trò chuyện.
      const target = touch
        ? panel?.querySelector<HTMLElement>(FOCUSABLE)
        : (panel?.querySelector<HTMLElement>("#assistant-input") ??
          panel?.querySelector<HTMLElement>(FOCUSABLE));
      target?.focus({ preventScroll: !desktop });
    });
    // Desktop: panel nổi trên trang ⇒ khóa cuộn trang. Điện thoại: panel chính là trang.
    const root = document.documentElement;
    const prevOverflow = root.style.overflow;
    if (desktop) root.style.overflow = "hidden";
    return () => {
      cancelAnimationFrame(id);
      root.style.overflow = prevOverflow;
      const back = returnFocus.current;
      if (back && back.isConnected) back.focus();
    };
  }, [open]);

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab" || !panelRef.current) return;
    const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => el.offsetParent !== null || el === document.activeElement,
    );
    const first = items[0];
    const last = items.at(-1);
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <>
      <div
        aria-hidden="true"
        hidden={!open}
        onClick={onClose}
        className="fixed inset-0 z-40 hidden bg-black/20 motion-safe:animate-in motion-safe:fade-in-0 lg:block"
      />
      <div
        ref={panelRef}
        // Panel luôn mount (giữ câu trả lời đang chờ); chỉ là hộp thoại khi đang mở.
        role={open ? "dialog" : undefined}
        aria-modal={open ? true : undefined}
        aria-labelledby={titleId}
        aria-describedby={descId}
        hidden={!open}
        onKeyDown={onKeyDown}
        data-testid="assistant-panel"
        style={
          viewport ? { top: viewport.top, height: viewport.height, bottom: "auto" } : undefined
        }
        className={cn(
          // Điện thoại: trong luồng trang (cuộn bằng tài liệu); desktop: cột phải cố định 28 rem.
          "flex min-h-dvh flex-col bg-background pt-[env(safe-area-inset-top)]",
          "lg:fixed lg:inset-y-0 lg:right-0 lg:z-50 lg:min-h-0 lg:w-[28rem] lg:border-l lg:border-border lg:pt-0 lg:shadow-xl",
          "motion-safe:animate-in motion-safe:fade-in-0 lg:motion-safe:slide-in-from-right-10",
        )}
      >
        <div className="sticky top-[env(safe-area-inset-top)] z-10 flex items-start gap-2 border-b border-border bg-background px-4 py-3 lg:static">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Sparkles aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="type-block font-[650]">
              Trợ lý Sổ Tiền
            </h2>
            <p id={descId} className="type-caption text-muted-foreground">
              Đang xem: {context.page}. Thay đổi chỉ được ghi khi bạn xác nhận.
            </p>
          </div>
          <Button asChild variant="ghost" size="icon">
            <Link href={ASSISTANT_PAGE} aria-label="Mở trợ lý toàn trang">
              <Maximize2 aria-hidden="true" />
            </Link>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Đóng trợ lý"
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
        <AssistantChat
          layout="panel"
          ask={actions.ask}
          execute={actions.execute}
          enabled={actions.enabled}
          suggestions={context.suggestions}
          // Trợ lý chưa bật: không gửi gì lên server.
          inbox={actions.enabled ? inbox : null}
        />
      </div>
    </>
  );
}
