"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Sparkles } from "lucide-react";
import { useAssistant } from "@/components/assistant/assistant-panel";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { isActive, MANAGE_NAV, PRIMARY_NAV, TOOLS_NAV, type NavItem } from "@/lib/ui/nav";
import { UnreadDot, useNavBadge } from "./nav-badges";

function SidebarLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = isActive(pathname, item.href);
  const unread = useNavBadge(item.href);
  const Icon = item.icon;
  return (
    <li>
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "relative flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors",
          "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
          active &&
            "bg-sidebar-accent font-semibold text-sidebar-accent-foreground before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-full before:bg-sidebar-primary",
        )}
      >
        <Icon aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
        <span className="flex-1">{item.label}</span>
        <UnreadDot count={unread} />
        {item.soon ? (
          <Badge variant="outline" className="h-5 px-1.5 text-[0.6875rem] font-medium">
            Sắp có
          </Badge>
        ) : null}
      </Link>
    </li>
  );
}

/** D26: nút mở trợ lý ở đầu sidebar, kèm phím tắt. */
function AskAssistantButton() {
  const { openAssistant, shortcut, open } = useAssistant();
  return (
    <button
      type="button"
      onClick={() => openAssistant()}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-keyshortcuts="Control+K Meta+K"
      data-testid="sidebar-ask-assistant"
      className="mb-4 flex min-h-11 w-full items-center gap-2 rounded-lg border border-sidebar-border bg-card px-3 text-left text-sm font-medium text-sidebar-foreground shadow-xs transition-colors hover:border-sidebar-primary/50 hover:bg-sidebar-accent"
    >
      <Sparkles aria-hidden="true" className="size-4 shrink-0 text-sidebar-primary" />
      <span className="flex-1">Hỏi Sổ Tiền…</span>
      <kbd className="hidden rounded border border-sidebar-border bg-sidebar px-1.5 font-sans type-caption text-muted-foreground desk:inline">
        {shortcut}
      </kbd>
    </button>
  );
}

/** Sidebar desktop (≥ 1024 px): nút hỏi trợ lý, mục chính, đường phân cách, nhóm quản lý. */
export function AppSidebar() {
  const pathname = usePathname();
  return (
    <aside
      data-slot="sidebar"
      className="hidden w-[200px] shrink-0 border-r border-sidebar-border bg-sidebar lg:block desk:w-56"
    >
      <div className="sticky top-0 flex h-dvh flex-col overflow-y-auto px-3 py-5">
        <Link
          href="/"
          className="mb-4 flex min-h-11 items-center gap-2 rounded-lg px-3 text-lg font-bold text-sidebar-foreground"
        >
          <BookOpen aria-hidden="true" className="size-6 text-sidebar-primary" strokeWidth={2} />
          Sổ Tiền
        </Link>
        <AskAssistantButton />
        <nav aria-label="Điều hướng chính" className="flex flex-1 flex-col">
          <ul className="flex flex-col gap-1">
            {PRIMARY_NAV.map((item) => (
              <SidebarLink key={item.href} item={item} pathname={pathname} />
            ))}
          </ul>
          <p className="mt-4 px-3 pb-1 type-caption font-medium text-muted-foreground">Công cụ</p>
          <ul className="flex flex-col gap-1">
            {TOOLS_NAV.map((item) => (
              <SidebarLink key={item.href} item={item} pathname={pathname} />
            ))}
          </ul>
          <div className="mt-auto">
            <hr className="my-4 border-sidebar-border" />
            <p className="px-3 pb-1 type-caption font-medium text-muted-foreground">Quản lý</p>
            <ul className="flex flex-col gap-1">
              {MANAGE_NAV.map((item) => (
                <SidebarLink key={item.href} item={item} pathname={pathname} />
              ))}
            </ul>
          </div>
        </nav>
      </div>
    </aside>
  );
}
