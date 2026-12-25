"use client";

/**
 * D58: 扶養控除 — tổng tiền gửi cho từng người thân ở Việt Nam theo năm (30–69 tuổi cần ≥ 38 man
 * mỗi người), các lần chưa ghi người nhận, và bảng kê CSV cho 年末調整 / 確定申告.
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Download, Loader2, Plus, Trash2, Users } from "lucide-react";
import type { RemittanceVM, UpdateRemittanceSettingsInput } from "@/contracts/tools";
import type { Result } from "@/contracts";
import {
  DEPENDENT_MIN_JPY,
  dependentCsv,
  type RemitRecipient,
} from "@/domain/remittance/dependents";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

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
  const [rows, setRows] = useState(
    vm.plan.recipients.map((r) => ({
      id: r.id,
      name: r.name,
      birth: r.birthYear ? String(r.birthYear) : "",
    })),
  );
  const [defaultId, setDefaultId] = useState(vm.plan.defaultRecipientId ?? "");
  const dy = vm.dependents[which];

  const saveRows = () => {
    const recipients: RemitRecipient[] = rows
      .filter((r) => r.name.trim())
      .map((r) => {
        const y = Number(r.birth);
        return {
          id: r.id,
          name: r.name.trim().slice(0, 40),
          birthYear: Number.isInteger(y) && y >= 1900 && y <= 2100 ? y : null,
        };
      });
    const def = recipients.some((r) => r.id === defaultId)
      ? defaultId
      : (recipients[0]?.id ?? null);
    startTransition(async () => {
      const r = await save({ plan: { ...vm.plan, recipients, defaultRecipientId: def } });
      if (!r.ok) toast.error(r.error.message);
      else {
        toast.success("Đã lưu người nhận.");
        setEditing(false);
        router.refresh();
      }
    });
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
        Bố mẹ / người thân ở Việt Nam từ 30 đến dưới 70 tuổi (tính tới 31/12) chỉ được tính phụ
        thuộc khi nhận từ bạn ít nhất {money.format(DEPENDENT_MIN_JPY)} trong năm, tính riêng từng
        người, và cần giấy chuyển tiền cho đúng người đó (tài khoản đứng tên họ). App chỉ cộng số đã
        gửi; điều kiện thật hỏi lại phòng nhân sự hoặc thuế.
      </p>

      {dy.people.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {dy.people.map((p) => {
            const pct = Math.min(100, (p.totalJpy / DEPENDENT_MIN_JPY) * 100);
            const ok = !p.needsMinimum || p.shortJpy === 0;
            return (
              <li key={p.id} className="flex flex-col gap-1" data-testid="remit-dependent">
                <div className="num flex flex-wrap justify-between gap-2 text-sm">
                  <span className="font-medium">
                    {p.name}
                    {p.age !== null ? ` · ${p.age} tuổi` : ""}
                  </span>
                  <span className={cn(ok ? "text-positive" : "text-warning", "font-medium")}>
                    {money.format(p.totalJpy)}
                    {p.needsMinimum
                      ? p.shortJpy > 0
                        ? ` · còn thiếu ${money.format(p.shortJpy)}`
                        : " · đủ 38 man"
                      : " · không cần mức 38 man"}
                  </span>
                </div>
                {p.needsMinimum ? (
                  <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div
                      className={cn("h-full rounded-full", ok ? "bg-positive" : "bg-warning")}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                ) : null}
                <span className="num text-xs text-muted-foreground">
                  {p.count} lần
                  {p.first ? ` · lần đầu ${p.first.slice(8)}/${p.first.slice(5, 7)}` : ""}
                  {p.last && p.count > 1
                    ? ` · lần cuối ${p.last.slice(8)}/${p.last.slice(5, 7)}`
                    : ""}
                  {p.count >= 3
                    ? " · gửi từ 3 lần: nộp bảng kê + giấy lần đầu và lần cuối là được"
                    : ""}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          Thêm người nhận (bố, mẹ…) để app cộng tiền gửi cho từng người.
        </p>
      )}
      {dy.unassigned.count > 0 ? (
        <p className="num rounded-lg bg-warning-surface px-3 py-2 text-xs font-medium text-warning">
          {dy.unassigned.count} lần gửi ({money.format(dy.unassigned.totalJpy)}) năm {dy.year} chưa
          ghi người nhận: bấm từng lần ở Lần gửi gần đây để chọn.
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => setEditing((x) => !x)}>
          {editing ? "Đóng" : "Sửa người nhận"}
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
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setRows((xs) => [...xs, { id: newId(), name: "", birth: "" }])}
            >
              <Plus aria-hidden="true" />
              Thêm người nhận
            </Button>
            <Button type="button" size="sm" onClick={saveRows} disabled={pending}>
              {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              Lưu người nhận
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Người mặc định được chọn sẵn mỗi lần gửi; đổi được trong từng lần.
          </p>
        </div>
      ) : null}
    </section>
  );
}
