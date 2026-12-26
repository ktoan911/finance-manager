"use client";

/**
 * D55: so sánh dịch vụ gửi tiền từ các lần gửi thật (dịch vụ + số ₫ nhà nhận) và ô ghi số liệu
 * cho từng lần gửi.
 */
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Trophy } from "lucide-react";
import type { Result } from "@/contracts";
import type {
  RecordRemitDetailsInput,
  RemittanceVM,
  UpdateRemittanceSettingsInput,
} from "@/contracts/tools";
import { bestService } from "@/domain/remittance/services";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { NativeSelect } from "@/components/forms/field";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

const pct = (n: number) => `${n.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} %`;
const rateText = (r: number) => r.toLocaleString("vi-VN", { maximumFractionDigits: 2 });

export interface RemitServicesActions {
  recordRemitDetails: (i: RecordRemitDetailsInput) => Promise<Result<{ saved: true }>>;
  updateRemittanceSettings: (i: UpdateRemittanceSettingsInput) => Promise<Result<{ saved: true }>>;
}

/** Hộp thoại ghi dịch vụ + số ₫ nhà thực nhận cho một lần gửi. */
export function RemitDetailsDialog({
  item,
  serviceNames,
  today,
  action,
  onClose,
  recipients = [],
}: {
  item: RemittanceVM["recent"][number];
  serviceNames: string[];
  /** D58: người nhận để gán (扶養控除). */
  recipients?: { id: string; name: string }[];
  today: RemittanceVM["today"];
  action: RemitServicesActions["recordRemitDetails"];
  onClose: () => void;
}) {
  const money = useMoney();
  const router = useRouter();
  const listId = useId();
  const [service, setService] = useState(item.service ?? "");
  const [received, setReceived] = useState(item.receivedVnd ? String(item.receivedVnd) : "");
  const [pending, setPending] = useState(false);
  const [recipientId, setRecipientId] = useState(item.recipientId ?? "");
  const [receiptOk, setReceiptOk] = useState(item.receiptOk);
  const receivedNum = Number(received.replace(/\D/g, "")) || null;
  const preview =
    receivedNum && item.marketRate
      ? ((item.amount * item.marketRate - receivedNum) / (item.amount * item.marketRate)) * 100
      : null;

  const save = async () => {
    setPending(true);
    try {
      const r = await action({
        transactionId: item.id,
        service: service.trim() || null,
        receivedVnd: receivedNum,
        ...(recipients.length > 0 ? { recipientId: recipientId || null } : {}),
        receiptOk,
      });
      if (r.ok) {
        toast.success("Đã lưu. Phần so sánh dịch vụ được cập nhật.");
        onClose();
        router.refresh();
      } else toast.error(r.error.message);
    } finally {
      setPending(false);
    }
  };

  return (
    <ResponsiveDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Lần gửi này"
      description={`${fmtDate(item.date, today)} · ${money.format(item.amount)}${item.marketRate ? ` · tỷ giá thị trường hôm đó 1 ¥ = ${rateText(item.marketRate)} ₫` : ""}`}
      testId="remit-details-dialog"
    >
      <label className="flex flex-col gap-1 text-sm font-medium">
        Dịch vụ đã dùng
        <Input
          list={listId}
          value={service}
          maxLength={40}
          placeholder="Ví dụ: Wise, ngân hàng, dịch vụ chuyển tiền…"
          onChange={(e) => setService(e.target.value)}
        />
        <datalist id={listId}>
          {serviceNames.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Nhà thực nhận (₫)
        <Input
          inputMode="numeric"
          className="num"
          value={
            received
              ? new Intl.NumberFormat("vi-VN").format(Number(received.replace(/\D/g, "")))
              : ""
          }
          placeholder="11.200.000"
          onChange={(e) => setReceived(e.target.value.replace(/\D/g, "").slice(0, 13))}
        />
        {preview !== null ? (
          <span
            className={cn(
              "num text-xs font-normal",
              preview > 2 ? "text-warning" : "text-muted-foreground",
            )}
          >
            Tỷ giá thực nhận 1 ¥ = {rateText(receivedNum! / item.amount)} ₫ · hao hụt {pct(preview)}{" "}
            so với thị trường (gồm phí và chênh tỷ giá).
          </span>
        ) : null}
      </label>
      {recipients.length > 0 ? (
        <label className="flex flex-col gap-1 text-sm font-medium">
          Người nhận (扶養控除)
          <NativeSelect value={recipientId} onChange={(e) => setRecipientId(e.target.value)}>
            <option value="">(Không ghi)</option>
            {recipients.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </NativeSelect>
        </label>
      ) : null}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-5 accent-primary"
          checked={receiptOk}
          onChange={(e) => setReceiptOk(e.target.checked)}
        />
        Đã có biên lai đủ thông tin (cho 扶養控除)
      </label>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onClose}>
          Thôi
        </Button>
        <Button type="button" onClick={save} disabled={pending}>
          Lưu
        </Button>
      </div>
    </ResponsiveDialog>
  );
}

/** Bảng so sánh dịch vụ, dịch vụ tốt nhất, nút dùng hao hụt thật cho Kế hoạch gửi. */
export function RemitServicesSection({
  vm,
  actions,
}: {
  vm: RemittanceVM;
  actions: RemitServicesActions;
}) {
  const money = useMoney();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const best = bestService(vm.services);
  const missing = vm.recent.filter((r) => r.receivedVnd === null).length;

  const applyToPlan = async () => {
    if (!best) return;
    setPending(true);
    try {
      const r = await actions.updateRemittanceSettings({
        plan: { ...vm.plan, feeFixedJpy: 0, feePct: Math.max(0, best.avgLossPct) },
      });
      if (r.ok) {
        toast.success(
          `Kế hoạch gửi dùng hao hụt thật ${pct(best.avgLossPct)} của ${best.service}.`,
        );
        router.refresh();
      } else toast.error(r.error.message);
    } finally {
      setPending(false);
    }
  };

  return (
    <section
      aria-label="So sánh dịch vụ gửi"
      className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5"
      data-testid="remit-services"
    >
      <h2 className="text-base font-semibold">So sánh dịch vụ gửi</h2>
      {vm.services.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Sau mỗi lần gửi, bấm vào lần đó ở <strong>Lần gửi gần đây</strong> và ghi dịch vụ đã dùng
          cùng số ₫ nhà thực nhận. App so với tỷ giá thị trường ngày gửi để biết dịch vụ nào mất ít
          nhất (gồm cả phí và chênh tỷ giá).
        </p>
      ) : (
        <>
          {best ? (
            <p className="flex items-start gap-2 rounded-xl bg-positive-surface p-3 text-sm">
              <Trophy aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-positive" />
              <span className="num">
                <strong>{best.service}</strong> đang có lợi nhất: hao hụt trung bình{" "}
                {pct(best.avgLossPct)} (≈ {money.format(best.lossPer100k)} cho mỗi{" "}
                {money.format(100_000)}), {best.count} lần.
                {best.count < 2 ? " Mới một lần nên chưa chắc chắn." : ""}
              </span>
            </p>
          ) : null}
          <ul className="flex flex-col gap-2">
            {vm.services.map((s) => (
              <li
                key={s.service}
                className={cn(
                  "num grid grid-cols-2 gap-x-3 gap-y-1 rounded-xl border p-3 text-sm sm:grid-cols-4",
                  best && s.service === best.service ? "border-positive/50" : "border-border",
                )}
              >
                <span className="col-span-2 font-semibold sm:col-span-1">{s.service}</span>
                <span>
                  <span className="block text-xs text-muted-foreground">Hao hụt TB</span>
                  {pct(s.avgLossPct)}
                </span>
                <span>
                  <span className="block text-xs text-muted-foreground">Tỷ giá thực nhận</span>1 ¥ ={" "}
                  {rateText(s.effectiveRate)} ₫
                </span>
                <span>
                  <span className="block text-xs text-muted-foreground">Số lần · gần nhất</span>
                  {s.count} · {fmtDate(s.lastDate, vm.today)}
                </span>
              </li>
            ))}
          </ul>
          {best && Math.abs(best.avgLossPct - vm.plan.feePct) > 0.05 ? (
            <Button
              type="button"
              variant="outline"
              className="self-start"
              disabled={pending}
              onClick={applyToPlan}
            >
              Dùng hao hụt thật {pct(best.avgLossPct)} cho Kế hoạch gửi
            </Button>
          ) : null}
        </>
      )}
      {missing > 0 ? (
        <p className="text-xs text-muted-foreground">
          {missing} lần gửi gần đây chưa ghi số ₫ nhận. Ghi càng nhiều lần, so sánh càng chính xác.
        </p>
      ) : null}
    </section>
  );
}
