"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { isActive, MANAGE_NAV, PRIMARY_NAV, type NavItem } from "@/lib/ui/nav";

function SidebarLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = isActive(pathname, item.href);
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
        {item.soon ? (
          <Badge variant="outline" className="h-5 px-1.5 text-[0.6875rem] font-medium">
            Sắp có
          </Badge>
        ) : null}
      </Link>
    </li>
  );
}

/** Sidebar desktop (≥ 1024 px): mục chính, đường phân cách, nhóm quản lý. */
export function AppSidebar() {
  const pathname = usePathname();
  return (
    <aside
      data-slot="sidebar"
      className="hidden w-[200px] shrink-0 border-r border-sidebar-border bg-sidebar lg:block desk:w-56"
    >
      <div className="sticky top-0 flex h-dvh flex-col px-3 py-5">
        <Link
          href="/"
          className="mb-6 flex min-h-11 items-center gap-2 rounded-lg px-3 text-lg font-bold text-sidebar-foreground"
        >
          <BookOpen aria-hidden="true" className="size-6 text-sidebar-primary" strokeWidth={2} />
          Sổ Tiền
        </Link>
        <nav aria-label="Điều hướng chính" className="flex flex-1 flex-col">
          <ul className="flex flex-col gap-1">
            {PRIMARY_NAV.map((item) => (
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
