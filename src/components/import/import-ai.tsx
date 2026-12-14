"use client";

import { useState } from "react";
import { Loader2, Sparkles, Wand2 } from "lucide-react";
import type { CategoryRef, Result } from "@/contracts";
import type {
  SuggestImportCategoriesInput,
  SuggestImportCategoriesResult,
} from "@/contracts/assistant";
import type { CreateCategoryRuleInput, ImportRowVM } from "@/contracts/wave3";
import { Button } from "@/components/ui/button";

/**
 * UX #13: gán danh mục hàng loạt khi nhập CSV. Quy tắc và lịch sử cửa hàng đã chạy ở bước xem
 * trước (server). Nút này chỉ gửi các dòng CÒN TRỐNG cho AI một lượt (số dòng, tên trên sao kê, số
 * tiền); kết quả là "Gợi ý AI" để người dùng xem lại. Sau khi nhập, gợi ý tạo quy tắc từ các gán mới.
 */
export type SuggestCategoriesAction = (
  input: SuggestImportCategoriesInput,
) => Promise<Result<SuggestImportCategoriesResult>>;
export type CreateRuleAction = (input: CreateCategoryRuleInput) => Promise<Result<unknown>>;

const MAX_ROWS = 80;

export function ImportAiAssist({
  rows,
  suggest,
  onSuggested,
}: {
  /** Dòng sẽ nhập mà chưa có danh mục (không phải chuyển nội bộ). */
  rows: ImportRowVM[];
  suggest: SuggestCategoriesAction;
  onSuggested: (byLine: Record<number, string>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const eligible = rows.filter((r) => r.description && r.signedAmount !== null).slice(0, MAX_ROWS);
  if (eligible.length === 0 && !note) return null;

  async function run() {
    setBusy(true);
    setNote(null);
    try {
      const result = await suggest({
        rows: eligible.map((r) => ({
          line: r.line,
          description: r.description!,
          amount: r.signedAmount!,
        })),
      });
      if (!result.ok) {
        setNote(result.error.message);
        return;
      }
      const byLine = Object.fromEntries(
        result.data.suggestions.map((s) => [s.line, s.categoryId]),
      ) as Record<number, string>;
      onSuggested(byLine);
      const n = result.data.suggestions.length;
      setNote(
        n === 0
          ? "AI chưa chắc dòng nào; hãy chọn danh mục tay."
          : `AI đã gợi ý ${n}/${eligible.length} dòng (nhãn "Gợi ý AI"). Xem lại trước khi tiếp tục.`,
      );
    } catch {
      setNote("Chưa gọi được AI. Thử lại nhé.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {note ??
          `${eligible.length} dòng chưa có danh mục sau quy tắc và lịch sử cửa hàng. Chỉ tên trên sao kê và số tiền được gửi cho AI.`}
      </p>
      {eligible.length > 0 ? (
        <Button type="button" variant="outline" onClick={run} disabled={busy}>
          {busy ? (
            <Loader2 aria-hidden="true" className="animate-spin" />
          ) : (
            <Sparkles aria-hidden="true" />
          )}
          {busy ? "Đang gợi ý…" : `Gợi ý danh mục bằng AI (${eligible.length} dòng)`}
        </Button>
      ) : null}
    </div>
  );
}

const norm = (v: string) => v.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

export interface RuleCandidate {
  description: string;
  categoryId: string;
}

/** Gom các gán mới (AI hoặc người dùng chọn, không theo quy tắc) theo tên trên sao kê. */
export function ruleCandidates(
  rows: { description: string | null; categoryId: string | null; fromRule: boolean }[],
  limit = 8,
): RuleCandidate[] {
  const seen = new Map<string, RuleCandidate>();
  for (const r of rows) {
    if (r.fromRule || !r.categoryId || !r.description) continue;
    const key = norm(r.description);
    if (key.length < 3 || seen.has(key)) continue;
    seen.set(key, { description: r.description.trim(), categoryId: r.categoryId });
  }
  return [...seen.values()].slice(0, limit);
}

export function RuleSuggestions({
  candidates,
  categories,
  createRule,
}: {
  candidates: RuleCandidate[];
  categories: CategoryRef[];
  createRule: CreateRuleAction;
}) {
  const [state, setState] = useState<Record<string, "busy" | "done" | string>>({});
  if (candidates.length === 0) return null;
  const nameOf = (id: string) => categories.find((c) => c.id === id)?.name ?? id;

  async function create(c: RuleCandidate) {
    setState((s) => ({ ...s, [c.description]: "busy" }));
    try {
      const result = await createRule({
        name: `${c.description.slice(0, 30)} → ${nameOf(c.categoryId)}`.slice(0, 60),
        matchType: "contains",
        pattern: c.description.slice(0, 200),
        categoryId: c.categoryId,
        kind: "category",
        enabled: true,
      });
      setState((s) => ({ ...s, [c.description]: result.ok ? "done" : result.error.message }));
    } catch {
      setState((s) => ({ ...s, [c.description]: "Chưa tạo được. Thử lại nhé." }));
    }
  }

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
      <h2 className="flex items-center gap-2 font-semibold">
        <Wand2 aria-hidden="true" className="size-4" />
        Tạo quy tắc từ các gán mới?
      </h2>
      <p className="text-sm text-muted-foreground">
        Lần nhập sau, dòng cùng tên sẽ tự có danh mục mà không cần AI.
      </p>
      <ul className="flex flex-col gap-2">
        {candidates.map((c) => {
          const st = state[c.description];
          return (
            <li key={c.description} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 text-sm break-words">
                “{c.description}” → <strong>{nameOf(c.categoryId)}</strong>
              </span>
              {st === "done" ? (
                <span className="text-sm font-medium">✓ Đã tạo quy tắc</span>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={st === "busy"}
                  onClick={() => create(c)}
                >
                  Tạo quy tắc
                </Button>
              )}
              {st && st !== "done" && st !== "busy" ? (
                <p role="alert" className="w-full text-sm text-destructive">
                  {st}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
