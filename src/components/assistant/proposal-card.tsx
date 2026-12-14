"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Check, ChevronDown, ChevronUp, X } from "lucide-react";
import type { Result } from "@/contracts";
import type {
  AssistantProposal,
  ExecuteProposalInput,
  ExecuteProposalResult,
} from "@/contracts/assistant";
import { Button } from "@/components/ui/button";
import { isoDatesToVi } from "@/lib/ui/text-dates";

/** Năm hiện tại theo giờ Tokyo (để quyết định có ghi năm sau ngày dd/MM). */
const CURRENT_YEAR = Number(
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric" }).format(new Date()),
);

export type ExecuteProposalAction = (
  input: ExecuteProposalInput,
) => Promise<Result<ExecuteProposalResult>>;

export type ProposalStatus = "pending" | "done" | "dismissed";

/** D26: thẻ dài (ví dụ áp dụng phương án phân bổ) chỉ hiện vài dòng đầu, có nút xem thêm. */
const COLLAPSED_LINES = 3;
const COLLAPSE_AFTER = 4;

/** Thẻ đề xuất: chỉ ghi khi người dùng bấm "Xác nhận" (D24). */
export function ProposalCard({
  proposal,
  status,
  execute,
  onStatus,
}: {
  proposal: AssistantProposal;
  status: ProposalStatus;
  execute: ExecuteProposalAction;
  onStatus: (status: ProposalStatus, note: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneHref, setDoneHref] = useState<string | null>(null);
  // Một khóa cho mỗi thẻ: bấm lại sau lỗi mạng không ghi trùng.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const collapsible = proposal.details.length > COLLAPSE_AFTER;
  const lines =
    collapsible && !expanded ? proposal.details.slice(0, COLLAPSED_LINES) : proposal.details;
  const hiddenCount = proposal.details.length - COLLAPSED_LINES;

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await execute({ kind: proposal.kind, input: proposal.input, idempotencyKey });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setDoneHref(result.data.href);
      onStatus("done", result.data.message);
    } catch {
      setError("Chưa thực hiện được. Thử lại nhé.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background p-3"
      aria-label={`Đề xuất: ${isoDatesToVi(proposal.title, CURRENT_YEAR)}`}
    >
      <p className="font-medium break-words">{isoDatesToVi(proposal.title, CURRENT_YEAR)}</p>
      {proposal.details.length > 0 ? (
        <ul
          id={listId}
          className="num flex flex-col gap-0.5 text-sm break-words text-muted-foreground"
        >
          {lines.map((line, i) => (
            <li key={i}>{isoDatesToVi(line, CURRENT_YEAR)}</li>
          ))}
        </ul>
      ) : null}
      {collapsible ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="-ml-2 self-start"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
          {expanded ? "Thu gọn" : `Xem thêm ${hiddenCount} dòng`}
        </Button>
      ) : null}
      {status === "pending" ? (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button size="sm" onClick={confirm} disabled={busy}>
            <Check aria-hidden="true" />
            {busy ? "Đang thực hiện…" : "Xác nhận"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onStatus("dismissed", "Đã bỏ qua")}
            disabled={busy}
          >
            <X aria-hidden="true" />
            Bỏ qua
          </Button>
        </div>
      ) : (
        <p className="text-sm font-medium">
          {status === "done" ? "✓ Đã thực hiện" : "Đã bỏ qua"}
          {status === "done" && doneHref ? (
            <>
              {" · "}
              <Link href={doneHref} className="underline underline-offset-2">
                Xem
              </Link>
            </>
          ) : null}
        </p>
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
