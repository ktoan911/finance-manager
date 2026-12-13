"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Ellipsis } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { BOTTOM_NAV, isActive, MORE_NAV } from "@/lib/ui/nav";

const itemClass =
  "flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 text-[0.6875rem] leading-4 font-medium tracking-[-0.01em]";

/** Thanh điều hướng dưới (< 1024 px): bốn mục + "Thêm". */
export function MobileNav() {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const inMore = MORE_NAV.some((item) => isActive(pathname, item.href));

  return (
    <>
      <nav
        aria-label="Điều hướng chính"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      >
        <ul className="mx-auto flex h-16 max-w-xl items-stretch gap-0.5 px-1">
          {BOTTOM_NAV.map((item) => {
            const active = isActive(pathname, item.href);
            const Icon = item.icon;
            return (
              <li key={item.href} className="flex flex-auto">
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
                    <Icon
                      aria-hidden="true"
                      className="size-5"
                      strokeWidth={active ? 2.25 : 1.75}
                    />
                  </span>
                  <span className={cn("whitespace-nowrap", active && "font-semibold")}>
                    {item.label}
                  </span>
                </Link>
              </li>
            );
          })}
          <li className="flex flex-auto">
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
                  "flex h-7 w-12 items-center justify-center rounded-full",
                  inMore && "bg-accent",
                )}
              >
                <Ellipsis aria-hidden="true" className="size-5" />
              </span>
              <span className={cn("whitespace-nowrap", inMore && "font-semibold")}>Thêm</span>
            </button>
          </li>
        </ul>
      </nav>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent
          side="bottom"
          className="rounded-t-2xl pb-[calc(1rem+env(safe-area-inset-bottom))]"
        >
          <SheetHeader>
            <SheetTitle className="text-block">Thêm mục</SheetTitle>
            <SheetDescription className="sr-only">Các mục điều hướng khác</SheetDescription>
          </SheetHeader>
          <ul className="flex flex-col gap-1 px-4">
            {MORE_NAV.map((item) => {
              const active = isActive(pathname, item.href);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={() => setMoreOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex min-h-12 items-center gap-3 rounded-lg px-3 text-base",
                      active ? "bg-accent font-semibold text-accent-foreground" : "hover:bg-muted",
                    )}
                  >
                    <Icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
                    <span className="flex-1">{item.label}</span>
                    {item.soon ? <Badge variant="outline">Sắp có</Badge> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </SheetContent>
      </Sheet>
    </>
  );
}
