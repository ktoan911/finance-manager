"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useId, useState } from "react";
import { Filter, X } from "lucide-react";
import {
  resolveTimeFilter,
  transactionQueryToSearchParams,
  type AccountRef,
  type CategoryRef,
  type TransactionListQueryData,
  type TransactionType,
} from "@/contracts";
import { addDays, isLocalDate, type LocalDate, type PeriodKind } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { DateInput } from "@/components/forms/date-input";
import { Field, NativeSelect } from "@/components/forms/field";
import { BACK_PARAM } from "@/lib/ui/drilldown";
import { ACCOUNT_TYPE_UI, TRANSACTION_TYPE_ORDER, TRANSACTION_TYPE_UI } from "@/lib/ui/labels";
import { fmtRange } from "@/lib/ui/format";

interface Draft {
  from: string;
  to: string;
  accountId: string;
  categoryId: string;
  type: string;
}

function draftFrom(query: TransactionListQueryData, payDay: number): Draft {
  const range = query.time ? resolveTimeFilter(query.time, { payDay }) : null;
  return {
    from: query.time?.kind === "custom" && range ? range.start : "",
    to: query.time?.kind === "custom" && range ? addDays(range.endExclusive, -1) : "",
    accountId: query.accountId ?? "",
    categoryId: query.categoryId ?? "",
    type: query.type ?? "",
  };
}

