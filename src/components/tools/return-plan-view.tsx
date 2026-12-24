"use client";

/**
 * D56: Kế hoạch về nước — ngày về, ước tính mang về được bao nhiêu, tiền hưu trí hoàn lại khi rời
 * Nhật (脱退一時金), và các việc tiền bạc cần làm trước/sau khi về (tick đã làm).
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { CalendarClock, CircleAlert, Plane } from "lucide-react";
import type { Result } from "@/contracts";
import type {
  ReturnPlanVM,
  SaveReturnPlanInput,
  ToggleReturnChecklistInput,
} from "@/contracts/tools";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { DateInput } from "@/components/forms/date-input";
import { NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

export interface ReturnPlanActions {
  saveReturnPlan: (i: SaveReturnPlanInput) => Promise<Result<{ saved: true }>>;
  toggleReturnChecklistItem: (i: ToggleReturnChecklistInput) => Promise<Result<{ saved: true }>>;
}

const vnd = (n: number) => `${new Intl.NumberFormat("vi-VN").format(Math.round(n))} ₫`;
const card = "flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card p-5";

export function ReturnPlanView({ vm, actions }: { vm: ReturnPlanVM; actions: ReturnPlanActions }) {
  const money = useMoney();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const s = vm.settings;
  const [returnDate, setReturnDate] = useState<string>(s.returnDate ?? "");
  const [kind, setKind] = useState(s.pensionKind);
  const [months, setMonths] = useState(s.pensionMonths === null ? "" : String(s.pensionMonths));
  const [deduction, setDeduction] = useState(
    s.monthlyKoseiDeduction === null ? "" : String(s.monthlyKoseiDeduction),
  );

  const save = () =>
    startTransition(async () => {
      if (returnDate && !isLocalDate(returnDate)) {
        toast.error("Chọn ngày về hợp lệ.");
        return;
      }
      const m = months.trim() === "" ? null : Number(months);
      if (m !== null && (!Number.isInteger(m) || m < 0 || m > 600)) {
        toast.error("Số tháng đóng hưu trí là số nguyên từ 0 đến 600.");
        return;
      }
      const r = await actions.saveReturnPlan({
        returnDate: returnDate ? (returnDate as LocalDate) : null,
        pensionKind: kind,
        pensionMonths: m,
        monthlyKoseiDeduction: kind === "kosei" ? (money.read(deduction) ?? null) : null,
      });
      if (r.ok) {
        toast.success("Đã lưu kế hoạch về nước.");
        router.refresh();
      } else toast.error(r.error.message);
    });

  const toggle = (id: string, done: boolean) =>
    startTransition(async () => {
      const r = await actions.toggleReturnChecklistItem({ id, done });
      if (!r.ok) toast.error(r.error.message);
      router.refresh();
    });

  const withPension =
    vm.projectedAtReturn !== null ? vm.projectedAtReturn + (vm.pension?.net ?? 0) : null;
  const doneCount = vm.checklist.filter((c) => c.done).length;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <section className="flex flex-col gap-4 rounded-2xl border border-primary/30 bg-linear-to-br from-primary/15 via-accent/30 to-card p-5 lg:p-7">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-primary">
            <Plane aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">Kế hoạch về nước</h1>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              {vm.settings.returnDate
                ? vm.daysLeft !== null && vm.daysLeft >= 0
                  ? `Về ngày ${fmtDate(vm.settings.returnDate, vm.today)}: còn ${vm.daysLeft} ngày (khoảng ${vm.monthsLeft ?? 0} tháng).`
                  : `Ngày về đã qua (${fmtDate(vm.settings.returnDate, vm.today)}). Nhớ nộp đơn hoàn hưu trí trong 2 năm.`
                : "Nhập ngày dự kiến về để app tính số mang về và nhắc việc cần làm."}
            </p>
          </div>
        </div>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
          <div className="rounded-xl bg-card/90 p-3 shadow-xs">
            <dt className="text-xs text-muted-foreground">Tài sản ròng hôm nay</dt>
            <dd className="num text-xl font-bold">{money.format(vm.netWorth.net)}</dd>
          </div>
          <div className="rounded-xl bg-card/90 p-3 shadow-xs" data-testid="return-projection">
            <dt className="text-xs text-muted-foreground">Ước tính vào ngày về</dt>
            <dd className="num text-xl font-bold">
              {vm.projectedAtReturn !== null ? money.format(vm.projectedAtReturn) : "—"}
            </dd>
            {vm.projectedAtReturn !== null && vm.monthly.keep !== null ? (
              <dd className="text-xs text-muted-foreground tabular-nums">
                + để dành {money.format(vm.monthly.keep)}/tháng × {vm.monthsLeft} tháng
              </dd>
            ) : null}
          </div>
          <div className="rounded-xl bg-card/90 p-3 shadow-xs">
            <dt className="text-xs text-muted-foreground">Cộng tiền hưu trí hoàn lại</dt>
            <dd className="num text-xl font-bold">
              {withPension !== null ? money.format(withPension) : "—"}
            </dd>
            {withPension !== null && vm.fxRate ? (
              <dd className="text-xs text-muted-foreground tabular-nums">
                ≈ {vnd(withPension * vm.fxRate)} theo tỷ giá hôm nay
              </dd>
            ) : null}
          </div>
        </dl>
        {vm.monthly.avgSurplus !== null ? (
          <p className="num text-xs text-muted-foreground">
            Để dành mỗi tháng = dư trung bình {money.format(vm.monthly.avgSurplus)} − gửi về nhà
            trung bình {money.format(vm.monthly.avgRemit)}. Đây là ước tính theo 6 tháng gần nhất.
          </p>
        ) : null}
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 [&>*]:min-w-0">
        <section className={card} aria-labelledby="rp-settings">
          <h2 id="rp-settings" className="font-semibold">
            Thông tin
          </h2>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Ngày dự kiến về
            <DateInput value={returnDate} onValueChange={setReturnDate} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Đang đóng hưu trí
            <NativeSelect value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="kosei">厚生年金 (đi làm công ty, trừ vào lương)</option>
              <option value="kokumin">国民年金 (tự đóng)</option>
              <option value="none">Không đóng / không tính</option>
            </NativeSelect>
          </label>
          {kind !== "none" ? (
            <label className="flex flex-col gap-1 text-sm font-medium">
              Tổng số tháng đã đóng tính tới ngày về
              <Input
                inputMode="numeric"
                className="num"
                value={months}
                placeholder="36"
                onChange={(e) => setMonths(e.target.value.replace(/\D/g, "").slice(0, 3))}
              />
              <span className="text-xs font-normal text-muted-foreground">
                Tính tối đa 60 tháng (5 năm). Ví dụ đã làm 2 năm và còn 1 năm nữa thì nhập 36.
              </span>
            </label>
          ) : null}
          {kind === "kosei" ? (
            <label className="flex flex-col gap-1 text-sm font-medium">
              Tiền 厚生年金 bị trừ mỗi tháng (xem bảng lương 給与明細)
              <MoneyInput value={deduction} onValueChange={setDeduction} placeholder="25.620" />
            </label>
          ) : null}
          <Button type="button" className="self-start" onClick={save} disabled={pending}>
            Lưu
          </Button>
        </section>

        <section className={card} aria-labelledby="rp-pension" data-testid="return-pension">
          <h2 id="rp-pension" className="font-semibold">
            Tiền hưu trí hoàn lại (脱退一時金)
          </h2>
          {vm.pension ? (
            <>
              <dl className="num grid grid-cols-2 gap-2 text-sm">
                <dt className="text-muted-foreground">Số tháng tính</dt>
                <dd className="text-right">
                  {vm.pension.months} tháng → hệ số {vm.pension.multiplier}
                </dd>
                <dt className="text-muted-foreground">
                  {vm.pension.kind === "kosei" ? "Tiền trừ mỗi tháng" : "Phí 国民年金 tháng"}
                </dt>
                <dd className="text-right">
                  {money.format(vm.pension.basis)}
                  {vm.pension.exactBasis ? "" : " (ước tính)"}
                </dd>
                <dt className="text-muted-foreground">Được hoàn</dt>
                <dd className="text-right font-semibold">{money.format(vm.pension.gross)}</dd>
                {vm.pension.tax > 0 ? (
                  <>
                    <dt className="text-muted-foreground">Bị giữ thuế 20,42 %</dt>
                    <dd className="text-right text-negative">−{money.format(vm.pension.tax)}</dd>
                    <dt className="font-medium">Nhận ngay</dt>
                    <dd className="text-right font-bold">{money.format(vm.pension.net)}</dd>
                  </>
                ) : null}
              </dl>
              <p className="text-xs text-muted-foreground">
                {vm.pension.kind === "kosei"
                  ? `Ước tính = tiền 厚生年金 bị trừ mỗi tháng × ${vm.pension.multiplier} (chưa tính thưởng). Phần thuế ${money.format(vm.pension.tax)} có thể xin hoàn lại nếu nộp 納税管理人の届出書 trước khi về.`
                  : "Theo bảng của Cơ quan hưu trí Nhật Bản (nenkin.go.jp) cho năm tài chính của tháng đóng cuối."}{" "}
                Nộp đơn trong 2 năm sau khi rời Nhật. Số chính thức do cơ quan hưu trí tính.
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {kind === "none"
                ? "Không tính tiền hưu trí."
                : vm.settings.pensionMonths !== null && vm.settings.pensionMonths < 6
                  ? "Cần đóng ít nhất 6 tháng mới được hoàn."
                  : "Nhập số tháng đã đóng (và tiền 厚生年金 bị trừ mỗi tháng) rồi Lưu để ước tính."}
            </p>
          )}
        </section>
      </div>

      <section className={card} aria-labelledby="rp-check" data-testid="return-checklist">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="rp-check" className="font-semibold">
            Việc cần làm
          </h2>
          <span className="num text-sm text-muted-foreground">
            Đã xong {doneCount}/{vm.checklist.length}
          </span>
        </div>
        <ul className="flex flex-col divide-y divide-border">
          {vm.checklist.map((c) => (
            <li key={c.id} className="py-2">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1 size-5 shrink-0 accent-primary"
                  checked={c.done}
                  disabled={pending}
                  onChange={(e) => toggle(c.id, e.target.checked)}
                />
                <span className="min-w-0">
                  <span
                    className={cn(
                      "block text-sm font-medium",
                      c.done && "text-muted-foreground line-through",
                    )}
                  >
                    {c.title}
                  </span>
                  <span className="block text-xs text-muted-foreground">{c.detail}</span>
                  {c.dueDate ? (
                    <span
                      className={cn(
                        "num mt-0.5 flex items-center gap-1 text-xs",
                        c.overdue ? "font-semibold text-warning" : "text-muted-foreground",
                      )}
                    >
                      <CalendarClock aria-hidden="true" className="size-3.5" />
                      {c.overdue ? "Nên làm từ " : "Làm trước "}
                      {fmtDate(c.dueDate, vm.today)}
                    </span>
                  ) : null}
                  {c.id === "books" && vm.books.length > 0 ? (
                    <span className="mt-1 flex flex-col gap-0.5 text-xs">
                      {vm.books.map((b) => (
                        <span key={b.id} className="num flex items-center gap-1">
                          <CircleAlert aria-hidden="true" className="size-3.5 text-warning" />
                          {b.name}:{" "}
                          {b.maturityDate
                            ? `đáo hạn ${fmtDate(b.maturityDate, vm.today)}`
                            : "không kỳ hạn"}
                          , rút lúc về nhận {money.format(b.payoutAtReturn)}
                          {b.lostAtReturn > 0 ? ` (mất ${money.format(b.lostAtReturn)} lãi)` : ""}
                        </span>
                      ))}
                    </span>
                  ) : null}
                  {c.id === "phone" && (vm.subscriptions.length > 0 || vm.bills.length > 0) ? (
                    <span className="num mt-1 block text-xs">
                      Đang trả:{" "}
                      {[
                        ...vm.subscriptions.map((x) => `${x.name} ${money.format(x.amount)}`),
                        ...vm.bills.map((x) => `${x.name} ${money.format(x.amount)}`),
                      ]
                        .slice(0, 10)
                        .join(", ")}
                    </span>
                  ) : null}
                  {c.id === "collect" && (vm.netWorth.receivable > 0 || vm.owedToYou.length > 0) ? (
                    <span className="num mt-1 block text-xs">
                      {vm.netWorth.receivable > 0
                        ? `Cho vay chưa thu ${money.format(vm.netWorth.receivable)}. `
                        : ""}
                      {vm.owedToYou.length > 0
                        ? `Chi hộ chưa nhận: ${vm.owedToYou.map((o) => `${o.name} ${money.format(o.amount)}`).join(", ")}.`
                        : ""}
                    </span>
                  ) : null}
                  {c.id === "card" && vm.netWorth.debt > 0 ? (
                    <span className="num mt-1 block text-xs">
                      Nợ hiện tại (thẻ, khoản vay): {money.format(vm.netWorth.debt)}.
                    </span>
                  ) : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          Danh sách để nhắc, không thay cho hướng dẫn của 市役所, 税務署 và cơ quan hưu trí.
        </p>
      </section>
    </div>
  );
}
