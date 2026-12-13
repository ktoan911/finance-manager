import Link from "next/link";
import { cn } from "@/lib/utils";

/** Liên kết độc lập, vùng chạm ≥ 44 px, gạch chân khi hover/focus. */
export function TextLink({
  href,
  children,
  className,
  ...rest
}: React.ComponentProps<typeof Link> & { className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:underline",
        className,
      )}
      {...rest}
    >
      {children}
    </Link>
  );
}

/** Số liệu bấm được: giữ dáng liên kết, gạch chân khi focus/hover (typography-layout.md). */
export function NumberLink({
  href,
  children,
  className,
  ...rest
}: React.ComponentProps<typeof Link> & { className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "num inline-flex min-h-11 items-center decoration-1 underline-offset-4 hover:underline focus-visible:underline",
        className,
      )}
      {...rest}
    >
      {children}
    </Link>
  );
}
