"use client";

import { useMoney } from "@/components/providers/currency-provider";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAiPrefill } from "@/hooks/use-ai-prefill";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import type {
  AccountRef,
  CreateTransactionInput,
  Result,
  TransactionResult,
  TransactionRowVM,
} from "@/contracts";
import type {
  CostShareKind,
  CostShareVM,
  LinkRefundInput,
  LinkReimbursementInput,
  PersonRef,
  RefundStatusVM,
  UnlinkReimbursementInput,
  UpsertCostShareInput,
} from "@/contracts/wave3";
import type { LocalDate } from "@/domain/dates";
import { splitEvenly, yen } from "@/domain/money";
import { KpiCard } from "@/components/common/kpi-card";
import { Money } from "@/components/common/money";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { TextLink } from "@/components/common/text-link";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActionForm, type SubmitMoney } from "@/hooks/use-action-form";
import { fmtDate, fmtDateFull } from "@/lib/ui/format";
import { personStatus } from "./sharing-labels";

export interface TransactionSharingActions {
  upsertCostShare: (input: UpsertCostShareInput) => Promise<Result<CostShareVM>>;
  linkReimbursement: (input: LinkReimbursementInput) => Promise<Result<unknown>>;
  unlinkReimbursement: (input: UnlinkReimbursementInput) => Promise<Result<unknown>>;
  linkRefund: (input: LinkRefundInput) => Promise<Result<RefundStatusVM>>;
  createTransaction: (input: CreateTransactionInput) => Promise<Result<TransactionResult>>;
}

const AI_SHARE_FORMS = ["share"] as const;

type Dialog = null | "split" | "paid_for_others" | "refund" | "reimburse";

const describe = (t: TransactionRowVM) => t.merchant ?? t.note ?? "Giao dịch";

