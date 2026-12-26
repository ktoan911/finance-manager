"use client";

/**
 * D58/D59: 扶養控除 — tổng tiền gửi cho từng người thân theo năm (30–69 tuổi cần ≥ 38 man + khoản
 * dư), lợi thuế ước tính theo nhóm tuổi, lịch người nhận cho lệnh tháng, biên lai và giấy tờ từng
 * người, bảng kê CSV cho 年末調整 / 確定申告.
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Check, Download, Loader2, Plus, Trash2, Users } from "lucide-react";
import type { RemittanceVM, UpdateRemittanceSettingsInput } from "@/contracts/tools";
import type { Result } from "@/contracts";
import {
  DEPENDENT_MIN_JPY,
  EMPTY_DOCS,
  GROUP_INFO,
  dependentCsv,
  type RecipientDocs,
  type RemitRecipient,
} from "@/domain/remittance/dependents";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const manText = (n: number) => `${n.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} man`;
const DOC_LABELS: [keyof RecipientDocs, string][] = [
  ["birthCert", "Giấy quan hệ (khai sinh…)"],
  ["residence", "Giấy xác nhận cư trú"],
  ["translated", "Bản dịch tiếng Nhật"],
];

interface Row {
  id: string;
  name: string;
  birth: string;
  docs: RecipientDocs;
}

export function RemitDependents({
  vm,
  save,
}: {
  vm: RemittanceVM;
  save: (i: UpdateRemittanceSettingsInput) => Promise<Result<{ saved: true }>>;
}) {
  const money = useMoney();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [which, setWhich] = useState<"current" | "previous">("current");
  const [editing, setEditing] = useState(vm.plan.recipients.length === 0);
  const [rows, setRows] = useState<Row[]>(
    vm.plan.recipients.map((r) => ({
      id: r.id,
      name: r.name,
      birth: r.birthYear ? String(r.birthYear) : "",
      docs: r.docs ?? EMPTY_DOCS,
    })),
  );
  const [defaultId, setDefaultId] = useState(vm.plan.defaultRecipientId ?? "");
  const [bufferText, setBufferText] = useState(String(vm.plan.dependentBufferJpy));
  const [rule2028, setRule2028] = useState(vm.plan.dependentRule2028);
  const dy = vm.dependents[which];
  const month = Number(vm.today.slice(5, 7));
  const nameOf = (id: string | null) =>
    id ? (vm.plan.recipients.find((r) => r.id === id)?.name ?? "?") : "Ai cũng được";

  const persist = (recipients: RemitRecipient[], extra: Partial<typeof vm.plan> = {}) => {
    const def = recipients.some((r) => r.id === defaultId)
      ? defaultId
      : (recipients[0]?.id ?? null);
    startTransition(async () => {
      const r = await save({
        plan: { ...vm.plan, recipients, defaultRecipientId: def, ...extra },
      });
      if (!r.ok) toast.error(r.error.message);
      else {
        toast.success("Đã lưu.");
        router.refresh();
      }
    });
  };

  const toRecipients = (): RemitRecipient[] =>
    rows
      .filter((r) => r.name.trim())
      .map((r) => {
        const y = Number(r.birth);
        return {
          id: r.id,
          name: r.name.trim().slice(0, 40),
          birthYear: Number.isInteger(y) && y >= 1900 && y <= 2100 ? y : null,
          docs: r.docs,
        };
      });

  const saveRows = () => {
    const buffer = Math.max(0, Math.min(100_000, Math.round(Number(bufferText) || 0)));
    persist(toRecipients(), { dependentBufferJpy: buffer, dependentRule2028: rule2028 });
    setEditing(false);
  };

  const toggleDoc = (id: string, key: keyof RecipientDocs) => {
    const next = rows.map((r) =>
      r.id === id ? { ...r, docs: { ...r.docs, [key]: !r.docs[key] } } : r,
    );
    setRows(next);
    if (!editing) {
      const recipients = vm.plan.recipients.map((r) => {
        const row = next.find((x) => x.id === r.id);
        return row ? { ...r, docs: row.docs } : r;
      });
      persist(recipients);
    }
  };

  const download = () => {
    const details = new Map(Object.entries(vm.sendDetails));
    const blob = new Blob(["\uFEFF" + dependentCsv(dy, details)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `gui-ve-nha-${dy.year}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5"
      data-testid="remit-dependents"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <Users aria-hidden="true" className="size-4" />
          扶養控除: gửi cho từng người
        </h3>
        <div className="flex gap-1">
          {(["current", "previous"] as const).map((k) => (
            <Button
              key={k}
              type="button"
              size="sm"
              variant={which === k ? "default" : "outline"}
              onClick={() => setWhich(k)}
            >
              Năm {vm.dependents[k].year}
            </Button>
          ))}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Người 30–69 tuổi (tính tới 31/12) cần nhận từ bạn ít nhất {money.format(DEPENDENT_MIN_JPY)}{" "}
        trong năm, tính riêng từng người; 16–29 hoặc từ 70 tuổi chỉ cần có chuyển tiền
        {vm.plan.dependentRule2028
          ? " (đang bật quy định dự kiến 2028: từ 2028 ai từ 16 tuổi cũng cần 38 man)"
          : ""}
        . Biên lai phải ghi bạn là người gửi và chính người đó là người nhận. App chỉ cộng số; điều
        kiện thật hỏi lại phòng nhân sự hoặc thuế.
      </p>

      {dy.people.length > 0 ? (
        <>
          <p
            className="num rounded-xl bg-accent p-3 text-sm"
            data-testid="remit-dependents-benefit"
          >
            Lợi thuế ước tính năm {dy.year}: <strong>{manText(dy.benefitMan)}</strong> đã đạt điều
            kiện / {manText(dy.potentialMan)} nếu đủ cả{" "}
            {dy.people.filter((p) => p.benefitMan > 0).length} người (theo sổ tay của bạn; khai càng
            nhiều người thì phần thuế thu nhập càng chạm trần).
          </p>
          <ul className="flex flex-col gap-4">
            {dy.people.map((p) => {
              const pct = Math.min(100, (p.totalJpy / Math.max(1, p.targetJpy)) * 100);
              const docs = rows.find((r) => r.id === p.id)?.docs ?? p.docs;
              const docsDone = DOC_LABELS.filter(([k]) => docs[k]).length;
              return (
                <li key={p.id} className="flex flex-col gap-1" data-testid="remit-dependent">
                  <div className="num flex flex-wrap justify-between gap-2 text-sm">
                    <span className="font-medium">
                      {p.name}
                      {p.age !== null ? ` · ${p.age} tuổi` : ""} ·{" "}
                      <span className="font-normal text-muted-foreground">
                        {GROUP_INFO[p.group].label}
                        {p.benefitMan > 0 ? `, lợi ~${manText(p.benefitMan)}` : ", không khấu trừ"}
                      </span>
                    </span>
                    <span
                      className={cn(p.qualified ? "text-positive" : "text-warning", "font-medium")}
                    >
                      {money.format(p.totalJpy)}
                      {p.group === "under16"
                        ? ""
                        : p.needsMinimum
                          ? p.shortJpy > 0
                            ? ` · còn thiếu ${money.format(p.shortJpy)}`
                            : " · đủ"
                          : p.count > 0
                            ? " · đã có chuyển tiền"
                            : " · chưa có lần nào"}
                    </span>
                  </div>
                  {p.needsMinimum ? (
                    <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                      <div
                        className={cn(
                          "h-full rounded-full",
                          p.shortJpy === 0 ? "bg-positive" : "bg-warning",
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  ) : null}
                  {p.needsMinimum && p.shortJpy > 0 && month === 12 && which === "current" ? (
                    <span className="text-xs font-medium text-warning">
                      Gửi ngay, đừng để sát 31/12: ngày chuyển quyết định năm được tính.
                    </span>
                  ) : null}
                  <span className="num text-xs text-muted-foreground">
                    {p.count} lần · biên lai {p.receiptCount}/{p.count}
                    {p.first ? ` · lần đầu ${p.first.slice(8)}/${p.first.slice(5, 7)}` : ""}
                    {p.last && p.count > 1
                      ? ` · lần cuối ${p.last.slice(8)}/${p.last.slice(5, 7)}`
                      : ""}
                    {p.count >= 3 ? " · từ 3 lần: nộp bảng kê + biên lai lần đầu và lần cuối" : ""}
                    {p.needsMinimum
                      ? ` · mục tiêu ${money.format(p.targetJpy)} (gồm dư ${money.format(p.targetJpy - DEPENDENT_MIN_JPY)})`
                      : ""}
                  </span>
                  <div className="flex flex-wrap gap-1.5" aria-label={`Giấy tờ của ${p.name}`}>
                    {DOC_LABELS.map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={docs[k]}
                        disabled={pending}
                        onClick={() => toggleDoc(p.id, k)}
                        className={cn(
                          "inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 text-xs",
                          docs[k]
                            ? "border-positive bg-positive-surface text-positive"
                            : "border-border text-muted-foreground",
                        )}
                      >
                        {docs[k] ? <Check aria-hidden="true" className="size-3" /> : null}
                        {label}
                      </button>
                    ))}
                    <span className="self-center text-xs text-muted-foreground">
                      {docsDone}/{DOC_LABELS.length} giấy tờ
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Thêm người nhận (bố, mẹ, em…) để app cộng tiền gửi cho từng người.
        </p>
      )}
      {dy.unassigned.count > 0 ? (
        <p className="num rounded-lg bg-warning-surface px-3 py-2 text-xs font-medium text-warning">
          {dy.unassigned.count} lần gửi ({money.format(dy.unassigned.totalJpy)}) năm {dy.year} chưa
          ghi người nhận: bấm từng lần ở Lần gửi gần đây để chọn.
        </p>
      ) : null}

      {vm.plan.recipients.length > 0
        ? vm.dependents.plans.map((plan) => (
            <div key={plan.year} className="flex flex-col gap-2" data-testid="remit-recipient-plan">
              <h4 className="text-sm font-semibold">Lệnh tháng năm {plan.year} gửi cho ai</h4>
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                {plan.months.map((m) => (
                  <div
                    key={m.month}
                    className={cn(
                      "flex flex-col rounded-lg border px-2 py-1.5 text-xs",
                      m.month === vm.today.slice(0, 7) ? "border-primary" : "border-border",
                      m.status === "sent" ? "bg-muted" : "",
                    )}
                  >
                    <span className="text-muted-foreground">Th {Number(m.month.slice(5))}</span>
                    <span className="truncate font-medium">
                      {m.status === "sent" && m.amount === 0 ? "—" : nameOf(m.recipientId)}
                    </span>
                    {m.status === "sent" && m.amount > 0 ? (
                      <span className="num text-muted-foreground">đã gửi</span>
                    ) : null}
                  </div>
                ))}
              </div>
              {plan.extraNeeded.length > 0 ? (
                <p className="text-xs font-medium text-warning">
                  Không đủ tháng: cần thêm một lệnh riêng cho{" "}
                  {plan.extraNeeded
                    .map((x) =>
                      x.shortJpy > 0 ? `${x.name} (${money.format(x.shortJpy)})` : x.name,
                    )
                    .join(", ")}
                  .
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Mỗi tháng vẫn một lệnh như chiến thuật; khi gửi, người nhận được chọn sẵn theo
                  lịch này (đổi được). Tháng 12 chỉ dùng khi hết tháng khác.
                </p>
              )}
            </div>
          ))
        : null}

      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => setEditing((x) => !x)}>
          {editing ? "Đóng" : "Sửa người nhận và luật"}
        </Button>
        {dy.sends.length > 0 ? (
          <Button type="button" size="sm" variant="outline" onClick={download}>
            <Download aria-hidden="true" />
            Tải bảng kê {dy.year} (CSV)
          </Button>
        ) : null}
      </div>

      {editing ? (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          {rows.map((r, i) => (
            <div key={r.id} className="grid grid-cols-[1fr_6rem_auto_auto] items-end gap-2">
              <label className="flex flex-col gap-1 text-xs font-medium">
                Tên
                <Input
                  value={r.name}
                  maxLength={40}
                  placeholder="Ví dụ: Bố"
                  onChange={(e) =>
                    setRows((xs) =>
                      xs.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)),
                    )
                  }
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium">
                Năm sinh
                <Input
                  inputMode="numeric"
                  className="num"
                  value={r.birth}
                  placeholder="1968"
                  onChange={(e) =>
                    setRows((xs) =>
                      xs.map((x, k) => (k === i ? { ...x, birth: e.target.value } : x)),
                    )
                  }
                />
              </label>
              <label className="flex min-h-10 items-center gap-1 text-xs">
                <input
                  type="radio"
                  name="remit-default-recipient"
                  className="size-4 accent-primary"
                  checked={defaultId === r.id}
                  onChange={() => setDefaultId(r.id)}
                />
                Mặc định
              </label>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Xóa ${r.name || "người nhận"}`}
                onClick={() => setRows((xs) => xs.filter((_, k) => k !== i))}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="self-start"
            onClick={() =>
              setRows((xs) => [...xs, { id: newId(), name: "", birth: "", docs: EMPTY_DOCS }])
            }
          >
            <Plus aria-hidden="true" />
            Thêm người nhận
          </Button>
          <p className="text-xs text-muted-foreground">
            Thứ tự trong danh sách là thứ tự được xếp tháng. Người mặc định nhận các tháng còn lại.
          </p>
          <label className="flex max-w-xs flex-col gap-1 text-xs font-medium">
            Gửi dư thêm trên 38 man (¥)
            <Input
              inputMode="numeric"
              className="num"
              value={bufferText}
              onChange={(e) => setBufferText(e.target.value)}
            />
            <span className="font-normal text-muted-foreground">
              Biên lai bằng ngoại tệ được quy đổi theo tỷ giá; thiếu 1 yên là mất cả khoản.
            </span>
          </label>
          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={rule2028}
              onChange={(e) => setRule2028(e.target.checked)}
            />
            <span>
              Áp dụng quy định dự kiến từ 2028: mọi người từ 16 tuổi đều cần đủ 38 man (mới là đề
              cương cải cách thuế, chưa thành luật).
            </span>
          </label>
          <Button
            type="button"
            size="sm"
            className="self-start"
            onClick={saveRows}
            disabled={pending}
          >
            {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            Lưu
          </Button>
        </div>
      ) : null}
    </section>
  );
}
