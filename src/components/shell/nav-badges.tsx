"use client";

import { createContext, useContext } from "react";
import { cn } from "@/lib/utils";

/** D36: số mục chưa đọc theo `href` của mục điều hướng (chấm đỏ). */
const NavBadgesContext = createContext<Readonly<Record<string, number>>>({});

export function NavBadgesProvider({
  badges,
  children,
}: {
  badges: Readonly<Record<string, number>>;
  children: React.ReactNode;
}) {
  return <NavBadgesContext.Provider value={badges}>{children}</NavBadgesContext.Provider>;
}

export function useNavBadge(href: string): number {
  return useContext(NavBadgesContext)[href] ?? 0;
}

export function useAnyNavBadge(hrefs: readonly string[]): number {
  const badges = useContext(NavBadgesContext);
  return hrefs.reduce((t, h) => t + (badges[h] ?? 0), 0);
}

/** Chấm đỏ kèm số (ẩn khi 0). `dot` = chỉ chấm, không số. */
export function UnreadDot({
  count,
  dot = false,
  className,
}: {
  count: number;
  dot?: boolean;
  className?: string;
}) {
  if (count <= 0) return null;
  const label = `${count} thông báo chưa đọc`;
  if (dot) {
    return (
      <span
        role="status"
        aria-label={label}
        className={cn("size-2.5 rounded-full bg-destructive ring-2 ring-card", className)}
      />
    );
  }
  return (
    <span
      aria-label={label}
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[0.6875rem] font-semibold leading-none text-white tabular-nums",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
