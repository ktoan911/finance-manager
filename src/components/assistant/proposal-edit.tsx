"use client";

import { useId, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { AssistantProposal, ProposalEditOptions } from "@/contracts/assistant";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMoney } from "@/components/providers/currency-provider";

/**
 * UX #15: sửa thẻ đề xuất giao dịch trước khi xác nhận: ngày, tài khoản, cửa hàng, danh mục và số
 * tiền từng dòng (tổng = số tiền giao dịch). Chỉ sửa `input` trên trình duyệt; khi xác nhận, action
 * đích vẫn kiểm lại bằng Zod (D24).
 */
interface SplitRow {
  id?: string;
  categoryId: string;
  amount: string;
  note?: string | null;
}

const SELECT =
  "h-11 w-full min-w-0 rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function rowsFrom(input: Record<string, unknown>): SplitRow[] {
  const splits = Array.isArray(input.splits) ? (input.splits as Record<string, unknown>[]) : [];
  return splits.map((s) => ({
    ...(typeof s.id === "string" ? { id: s.id } : {}),
    categoryId: String(s.categoryId ?? ""),
    amount: typeof s.amount === "number" ? String(s.amount) : "",
    note: typeof s.note === "string" ? s.note : null,
  }));
}

const TYPE_LABEL: Record<string, string> = { income: "thu", expense: "chi", refund: "hoàn tiền" };

export function TransactionProposalEditor({
  proposal,
  options,
  onSave,
  onCancel,
}: {
  proposal: AssistantProposal;
  options: ProposalEditOptions;
  onSave: (next: AssistantProposal) => void;
  onCancel: () => void;
}) {
  const money = useMoney();
  const baseId = useId();
  const input = proposal.input;
  const [date, setDate] = useState(String(input.date ?? ""));
  const [accountId, setAccountId] = useState(String(input.accountId ?? ""));
  const [merchant, setMerchant] = useState(
    typeof input.merchant === "string" ? input.merchant : "",
  );
  const [rows, setRows] = useState<SplitRow[]>(() => rowsFrom(input));
  const [error, setError] = useState<string | null>(null);

  const amounts = rows.map((r) => money.read(r.amount));
  const total = amounts.reduce<number>((n, a) => n + (a ?? 0), 0);
  const nameOf = (list: { id: string; name: string }[], id: string) =>
    list.find((x) => x.id === id)?.name ?? id;

  function update(i: number, patch: Partial<SplitRow>) {
    setRows((current) => current.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  function save() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError("Chọn ngày hợp lệ.");
    if (!options.accounts.some((a) => a.id === accountId)) return setError("Chọn tài khoản.");
    if (rows.length === 0) return setError("Cần ít nhất một dòng danh mục.");
    if (rows.some((r, i) => !r.categoryId || amounts[i] === null || (amounts[i] ?? 0) <= 0))
      return setError("Mỗi dòng cần danh mục và số tiền lớn hơn 0.");
    const splits = rows.map((r, i) => ({
      ...(r.id ? { id: r.id } : {}),
      categoryId: r.categoryId,
      amount: amounts[i]!,
      ...(r.note ? { note: r.note } : {}),
    }));
    const nextInput = {
      ...input,
      date,
      accountId,
      amount: total,
      splits,
      merchant: merchant.trim() || null,
    };
    const lines = splits.map(
      (s) =>
        `• ${nameOf(options.categories, s.categoryId)}: ${money.format(s.amount)}${s.note ? ` (${s.note})` : ""}`,
    );
    const account = nameOf(options.accounts, accountId);
    const isCreate = proposal.kind === "createTransaction";
    const type = TYPE_LABEL[String(input.type)] ?? "chi";
    onSave({
      ...proposal,
      input: nextInput,
      title: isCreate
        ? `Thêm ${type} ${money.format(total)}${merchant.trim() ? ` · ${merchant.trim()}` : ""}`
        : proposal.title,
      details: isCreate
        ? [`Ngày ${date} · ${account}`, ...lines]
        : [`Thành: ngày ${date} · ${account} · ${money.format(total)}`, ...lines],
    });
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-3"
      aria-label="Sửa đề xuất"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm" htmlFor={`${baseId}-date`}>
          Ngày
          <Input
            id={`${baseId}-date`}
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm" htmlFor={`${baseId}-account`}>
          Tài khoản
          <select
            id={`${baseId}-account`}
            className={SELECT}
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
          >
            {options.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm" htmlFor={`${baseId}-merchant`}>
        Cửa hàng / người trả
        <Input
          id={`${baseId}-merchant`}
          value={merchant}
          maxLength={100}
          onChange={(e) => setMerchant(e.target.value)}
        />
      </label>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm">Danh mục và số tiền</legend>
        {rows.map((r, i) => (
          <div key={i} className="flex items-end gap-2">
            <label
              className="flex min-w-0 flex-1 flex-col gap-1 text-xs"
              htmlFor={`${baseId}-c${i}`}
            >
              <span className="sr-only">Danh mục dòng {i + 1}</span>
              <select
                id={`${baseId}-c${i}`}
                className={SELECT}
                value={r.categoryId}
                onChange={(e) => update(i, { categoryId: e.target.value })}
              >
                {r.categoryId && !options.categories.some((c) => c.id === r.categoryId) ? (
                  <option value={r.categoryId}>{r.categoryId}</option>
                ) : null}
                {options.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex w-32 flex-col gap-1 text-xs" htmlFor={`${baseId}-a${i}`}>
              <span className="sr-only">Số tiền dòng {i + 1}</span>
              <Input
                id={`${baseId}-a${i}`}
                inputMode="numeric"
                className="num text-right"
                value={r.amount}
                placeholder={money.placeholder}
                onChange={(e) => update(i, { amount: e.target.value })}
              />
            </label>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={`Bỏ dòng ${i + 1}`}
              disabled={rows.length <= 1}
              onClick={() => setRows((current) => current.filter((_, j) => j !== i))}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        ))}
        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="-ml-2"
            onClick={() =>
              setRows((current) => [
                ...current,
                { categoryId: options.categories[0]?.id ?? "", amount: "" },
              ])
            }
          >
            <Plus aria-hidden="true" />
            Thêm dòng
          </Button>
          <p className="num text-sm font-medium">Tổng {money.format(total)}</p>
        </div>
      </fieldset>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm">
          Lưu thay đổi
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          Hủy
        </Button>
      </div>
    </form>
  );
}
