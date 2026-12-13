import Link from "next/link";
import { cn } from "@/lib/utils";

/** Hai thẻ "Danh mục và cảnh báo" (wave3-spec §5): mỗi thẻ là một route riêng. */
export function RulesAlertsTabs({ current }: { current: "rules" | "alerts" }) {
  const items = [
    { href: "/cai-dat/quy-tac", label: "Quy tắc gợi ý", key: "rules" },
    { href: "/cai-dat/canh-bao", label: "Cảnh báo theo ngưỡng", key: "alerts" },
  ] as const;
  return (
    <nav
      aria-label="Danh mục và cảnh báo"
      className="flex w-full rounded-lg bg-muted p-[3px] sm:w-fit"
    >
      {items.map((i) => (
        <Link
          key={i.key}
          href={i.href}
          aria-current={current === i.key ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 flex-1 items-center justify-center rounded-md px-4 text-sm font-medium sm:flex-none",
            current === i.key
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
