"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Ellipsis, Sparkles } from "lucide-react";
import { useAssistant } from "@/components/assistant/assistant-panel";
import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { BOTTOM_NAV_END, BOTTOM_NAV_START, isActive, MORE_NAV, type NavItem } from "@/lib/ui/nav";
import { UnreadDot, useAnyNavBadge, useNavBadge } from "./nav-badges";

const itemClass =
  "flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1 text-center type-caption font-medium";

function BottomLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = isActive(pathname, item.href);
  const Icon = item.icon;
  return (
    <li className="flex min-w-0 flex-1">
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          itemClass,
          active ? "text-primary" : "text-muted-foreground hover:text-foreground",
        )}
      >
        <span
          className={cn(
            "flex h-7 w-12 items-center justify-center rounded-full",
            active && "bg-accent",
          )}
        >
          <Icon aria-hidden="true" className="size-5" strokeWidth={active ? 2.25 : 1.75} />
        </span>
        <span className={cn("text-balance", active && "font-semibold")}>{item.label}</span>
      </Link>
    </li>
  );
}

/**
 * D26: nút Trợ lý ở giữa thanh dưới, tròn, nổi lên trên mép thanh. Mở trợ lý toàn màn hình (hoặc
 * focus ô nhập khi đang ở trang Trợ lý).
 */
function AssistantNavButton({ pathname }: { pathname: string }) {
  const { openAssistant, open } = useAssistant();
  const active = open || isActive(pathname, "/tro-ly");
  return (
    <li className="flex min-w-0 flex-1 justify-center">
      <button
        type="button"
        onClick={() => openAssistant()}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid="nav-assistant"
        className={cn(itemClass, "relative -mt-5 justify-end text-primary")}
      >
        <span
          className={cn(
            "flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-4 ring-card",
            active && "ring-accent",
          )}
        >
          <Sparkles aria-hidden="true" className="size-6" strokeWidth={2} />
        </span>
        <span className="font-semibold">Trợ lý</span>
      </button>
    </li>
  );
}

function MoreLink({
  item,
  pathname,
  onNavigate,
}: {
  item: NavItem;
  pathname: string;
  onNavigate: () => void;
}) {
  const active = isActive(pathname, item.href);
  const unread = useNavBadge(item.href);
  const Icon = item.icon;
  return (
    <li>
      <Link
        href={item.href}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-h-12 items-center gap-2.5 rounded-lg px-3 text-[0.9375rem] leading-tight",
          active ? "bg-accent font-semibold text-accent-foreground" : "hover:bg-muted",
        )}
      >
        <Icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
        <span className="flex-1">{item.label}</span>
        <UnreadDot count={unread} />
        {item.soon ? <Badge variant="outline">Sắp có</Badge> : null}
      </Link>
    </li>
  );
}

/** Thanh điều hướng dưới (< 1024 px): Trang chủ · Giao dịch · [Trợ lý] · Ngân sách · Thêm. */
export function MobileNav() {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  // Trang Trợ lý đã được đánh dấu ở nút giữa.
  const inMore = MORE_NAV.some((item) => isActive(pathname, item.href));
  const moreUnread = useAnyNavBadge(MORE_NAV.map((item) => item.href));

  return (
    <>
      <nav
        aria-label="Điều hướng chính"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <ul className="mx-auto flex min-h-16 max-w-xl items-stretch gap-0.5 px-1">
          {BOTTOM_NAV_START.map((item) => (
            <BottomLink key={item.href} item={item} pathname={pathname} />
          ))}
          <AssistantNavButton pathname={pathname} />
          {BOTTOM_NAV_END.map((item) => (
            <BottomLink key={item.href} item={item} pathname={pathname} />
          ))}
          <li className="flex min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              aria-label={inMore ? "Mở thêm mục (đang ở nhóm này)" : "Mở thêm mục"}
              className={cn(
                itemClass,
                inMore ? "text-primary" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "relative flex h-7 w-12 items-center justify-center rounded-full",
                  inMore && "bg-accent",
                )}
              >
                <Ellipsis aria-hidden="true" className="size-5" />
                <UnreadDot count={moreUnread} dot className="absolute top-0 right-2.5" />
              </span>
              <span className={cn(inMore && "font-semibold")}>Thêm</span>
            </button>
          </li>
        </ul>
      </nav>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent
          side="bottom"
          className="max-h-[85dvh] gap-2 overflow-y-auto overscroll-contain rounded-t-2xl pb-[calc(1rem+env(safe-area-inset-bottom))]"
        >
          <SheetHeader>
            <SheetTitle className="type-block">Thêm mục</SheetTitle>
            <SheetDescription className="sr-only">Các mục điều hướng khác</SheetDescription>
          </SheetHeader>
          {/* D42: danh sách dài (≈ 12 mục) — 2 cột và cuộn được trong ngăn trên màn hình thấp. */}
          <ul className="grid grid-cols-2 gap-1 px-4">
            {MORE_NAV.map((item) => (
              <MoreLink
                key={item.href}
                item={item}
                pathname={pathname}
                onNavigate={() => setMoreOpen(false)}
              />
            ))}
          </ul>
        </SheetContent>
      </Sheet>
    </>
  );
}
