import Link from "next/link";
import { ExternalLink } from "lucide-react";
import type { AssistantFormLink } from "@/contracts/assistant";
import { Button } from "@/components/ui/button";

/**
 * UX #14: thẻ dự phòng "Mở form điền sẵn" cho thao tác trợ lý chưa làm hộ được. Không ghi gì: chỉ
 * dẫn tới đúng trang trong app (đường dẫn do server dựng, luôn bắt đầu bằng "/").
 */
export function FormLinkCard({ form }: { form: AssistantFormLink }) {
  if (!form.href.startsWith("/") || form.href.startsWith("//")) return null;
  return (
    <div
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background p-3"
      aria-label={`Mở form: ${form.title}`}
    >
      <p className="font-medium break-words">{form.title}</p>
      {form.details.length > 0 ? (
        <ul className="flex flex-col gap-0.5 text-sm break-words text-muted-foreground">
          {form.details.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      ) : null}
      <Button asChild size="sm" variant="outline" className="self-start">
        <Link href={form.href}>
          <ExternalLink aria-hidden="true" />
          Mở form điền sẵn
        </Link>
      </Button>
    </div>
  );
}
