import Link from "next/link";
import { Clock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

/** Trang "Sắp có" Đợt 1: tiêu đề, nhãn, một câu và liên kết về tác vụ dùng được. */
export function ComingSoon({
  title,
  description,
  href,
  linkLabel,
}: {
  title: string;
  description: string;
  href: string;
  linkLabel: string;
}) {
  return (
    <section className="flex max-w-2xl flex-col items-start gap-4 rounded-xl border border-border bg-card p-6">
      <div className="flex items-center gap-3">
        <h1 className="type-page font-bold lg:type-page-lg">{title}</h1>
        <Badge variant="secondary" className="h-7 gap-1 px-2.5 text-sm">
          <Clock aria-hidden="true" className="size-4" />
          Sắp có
        </Badge>
      </div>
      <p className="text-muted-foreground">{description}</p>
      <Button asChild variant="outline">
        <Link href={href}>{linkLabel}</Link>
      </Button>
    </section>
  );
}