function FilterFields({
  draft,
  setDraft,
  accounts,
  categories,
  error,
}: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  accounts: AccountRef[];
  categories: CategoryRef[];
  error?: { from?: string; to?: string };
}) {
  return (
    <>
      <Field label="Từ ngày" error={error?.from}>
        {(p) => (
          <DateInput
            {...p}
            className="num"
            value={draft.from}
            onValueChange={(v) => setDraft({ ...draft, from: v })}
          />
        )}
      </Field>
      <Field label="Đến ngày" error={error?.to}>
        {(p) => (
          <DateInput
            {...p}
            className="num"
            value={draft.to}
            onValueChange={(v) => setDraft({ ...draft, to: v })}
          />
        )}
      </Field>
      <Field label="Tài khoản">
        {(p) => (
          <NativeSelect
            {...p}
            value={draft.accountId}
            onChange={(e) => setDraft({ ...draft, accountId: e.target.value })}
          >
            <option value="">Tất cả tài khoản</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {ACCOUNT_TYPE_UI[a.type].label}
                {a.archived ? " (đã lưu trữ)" : ""}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>
      <Field label="Danh mục">
        {(p) => (
          <NativeSelect
            {...p}
            value={draft.categoryId}
            onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}
          >
            <option value="">Tất cả danh mục</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.archived ? " (đã lưu trữ)" : ""}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>
      <Field label="Loại giao dịch">
        {(p) => (
          <NativeSelect
            {...p}
            value={draft.type}
            onChange={(e) => setDraft({ ...draft, type: e.target.value })}
          >
            <option value="">Tất cả giao dịch</option>
            {TRANSACTION_TYPE_ORDER.filter((t) => t !== "refund").map((t) => (
              <option key={t} value={t}>
                {TRANSACTION_TYPE_UI[t].label}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>
    </>
  );
}

/**
 * Bộ lọc Giao dịch: một hàng trên desktop, bảng trượt dưới trên mobile. "Áp dụng" ghi lên URL
 * (giữ `back`), hiện số bộ lọc đang bật và nhãn có thể gỡ.
 */
export function TransactionFilters({
  query,
  payDay,
  today,
  accounts,
  categories,
  defaultKind,
}: {
  query: TransactionListQueryData;
  payDay: number;
  today: LocalDate;
  defaultKind: PeriodKind;
  accounts: AccountRef[];
  categories: CategoryRef[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(query, payDay));
  const [error, setError] = useState<{ from?: string; to?: string }>();
  const [sheetOpen, setSheetOpen] = useState(false);
  const formId = useId();

  const push = (next: Partial<TransactionListQueryData> & { clearCustom?: boolean }) => {
    const params = new URLSearchParams();
    const back = searchParams.get(BACK_PARAM);
    const merged = { ...query, ...next, page: 1 };
    transactionQueryToSearchParams(merged, params);
    if (back) params.set(BACK_PARAM, back);
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const apply = (e?: React.FormEvent) => {
    e?.preventDefault();
    // CP-2: lỗi gắn đúng ô; kiểm ngày có thật (không chỉ dạng YYYY-MM-DD) trước khi tính.
    const errs: { from?: string; to?: string } = {};
    if (draft.from && !isLocalDate(draft.from))
      errs.from = "Nhập ngày bắt đầu hợp lệ, ví dụ 13/12/2026.";
    if (draft.to && !isLocalDate(draft.to))
      errs.to = "Nhập ngày kết thúc hợp lệ, ví dụ 13/12/2026.";
    if (!errs.from && !errs.to) {
      if (draft.to && !draft.from) errs.from = "Nhập ngày bắt đầu.";
      if (draft.from && !draft.to) errs.to = "Nhập ngày kết thúc.";
      if (draft.from && draft.to && draft.to < draft.from)
        errs.to = "Chọn ngày kết thúc từ ngày bắt đầu trở đi.";
    }
    if (errs.from || errs.to) {
      setError(errs);
      return;
    }
    setError(undefined);
    const time =
      draft.from && draft.to
        ? {
            kind: "custom" as const,
            start: draft.from as LocalDate,
            endExclusive: addDays(draft.to as LocalDate, 1),
          }
        : query.time;
    push({
      time,
      accountId: draft.accountId || undefined,
      categoryId: draft.categoryId || undefined,
      type: (draft.type || undefined) as TransactionType | undefined,
    });
    setSheetOpen(false);
  };

  const clear = () => {
    const params = new URLSearchParams();
    const back = searchParams.get(BACK_PARAM);
    if (query.time && query.time.kind !== "custom")
      transactionQueryToSearchParams({ time: query.time }, params);
    if (back) params.set(BACK_PARAM, back);
    setDraft({ from: "", to: "", accountId: "", categoryId: "", type: "" });
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const chips: { label: string; remove: () => void }[] = [];
  const account = accounts.find((a) => a.id === query.accountId);
  const category = categories.find((c) => c.id === query.categoryId);
  if (query.time?.kind === "custom") {
    chips.push({
      label: fmtRange(query.time, today),
      remove: () => push({ time: { kind: defaultKind, anchor: today } }),
    });
  }
  if (query.accountId)
    chips.push({
      label: account?.name ?? "Tài khoản",
      remove: () => push({ accountId: undefined }),
    });
  if (query.categoryId)
    chips.push({
      label: category?.name ?? "Danh mục",
      remove: () => push({ categoryId: undefined }),
    });
  if (query.type)
    chips.push({
      label: TRANSACTION_TYPE_UI[query.type].label,
      remove: () => push({ type: undefined }),
    });
  const count = chips.length;

  return (
    <div className="flex flex-col gap-3">
      {/* Desktop */}
      <form
        onSubmit={apply}
        className="hidden flex-wrap items-end gap-3 lg:flex"
        aria-label="Bộ lọc"
      >
        <div className="grid flex-1 grid-cols-5 gap-3">
          <FilterFields
            draft={draft}
            setDraft={setDraft}
            accounts={accounts}
            categories={categories}
            error={error}
          />
        </div>
        <div className="flex gap-2">
          <Button type="submit">Áp dụng</Button>
          {count > 0 ? (
            <Button type="button" variant="outline" onClick={clear}>
              Xóa bộ lọc
            </Button>
          ) : null}
        </div>
      </form>

      {/* Mobile */}
      <div className="flex flex-wrap items-center gap-2 lg:hidden">
        <Button
          type="button"
          variant="outline"
          onClick={() => setSheetOpen(true)}
          aria-haspopup="dialog"
        >
          <Filter aria-hidden="true" />
          {count > 0 ? `Bộ lọc (${count})` : "Bộ lọc"}
        </Button>
        {count > 0 ? (
          <Button type="button" variant="ghost" onClick={clear}>
            Xóa bộ lọc
          </Button>
        ) : null}
      </div>
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent
          side="bottom"
          className="max-h-[90dvh] overflow-y-auto rounded-t-2xl pb-[calc(1rem+env(safe-area-inset-bottom))]"
        >
          <SheetHeader>
            <SheetTitle className="type-block font-[650]">Bộ lọc</SheetTitle>
            <SheetDescription className="sr-only">
              Lọc giao dịch theo ngày, tài khoản, danh mục và loại.
            </SheetDescription>
          </SheetHeader>
          <form id={formId} onSubmit={apply} className="grid grid-cols-2 gap-3 px-4">
            <FilterFields
              draft={draft}
              setDraft={setDraft}
              accounts={accounts}
              categories={categories}
              error={error}
            />
            <Button type="submit" className="col-span-2">
              Áp dụng
            </Button>
          </form>
        </SheetContent>
      </Sheet>

      {count > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label="Bộ lọc đang bật">
          {chips.map((c) => (
            <li key={c.label}>
              <button
                type="button"
                onClick={c.remove}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-input bg-card px-3 text-sm font-medium hover:bg-muted"
                aria-label={`Gỡ bộ lọc ${c.label}`}
              >
                <span className="num">{c.label}</span>
                <X aria-hidden="true" className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