/** Chi tiết một khoản chi: hoàn tiền, chi hộ, chia tiền và khoản nhận lại (wave3-spec §4). */
export function TransactionSharing({
  tx,
  share,
  refund,
  people,
  incomes,
  accounts,
  today,
  actions,
}: {
  tx: TransactionRowVM;
  share: CostShareVM | null;
  refund: RefundStatusVM;
  people: PersonRef[];
  incomes: TransactionRowVM[];
  accounts: AccountRef[];
  today: LocalDate;
  actions: TransactionSharingActions;
}) {
  const money = useMoney();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [formKey, setFormKey] = useState(0);
  const isExpense = tx.type === "expense";
  const open = (d: Dialog) => {
    setFormKey((k) => k + 1);
    setDialog(d);
  };
  // UX #14: `/nguoi?giao-dich=<id>&ai=1&form=share&kind=split|paid_for_others` → mở đúng hộp thoại.
  useAiPrefill(AI_SHARE_FORMS, (p) => {
    if (isExpense) open(p.kind === "paid_for_others" ? "paid_for_others" : "split");
  });
  // UI3-6: tách số còn cần nhận (dương) khỏi số cần trả lại (người đã trả dư sau hoàn tiền).
  const outstanding = share?.participants.reduce((s, p) => s + Math.max(0, p.outstanding), 0) ?? 0;
  const payBack = share?.participants.reduce((s, p) => s + Math.max(0, -p.outstanding), 0) ?? 0;

  return (
    <div className="flex flex-col gap-5" data-testid="transaction-sharing">
      <p className="num text-sm text-muted-foreground">
        {fmtDate(tx.date, today)} · {money.format(tx.amount)} · {tx.account.name}
      </p>
      {!isExpense ? (
        <Notice>
          {tx.type === "refund" && refund.unlinked
            ? "Chưa liên kết giao dịch gốc. Mở khoản chi gốc rồi chọn Ghi hoàn tiền để liên kết."
            : "Chi hộ và chia tiền chỉ áp dụng cho khoản chi."}
        </Notice>
      ) : (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Thao tác với khoản chi">
          <Button type="button" variant="outline" onClick={() => open("refund")}>
            Ghi hoàn tiền
          </Button>
          <Button type="button" variant="outline" onClick={() => open("paid_for_others")}>
            Chi hộ
          </Button>
          <Button type="button" variant="outline" onClick={() => open("split")}>
            Chia tiền
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!share}
            onClick={() => open("reimburse")}
          >
            Liên kết khoản nhận lại
          </Button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:gap-4">
        <KpiCard
          label="Biến động trong ví"
          value={<Money value={tx.signedAmount} tone="flow" />}
          caption="Tiền rời ví theo ngày giao dịch."
        />
        <KpiCard
          testId="my-net-cost"
          label="Phần tôi thực sự chịu"
          value={money.format(share ? share.myNetCost : isExpense ? tx.amount : 0)}
          caption={
            share
              ? `Phần của bạn ${money.format(share.myShare)}${share.myRefunded ? `, đã hoàn ${money.format(share.myRefunded)}` : ""}.`
              : "Chưa chia tiền: bạn chịu toàn bộ."
          }
        />
      </div>

      {share ? (
        <section aria-labelledby="participants-heading" className="flex flex-col gap-2">
          <h2 id="participants-heading" className="text-block font-[650] lg:text-block-lg">
            {share.kind === "split" ? "Chia tiền" : "Chi hộ"} · {share.category.name}
          </h2>
          <div
            className="overflow-x-auto rounded-xl border border-border bg-card"
            tabIndex={0}
            role="region"
            aria-label="Bảng phần của từng người"
          >
            <table className="w-full text-sm" data-testid="participants-table">
              <caption className="sr-only">Phần của từng người</caption>
              <thead className="bg-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Người
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    Phải trả sau hoàn
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    Đã nhận
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    Còn cần nhận
                  </th>
                </tr>
              </thead>
              <tbody>
                {share.participants.map((p) => (
                  <tr key={p.id} className="border-t border-border">
                    <th scope="row" className="px-4 py-2 text-left font-medium">
                      {p.person.name}
                      <span className="block text-caption font-medium text-muted-foreground">
                        {personStatus(
                          p.amount,
                          p.received,
                          p.outstanding,
                          p.person.name,
                          money.currency,
                        )}
                      </span>
                    </th>
                    <td className="num px-4 py-2 text-right">
                      {money.format(p.received + p.outstanding)}
                      {p.received + p.outstanding !== p.amount ? (
                        <span className="block text-caption font-medium text-muted-foreground">
                          Gốc {money.format(p.amount)}, hoàn{" "}
                          {money.format(p.amount - p.received - p.outstanding)}
                        </span>
                      ) : null}
                    </td>
                    <td className="num px-4 py-2 text-right">{money.format(p.received)}</td>
                    <td className="num px-4 py-2 text-right font-semibold">
                      {p.outstanding < 0 ? (
                        <>
                          {money.format(0)}
                          <span className="block text-caption font-medium text-warning">
                            Cần trả lại {money.format(-p.outstanding)}
                          </span>
                        </>
                      ) : (
                        money.format(p.outstanding)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-caption font-medium text-muted-foreground">
            Khoản nhận lại làm giảm số đang chờ nhận của người đó. Còn cần nhận tổng{" "}
            {money.format(outstanding)}
            {payBack > 0 ? (
              <>
                {" "}
                · Cần trả lại {money.format(payBack)} · Chênh lệch thu trừ trả{" "}
                {money.format(outstanding - payBack)}
              </>
            ) : null}
            .
          </p>
        </section>
      ) : null}

      {isExpense ? (
        <section aria-labelledby="refund-heading" className="flex flex-col gap-2">
          <h2 id="refund-heading" className="text-block font-[650] lg:text-block-lg">
            Hoàn tiền
          </h2>
          <ul
            className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card text-sm"
            data-testid="refund-lines"
          >
            {refund.lines.map((l, i) => (
              <li key={l.splitId ?? i} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                <span className="font-medium">{l.category?.name ?? "Dòng chi"}</span>
                <span className="num text-muted-foreground">
                  Gốc {money.format(l.original)} · Đã hoàn {money.format(l.refunded)} · Còn có thể
                  hoàn {money.format(l.refundable)}
                </span>
              </li>
            ))}
          </ul>
          {refund.refunds.length ? (
            <ul className="flex flex-col gap-1 text-sm">
              {refund.refunds.map((r) => (
                <li key={r.refundTransactionId} className="num">
                  Khoản liên quan · Hoàn tiền {fmtDateFull(r.date)} · {money.format(r.amount)}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <TextLink href="/nguoi" className="self-start">
        Xem số còn cần nhận theo người
      </TextLink>

      <ResponsiveDialog
        open={dialog === "split" || dialog === "paid_for_others"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog === "split" ? "Chia tiền" : "Chi hộ"}
        description={`Giao dịch gốc · ${fmtDate(tx.date, today)} · ${money.format(tx.amount)}`}
        testId="cost-share-dialog"
      >
        {dialog === "split" || dialog === "paid_for_others" ? (
          <CostShareForm
            key={formKey}
            kind={dialog}
            tx={tx}
            share={share}
            people={people}
            actions={actions}
            onDone={() => setDialog(null)}
          />
        ) : null}
      </ResponsiveDialog>

      <ResponsiveDialog
        open={dialog === "refund"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Ghi hoàn tiền"
        description={`Giao dịch gốc · ${describe(tx)} · ${money.format(tx.amount)}`}
        testId="refund-dialog"
      >
        {dialog === "refund" ? (
          <RefundForm
            key={formKey}
            tx={tx}
            refund={refund}
            accounts={accounts}
            today={today}
            actions={actions}
            onDone={() => setDialog(null)}
          />
        ) : null}
      </ResponsiveDialog>

      <ResponsiveDialog
        open={dialog === "reimburse"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Liên kết khoản nhận lại"
        description="Chọn giao dịch thu có sẵn và số tiền trả cho từng người."
        testId="reimburse-dialog"
      >
        {dialog === "reimburse" && share ? (
          <ReimburseForm
            key={formKey}
            share={share}
            incomes={incomes}
            today={today}
            actions={actions}
            onDone={() => setDialog(null)}
          />
        ) : null}
      </ResponsiveDialog>
    </div>
  );
}

interface ParticipantDraft {
  key: number;
  personId: string;
  newName: string;
  amount: string;
}

function CostShareForm({
  kind,
  tx,
  share,
  people,
  actions,
  onDone,
}: {
  kind: CostShareKind;
  tx: TransactionRowVM;
  share: CostShareVM | null;
  people: PersonRef[];
  actions: TransactionSharingActions;
  onDone: () => void;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const [splitId, setSplitId] = useState(share?.splitId ?? tx.splits[0]?.id ?? "");
  const lineTotal = tx.splits.find((s) => s.id === splitId)?.amount ?? tx.amount;
  const [mode, setMode] = useState<"equal" | "amount">(kind === "split" ? "equal" : "amount");
  const [myShare, setMyShare] = useState(
    share ? String(share.myShare) : kind === "paid_for_others" ? "0" : "",
  );
  const [parts, setParts] = useState<ParticipantDraft[]>(
    share
      ? share.participants.map((p, i) => ({
          key: i,
          personId: p.person.id,
          newName: "",
          amount: String(p.amount),
        }))
      : [{ key: 0, personId: "", newName: "", amount: "" }],
  );
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = people.filter((p) => !p.archived);
  const nameOf = (p: ParticipantDraft, i: number) =>
    active.find((x) => x.id === p.personId)?.name ?? (p.newName.trim() || `Người ${i + 1}`);

  // Chia đều: phần dư dồn vào người cuối theo thứ tự đang xem (D3), sửa tay bằng "Theo số tiền".
  const equal = (() => {
    const n = parts.length + (kind === "split" ? 1 : 0);
    if (n === 0) return null;
    const amounts = splitEvenly(yen(lineTotal), n);
    const mine = kind === "split" ? amounts[0]! : 0;
    const others = kind === "split" ? amounts.slice(1) : amounts;
    const base = Math.floor(lineTotal / n);
    return { mine, others, remainder: amounts[amounts.length - 1]! - base };
  })();
  const amountOf = (i: number) =>
    mode === "equal" && equal ? equal.others[i]! : (money.read(parts[i]!.amount) ?? 0);
  const mine = mode === "equal" && equal ? equal.mine : (money.read(myShare) ?? 0);
  const allocated = mine + parts.reduce((s, _, i) => s + amountOf(i), 0);
  const remaining = lineTotal - allocated;
  const othersTotal = allocated - mine;

  const validate = (): string | null => {
    if (parts.some((p) => !p.personId && !p.newName.trim())) return "Chọn người hoặc nhập tên mới.";
    const ids = parts.map((p) => p.personId).filter(Boolean);
    if (new Set(ids).size !== ids.length) return "Mỗi người một dòng.";
    if (parts.some((_, i) => amountOf(i) <= 0))
      return `Nhập số nguyên ${money.unitWord} lớn hơn 0 cho từng người.`;
    if (kind === "split" && mine <= 0) return "Chia tiền cần có phần của bạn.";
    if (remaining !== 0) return `Tổng các phần phải bằng ${money.format(lineTotal)}.`;
    return null;
  };

  const save = async () => {
    const r = await form.run((_key, submitMoney) =>
      submitMoney(actions.upsertCostShare, {
        splitId,
        kind,
        myShare: mine,
        participants: parts.map((p, i) =>
          p.personId
            ? { personId: p.personId, amount: amountOf(i) }
            : { newPersonName: p.newName.trim(), amount: amountOf(i) },
        ),
        ...(share ? { expectedUpdatedAt: share.updatedAt } : {}),
      }),
    );
    if (r?.ok) {
      toast.success(kind === "split" ? "Đã lưu cách chia." : "Đã lưu khoản chi hộ.");
      onDone();
      router.refresh();
    }
  };

  if (previewing) {
    return (
      <div className="flex flex-col gap-3" data-testid="cost-share-preview">
        <p className="font-semibold">
          Lưu cách chia {money.format(lineTotal)}? Phần bạn chịu là {money.format(mine)}, còn chờ
          nhận {money.format(othersTotal)}.
        </p>
        <ul className="flex flex-col gap-1 text-sm">
          {parts.map((p, i) => (
            <li key={p.key} className="num flex justify-between">
              <span>{nameOf(p, i)}</span>
              <span>{money.format(amountOf(i))}</span>
            </li>
          ))}
        </ul>
        {share && share.participants.some((p) => p.received > 0) ? (
          <Notice tone="warning">
            Đã có khoản nhận lại: liên kết hiện có được giữ nếu vẫn hợp lệ.
          </Notice>
        ) : null}
        <FormError message={form.formError ? `Chưa lưu được thay đổi. ${form.formError}` : null} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setPreviewing(false)}>
            Quay lại
          </Button>
          <Button type="button" disabled={form.pending} onClick={save}>
            {form.pending ? "Đang lưu…" : "Xác nhận"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {tx.splits.length > 1 ? (
        <Field label="Dòng gốc">
          {(p) => (
            <NativeSelect {...p} value={splitId} onChange={(e) => setSplitId(e.target.value)}>
              {tx.splits.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.category.name} · {money.format(s.amount)}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      ) : null}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Cách chia</legend>
        <div className="flex gap-2">
          {(["equal", "amount"] as const).map((m) => (
            <Button
              key={m}
              type="button"
              variant={mode === m ? "default" : "outline"}
              aria-pressed={mode === m}
              onClick={() => {
                if (m === "amount" && mode === "equal" && equal) {
                  setMyShare(String(equal.mine));
                  setParts(parts.map((p, i) => ({ ...p, amount: String(equal.others[i] ?? 0) })));
                }
                setMode(m);
              }}
            >
              {m === "equal" ? "Bằng nhau" : "Theo số tiền"}
            </Button>
          ))}
        </div>
      </fieldset>
      <Field label={kind === "split" ? "Phần tôi" : "Phần tôi (nếu có)"}>
        {(p) =>
          mode === "equal" ? (
            <Input {...p} readOnly value={money.format(mine)} className="num" />
          ) : (
            <MoneyInput {...p} value={myShare} onValueChange={setMyShare} />
          )
        }
      </Field>
      <ul className="flex flex-col gap-3">
        {parts.map((p, i) => (
          <li key={p.key} className="grid grid-cols-[1fr_8rem_auto] items-end gap-2">
            <Field label={`Người ${i + 1}`}>
              {(fp) =>
                p.personId || active.length ? (
                  <NativeSelect
                    {...fp}
                    value={p.personId || (p.newName ? "__new" : "")}
                    onChange={(e) =>
                      setParts(
                        parts.map((x) =>
                          x.key === p.key
                            ? {
                                ...x,
                                personId: e.target.value === "__new" ? "" : e.target.value,
                                newName: e.target.value === "__new" ? x.newName || " " : "",
                              }
                            : x,
                        ),
                      )
                    }
                  >
                    <option value="">Chọn người</option>
                    {active.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                    <option value="__new">Thêm người mới…</option>
                  </NativeSelect>
                ) : (
                  <Input
                    {...fp}
                    value={p.newName}
                    maxLength={40}
                    placeholder="Ví dụ: Bạn A"
                    onChange={(e) =>
                      setParts(
                        parts.map((x) => (x.key === p.key ? { ...x, newName: e.target.value } : x)),
                      )
                    }
                  />
                )
              }
            </Field>
            <Field label={`Số tiền người ${i + 1}`} labelClassName="sr-only">
              {(fp) =>
                mode === "equal" ? (
                  <Input {...fp} readOnly value={money.format(amountOf(i))} className="num" />
                ) : (
                  <MoneyInput
                    {...fp}
                    value={p.amount}
                    onValueChange={(v) =>
                      setParts(parts.map((x) => (x.key === p.key ? { ...x, amount: v } : x)))
                    }
                  />
                )
              }
            </Field>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label={`Bỏ người ${i + 1}`}
              disabled={parts.length === 1}
              onClick={() => setParts(parts.filter((x) => x.key !== p.key))}
            >
              <Trash2 aria-hidden="true" />
            </Button>
            {!p.personId && p.newName !== "" && active.length ? (
              <Field label={`Tên người mới ${i + 1}`} className="col-span-3">
                {(fp) => (
                  <Input
                    {...fp}
                    value={p.newName.trimStart()}
                    maxLength={40}
                    placeholder="Ví dụ: Bạn A"
                    onChange={(e) =>
                      setParts(
                        parts.map((x) =>
                          x.key === p.key ? { ...x, newName: e.target.value || " " } : x,
                        ),
                      )
                    }
                  />
                )}
              </Field>
            ) : null}
          </li>
        ))}
      </ul>
      <Button
        type="button"
        variant="outline"
        className="self-start"
        onClick={() =>
          setParts([...parts, { key: Date.now(), personId: "", newName: "", amount: "" }])
        }
      >
        <Plus aria-hidden="true" />
        Thêm người
      </Button>
      <p className="num text-sm" aria-live="polite" data-testid="cost-share-summary">
        Tổng tiền được chia {money.format(lineTotal)} · Đã chia {money.format(allocated)} ·{" "}
        {remaining === 0 ? "Đã chia đủ" : `Còn phải chia ${money.format(remaining)}`}
        {mode === "equal" && equal && equal.remainder > 0 && parts.length ? (
          <span className="block text-muted-foreground">
            Phần lẻ {money.format(equal.remainder)} được cộng vào phần của{" "}
            {nameOf(parts[parts.length - 1]!, parts.length - 1)}.
          </span>
        ) : null}
      </p>
      <FormError message={error} />
      <div className="flex justify-end">
        <Button
          type="button"
          onClick={() => {
            const e = validate();
            setError(e);
            if (!e) setPreviewing(true);
          }}
        >
          Xem trước
        </Button>
      </div>
    </div>
  );
}

function RefundForm({
  tx,
  refund,
  accounts,
  today,
  actions,
  onDone,
}: {
  tx: TransactionRowVM;
  refund: RefundStatusVM;
  accounts: AccountRef[];
  today: LocalDate;
  actions: TransactionSharingActions;
  onDone: () => void;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const lines = refund.lines.filter((l) => l.refundable > 0);
  const [lineId, setLineId] = useState(lines[0]?.splitId ?? "");
  const [date, setDate] = useState<string>(today);
  const [accountId, setAccountId] = useState(tx.account.id);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const line = lines.find((l) => l.splitId === lineId) ?? lines[0];
  const value = money.read(amount) ?? 0;

  if (!line) return <Notice>Dòng này đã được hoàn đủ.</Notice>;

  const save = async () => {
    const r = await form.run(async (idempotencyKey, submitMoney) => {
      const created = await submitMoney(actions.createTransaction, {
        type: "refund",
        idempotencyKey,
        date: date as LocalDate,
        accountId,
        amount: value,
        splits: [{ categoryId: line.category?.id ?? tx.splits[0]!.category.id, amount: value }],
        merchant: tx.merchant ?? undefined,
        note: `Hoàn tiền: ${describe(tx)}`,
      });
      if (!created.ok) return created;
      return submitMoney(actions.linkRefund, {
        refundTransactionId: created.data.transaction.id,
        originalTransactionId: tx.id,
        originalSplitId: line.splitId,
        amount: value,
      });
    });
    if (r?.ok) {
      toast.success("Đã ghi khoản hoàn.");
      onDone();
      router.refresh();
    }
  };

  if (previewing) {
    return (
      <div className="flex flex-col gap-3">
        <p className="font-semibold">
          Ghi hoàn {money.format(value)} cho {describe(tx)}?
        </p>
        <p className="num text-sm">
          {fmtDateFull(date as LocalDate)} · {accounts.find((a) => a.id === accountId)?.name} ·{" "}
          {line.category?.name}
        </p>
        <FormError message={form.formError ? `Chưa lưu được thay đổi. ${form.formError}` : null} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setPreviewing(false)}>
            Quay lại
          </Button>
          <Button type="button" disabled={form.pending} onClick={save}>
            {form.pending ? "Đang lưu…" : "Xác nhận"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {lines.length > 1 ? (
        <Field label="Dòng chi được hoàn">
          {(p) => (
            <NativeSelect {...p} value={lineId} onChange={(e) => setLineId(e.target.value)}>
              {lines.map((l) => (
                <option key={l.splitId} value={l.splitId ?? ""}>
                  {l.category?.name} · còn {money.format(l.refundable)}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      ) : null}
      <p className="num text-sm text-muted-foreground">
        Đã hoàn {money.format(line.refunded)} · Còn có thể hoàn {money.format(line.refundable)} ·{" "}
        {line.category?.name}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Ngày nhận">
          {(p) => (
            <Input
              {...p}
              type="date"
              className="num"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          )}
        </Field>
        <Field label="Tài khoản nhận">
          {(p) => (
            <NativeSelect {...p} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts
                .filter((a) => !a.archived)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </NativeSelect>
          )}
        </Field>
      </div>
      <Field label={money.label("Số tiền hoàn")} error={error ?? undefined}>
        {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
      </Field>
      <div className="flex justify-end">
        <Button
          type="button"
          onClick={() => {
            const e =
              value <= 0
                ? `Nhập số nguyên ${money.unitWord} lớn hơn 0.`
                : value > line.refundable
                  ? `Dòng này còn có thể hoàn ${money.format(line.refundable)}.`
                  : !date
                    ? "Chọn ngày nhận."
                    : null;
            setError(e);
            if (!e) setPreviewing(true);
          }}
        >
          Xem trước
        </Button>
      </div>
    </div>
  );
}

function ReimburseForm({
  share,
  incomes,
  today,
  actions,
  onDone,
}: {
  share: CostShareVM;
  incomes: TransactionRowVM[];
  today: LocalDate;
  actions: TransactionSharingActions;
  onDone: () => void;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const [incomeId, setIncomeId] = useState(incomes[0]?.id ?? "");
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [unlinking, setUnlinking] = useState<string | null>(null);
  const income = incomes.find((t) => t.id === incomeId);
  const links = share.participants
    .map((p) => ({ p, amount: money.read(amounts[p.id] ?? "") ?? 0 }))
    .filter((l) => l.amount > 0);
  const total = links.reduce((s, l) => s + l.amount, 0);

  const validate = (): string | null => {
    if (!income) return "Chọn giao dịch thu có sẵn.";
    if (links.length === 0) return "Nhập số tiền cho ít nhất một người.";
    const over = links.find((l) => l.amount > l.p.outstanding);
    if (over)
      return `${over.p.person.name} còn cần hoàn lại tối đa ${money.format(over.p.outstanding)}.`;
    if (total > income.amount) return "Số liên kết vượt số tiền nhận được.";
    return null;
  };

  const run = async (
    fn: (key: string, submitMoney: SubmitMoney) => Promise<Result<unknown>>,
    message: string,
  ) => {
    const r = await form.run(fn);
    if (r?.ok) {
      toast.success(message);
      onDone();
      router.refresh();
    }
  };

  if (incomes.length === 0) {
    return (
      <Notice>
        Chưa có giao dịch thu để liên kết. Ghi khoản nhận lại bằng Thêm giao dịch (loại Thu) rồi
        quay lại đây.
      </Notice>
    );
  }

  if (previewing && income) {
    return (
      <div className="flex flex-col gap-3">
        <p className="font-semibold">Liên kết khoản nhận lại {money.format(total)}?</p>
        <ul className="flex flex-col gap-1 text-sm">
          {links.map((l) => (
            <li key={l.p.id} className="num">
              {l.p.person.name} sẽ còn cần trả {money.format(l.p.outstanding - l.amount)}.
            </li>
          ))}
        </ul>
        <FormError message={form.formError ? `Chưa lưu được thay đổi. ${form.formError}` : null} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setPreviewing(false)}>
            Quay lại
          </Button>
          <Button
            type="button"
            disabled={form.pending}
            onClick={() =>
              run(
                (_key, submitMoney) =>
                  submitMoney(actions.linkReimbursement, {
                    incomeTransactionId: income.id,
                    links: links.map((l) => ({ participantId: l.p.id, amount: l.amount })),
                  }),
                "Đã liên kết khoản nhận lại.",
              )
            }
          >
            {form.pending ? "Đang lưu…" : "Xác nhận"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Field label="Chọn giao dịch có sẵn">
        {(p) => (
          <NativeSelect {...p} value={incomeId} onChange={(e) => setIncomeId(e.target.value)}>
            {incomes.map((t) => (
              <option key={t.id} value={t.id}>
                {fmtDate(t.date, today)} · {describe(t)} · {money.format(t.amount)}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>
      <ul className="flex flex-col gap-3">
        {share.participants.map((p) => (
          <li key={p.id} className="grid grid-cols-[1fr_9rem] items-end gap-2">
            <div className="text-sm">
              <p className="font-medium">{p.person.name}</p>
              <p className="num text-muted-foreground">
                Còn cần nhận {money.format(p.outstanding)}
              </p>
              {unlinking === p.id ? (
                <div
                  role="alert"
                  className="mt-1 flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning-surface p-2"
                >
                  <p className="font-semibold">Hủy liên kết khoản nhận lại?</p>
                  <p>Giao dịch vẫn ở trong ví, số còn cần nhận sẽ tính lại.</p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-11"
                      onClick={() => setUnlinking(null)}
                    >
                      Hủy
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-11"
                      disabled={form.pending}
                      onClick={() =>
                        income &&
                        run(
                          () =>
                            actions.unlinkReimbursement({
                              incomeTransactionId: income.id,
                              participantId: p.id,
                            }),
                          "Đã hủy liên kết.",
                        )
                      }
                    >
                      Hủy liên kết
                    </Button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="min-h-11 text-sm font-medium text-primary underline-offset-4 hover:underline"
                  onClick={() => setUnlinking(p.id)}
                >
                  Hủy liên kết với khoản thu này
                </button>
              )}
            </div>
            <Field label={`Số tiền của ${p.person.name}`}>
              {(fp) => (
                <MoneyInput
                  {...fp}
                  value={amounts[p.id] ?? ""}
                  onValueChange={(v) => setAmounts({ ...amounts, [p.id]: v })}
                />
              )}
            </Field>
          </li>
        ))}
      </ul>
      <p className="num text-sm" aria-live="polite">
        Số cần phân liên kết {money.format(Math.max(0, (income?.amount ?? 0) - total))}
      </p>
      <FormError
        message={error ?? (form.formError ? `Chưa lưu được thay đổi. ${form.formError}` : null)}
      />
      <div className="flex justify-end">
        <Button
          type="button"
          onClick={() => {
            const e = validate();
            setError(e);
            if (!e) setPreviewing(true);
          }}
        >
          Xem trước
        </Button>
      </div>
    </div>
  );
}
