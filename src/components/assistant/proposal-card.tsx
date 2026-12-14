"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, X } from "lucide-react";
import type { Result } from "@/contracts";
import type {
  AssistantProposal,
  ExecuteProposalInput,
  ExecuteProposalResult,
} from "@/contracts/assistant";
import { Button } from "@/components/ui/button";

export type ExecuteProposalAction = (
  input: ExecuteProposalInput,
) => Promise<Result<ExecuteProposalResult>>;

export type ProposalStatus = "pending" | "done" | "dismissed";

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
      className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3"
      aria-label={`Đề xuất: ${proposal.title}`}
    >
      <p className="font-medium">{proposal.title}</p>
      {proposal.details.length > 0 ? (
        <ul className="flex flex-col gap-0.5 text-sm text-muted-foreground">
          {proposal.details.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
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
